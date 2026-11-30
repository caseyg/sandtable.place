import { describe, expect, test } from 'bun:test';
import { applyStep, diffDocuments, dropHistory, historyIndexKey, historyReader, historySegmentKey, keepVersion, listVersions, segmentDocument, versionDue, versionLabel, type HistoryDocument, type HistorySegment, type HistoryStore } from '../src/lib/table-history';
import { memoryD1, person } from './helpers/d1';
import { historyStore, listTables, readTable, tableHistorySegment, tableVersions, writeTable, writeTableDocument } from '../src/lib/server/tables';
import { emptyTable, toSummary, type Table } from '../src/lib/tables';

/** A history store in memory, counting what is written. */
function memory() {
	const values = new Map<string, string>();
	const store: HistoryStore = {
		get: async (key) => (values.has(key) ? JSON.parse(values.get(key)!) : null),
		put: async (key, value) => void values.set(key, JSON.stringify(value)),
		remove: async (keys) => keys.forEach((key) => values.delete(key))
	};
	return { store, values };
}

/** An in-memory stand-in for the R2 bucket. */
function bucket() {
	const objects = new Map<string, string>();
	return {
		objects,
		async get(key: string) {
			const value = objects.get(key);
			return value === undefined ? null : { json: async () => JSON.parse(value) };
		},
		async put(key: string, value: string) {
			objects.set(key, value);
		},
		async delete(keys: string | string[]) {
			for (const key of [keys].flat()) objects.delete(key);
		}
	} as unknown as R2Bucket & { objects: Map<string, string> };
}

const doc = (records: Record<string, unknown>, schema: unknown = { v: 1 }): HistoryDocument => ({ store: Object.fromEntries(Object.entries(records).map(([id, value]) => [id, { id, value }])), schema });

describe('table history', () => {
	test('a step holds only what changed, and leads back to the same canvas', () => {
		const from = doc({ a: 1, b: 2, c: 3 });
		const to = doc({ a: 1, b: 20, d: 4 });
		const step = diffDocuments(from, to)!;
		expect(Object.keys(step.put!)).toEqual(['b', 'd']);
		expect(step.remove).toEqual(['c']);
		expect(step.schema).toBeUndefined();
		expect(applyStep(from, step)).toEqual(to);
		// The canvas it starts from is untouched.
		expect(Object.keys(from.store)).toEqual(['a', 'b', 'c']);
		expect(diffDocuments(to, doc({ a: 1, b: 20, d: 4 }))).toBeNull();
		expect(diffDocuments(to, doc({ a: 1, b: 20, d: 4 }, { v: 2 }))).toEqual({ schema: { v: 2 } });
	});

	test('versions are kept as steps in one segment, and the same canvas twice is kept once', async () => {
		const { store, values } = memory();
		expect(await keepVersion(store, 'table', doc({ a: 1 }), '2026-11-01T10:00:00.000Z')).toBe(true);
		expect(await keepVersion(store, 'table', doc({ a: 1 }), '2026-11-01T10:01:00.000Z')).toBe(false);
		expect(await keepVersion(store, 'table', doc({ a: 1, b: 2 }), '2026-11-01T10:02:00.000Z')).toBe(true);
		expect(await keepVersion(store, 'table', doc({ b: 2 }), '2026-11-01T10:03:00.000Z')).toBe(true);
		expect(await keepVersion(store, 'table', null, '2026-11-01T10:04:00.000Z')).toBe(false);
		const versions = await listVersions(store, 'table');
		expect(versions.map(({ seg, step, count }) => [seg, step, count])).toEqual([[0, 0, 1], [0, 1, 2], [0, 2, 1]]);
		expect([...values.keys()].sort()).toEqual([historyIndexKey('table'), historySegmentKey('table', 0)].sort());
		const segment = JSON.parse(values.get(historySegmentKey('table', 0))!) as HistorySegment;
		expect(segmentDocument(segment, 2)).toEqual(doc({ b: 2 }));
		expect(segmentDocument(segment, 0)).toEqual(doc({ a: 1 }));
	});

	test('a full segment starts another from the whole canvas, and the oldest are dropped', async () => {
		const { store, values } = memory();
		for (let n = 0; n < 9; n++) await keepVersion(store, 'table', doc({ a: n }), `2026-11-01T10:0${n}:00.000Z`, { segmentSteps: 2, maxSegments: 2 });
		// Three to a segment (a canvas and two steps): 0-2, 3-5, 6-8; only the last two segments stay.
		const versions = await listVersions(store, 'table');
		expect(versions.map(({ seg, step }) => `${seg}.${step}`)).toEqual(['1.0', '1.1', '1.2', '2.0', '2.1', '2.2']);
		expect(values.has(historySegmentKey('table', 0))).toBe(false);
		const reader = historyReader(versions, async (seg) => (await store.get(historySegmentKey('table', seg))) as HistorySegment);
		expect(await reader.document(0)).toEqual(doc({ a: 3 }));
		expect(await reader.document(5)).toEqual(doc({ a: 8 }));
		await dropHistory(store, 'table');
		expect(values.size).toBe(0);
	});

	test('a segment grown too large starts another', async () => {
		const { store } = memory();
		const big = 'x'.repeat(600);
		for (let n = 0; n < 4; n++) await keepVersion(store, 'table', doc({ a: `${n}${big}` }), `2026-11-01T10:0${n}:00.000Z`, { segmentBytes: 1500 });
		expect((await listVersions(store, 'table')).map(({ seg, step }) => `${seg}.${step}`)).toEqual(['0.0', '0.1', '1.0', '1.1']);
	});

	test('the reader reads each segment once, forwards and backwards, and retries one that failed', async () => {
		const { store } = memory();
		for (let n = 0; n < 6; n++) await keepVersion(store, 'table', doc({ a: n, [`n${n}`]: n }), `2026-11-01T10:0${n}:00.000Z`, { segmentSteps: 3 });
		const versions = await listVersions(store, 'table');
		let reads = 0, fail = true;
		const reader = historyReader(versions, async (seg) => {
			reads++;
			if (seg === 1 && fail) throw new Error('offline');
			return (await store.get(historySegmentKey('table', seg))) as HistorySegment;
		});
		for (const n of [0, 1, 2, 3, 2, 0, 3]) expect((await reader.document(n))?.store.a).toEqual({ id: 'a', value: n });
		expect(reads).toBe(1);
		expect(await reader.document(4)).toBeNull();
		fail = false;
		expect((await reader.document(5))?.store.n5).toEqual({ id: 'n5', value: 5 });
		expect(reads).toBe(3);
		expect(await reader.document(9)).toBeNull();
	});

	test('versions are due a little apart', () => {
		const now = new Date('2026-11-01T10:00:30.000Z');
		expect(versionDue(undefined, now)).toBe(true);
		expect(versionDue('nonsense', now)).toBe(true);
		expect(versionDue('2026-11-01T10:00:20.000Z', now)).toBe(false);
		expect(versionDue('2026-11-01T10:00:10.000Z', now)).toBe(true);
	});

	test('a version says its day and time, and its year when it is another', () => {
		const now = new Date('2026-11-29T12:00:00');
		expect(versionLabel('2026-11-28T14:32:00', now, 'en-GB')).toBe('28 Nov, 14:32');
		expect(versionLabel('2025-03-02T18:05:00', now, 'en-GB')).toBe('2 Mar 2025, 18:05');
		expect(versionLabel('never', now, 'en-GB')).toBe('');
	});
});

const OWNER = 'u1';
async function withStore() {
	const db = memoryD1();
	await person(db, OWNER);
	const raw = bucket();
	return { store: { db, bucket: raw }, bucket: raw };
}

describe('table history on the server', () => {
	const at = (seconds: number) => new Date(Date.parse('2026-11-01T10:00:00.000Z') + seconds * 1000);
	const saved = (table: Table, document: unknown, when: Date): Table => ({ ...table, document, updated: when.toISOString() });

	test('saving a canvas keeps the one it replaces, every little while', async () => {
		const { store: r2 } = await withStore();
		let table = emptyTable('Reading', OWNER, 'reading', at(0).toISOString());
		await writeTable(r2, table);
		const save = async (document: unknown, seconds: number, keep = false) => {
			const prior = (await readTable(r2, 'reading'))!;
			table = saved(prior, document, at(seconds));
			await writeTableDocument(r2, table, prior, { now: at(seconds), keep });
		};
		// The first canvas replaces nothing.
		await save(doc({ a: 1 }), 1);
		expect(await tableVersions(r2, 'reading')).toEqual([]);
		// The second save keeps the first canvas; the ones just after it are too soon.
		await save(doc({ a: 2 }), 3);
		await save(doc({ a: 3 }), 5);
		await save(doc({ a: 4 }), 10);
		expect((await tableVersions(r2, 'reading')).map((version) => version.at)).toEqual([at(1).toISOString()]);
		// Twenty seconds on, what stood before this save is kept, at the time it was saved.
		await save(doc({ a: 5 }), 24);
		expect((await tableVersions(r2, 'reading')).map((version) => version.at)).toEqual([at(1).toISOString(), at(10).toISOString()]);
		// Bringing an old version back keeps what it replaces whatever the time.
		await save(doc({ a: 1 }), 25, true);
		const versions = await tableVersions(r2, 'reading');
		expect(versions.map((version) => version.at)).toEqual([at(1).toISOString(), at(10).toISOString(), at(24).toISOString()]);
		const segment = (await tableHistorySegment(r2, 'reading', 0))!;
		expect(segmentDocument(segment, 2)).toEqual(doc({ a: 5 }));
		expect((await readTable(r2, 'reading'))!.document).toEqual(doc({ a: 1 }));
		expect(await tableHistorySegment(r2, 'reading', 7)).toBeNull();
		expect(await tableHistorySegment(r2, '../x', 0)).toBeNull();
	});

	test('when the history was last kept stays out of the list of tables', async () => {
		const { store: r2 } = await withStore();
		const table = { ...emptyTable('Reading', OWNER, 'reading'), document: doc({ a: 1 }) };
		await writeTable(r2, table);
		await writeTableDocument(r2, { ...table, document: doc({ a: 2 }) }, table);
		expect((await readTable(r2, 'reading'))!.versioned).toBeString();
		expect(((await listTables(r2, OWNER, { drafts: true }))[0] as unknown as Record<string, unknown>).versioned).toBeUndefined();
		expect('versioned' in toSummary((await readTable(r2, 'reading'))!)).toBe(false);
	});

	test('a history that can’t be written never stops a save', async () => {
		const { store: r2, bucket: raw } = await withStore();
		const table = { ...emptyTable('Reading', OWNER, 'reading'), document: doc({ a: 1 }) };
		await writeTable(r2, table);
		const put = raw.put.bind(raw);
		(raw as unknown as { put: unknown }).put = async (key: string, value: string) => {
			if (key.startsWith('tables/history/')) throw new Error('no room');
			return put(key, value);
		};
		const error = console.error;
		console.error = () => {};
		await writeTableDocument(r2, { ...table, document: doc({ a: 2 }) }, table);
		console.error = error;
		expect((await readTable(r2, 'reading'))!.document).toEqual(doc({ a: 2 }));
		expect(await listVersions(historyStore(raw), 'reading')).toEqual([]);
	});
});
