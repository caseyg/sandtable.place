import { describe, expect, test } from 'bun:test';
import { canvasChanges, mergeCanvases, newerCopy, type KeptTable } from '../src/lib/offline-tables';

const canvas = (records: Record<string, unknown>) => ({ store: records, schema: { v: 1 } });

describe('mergeCanvases', () => {
	const base = canvas({ 'shape:a': { x: 0 }, 'shape:b': { x: 0 }, 'shape:c': { x: 0 } });

	test('keeps changes made elsewhere to records left alone here', () => {
		const local = canvas({ 'shape:a': { x: 5 }, 'shape:b': { x: 0 }, 'shape:c': { x: 0 } });
		const remote = canvas({ 'shape:a': { x: 0 }, 'shape:b': { x: 9 }, 'shape:c': { x: 0 }, 'shape:d': { x: 1 } });
		expect(mergeCanvases(base, local, remote)).toEqual(canvas({ 'shape:a': { x: 5 }, 'shape:b': { x: 9 }, 'shape:c': { x: 0 }, 'shape:d': { x: 1 } }));
	});

	test('a record added or removed here stays added or removed', () => {
		const local = canvas({ 'shape:a': { x: 0 }, 'shape:b': { x: 0 }, 'shape:e': { x: 2 } });
		const remote = base;
		expect(mergeCanvases(base, local, remote)).toEqual(canvas({ 'shape:a': { x: 0 }, 'shape:b': { x: 0 }, 'shape:e': { x: 2 } }));
	});

	test('a record removed elsewhere and left alone here goes', () => {
		const remote = canvas({ 'shape:a': { x: 0 }, 'shape:b': { x: 0 } });
		expect(mergeCanvases(base, base, remote)).toEqual(remote);
	});

	test('where both changed one record, this device wins', () => {
		const local = canvas({ ...base.store, 'shape:a': { x: 5 } });
		const remote = canvas({ ...base.store, 'shape:a': { x: 7 } });
		expect((mergeCanvases(base, local, remote) as { store: Record<string, unknown> }).store['shape:a']).toEqual({ x: 5 });
	});

	test('without a base, this device wins whole', () => {
		const local = canvas({ 'shape:z': {} });
		expect(mergeCanvases(undefined, local, base)).toBe(local);
	});
});

describe('newerCopy', () => {
	const copy = (over: Partial<KeptTable>): KeptTable => ({ key: 'p:t', person: 'p', table: 't', document: {}, changed: '2026-12-01T10:00:00Z', synced: '2026-12-01T09:00:00Z', unsent: false, ...over });

	test('an unsent copy always opens', () => {
		expect(newerCopy(copy({ unsent: true, synced: null }), { updated: '2026-12-02T00:00:00Z' })).not.toBeNull();
	});
	test('a copy in step with a newer save than the page was given opens', () => {
		expect(newerCopy(copy({ synced: '2026-12-01T09:00:00Z' }), { updated: '2026-12-01T08:00:00Z' })).not.toBeNull();
	});
	test('the page wins when it is as new or newer', () => {
		expect(newerCopy(copy({}), { updated: '2026-12-01T09:00:00Z' })).toBeNull();
		expect(newerCopy(copy({}), { updated: '2026-12-01T11:00:00Z' })).toBeNull();
		expect(newerCopy(null, { updated: '2026-12-01T11:00:00Z' })).toBeNull();
	});
});

describe('canvasChanges', () => {
	test('lists what changed here since the base, and what was removed', () => {
		const base = canvas({ a: { id: 'a', x: 1 }, b: { id: 'b', x: 1 }, c: { id: 'c', x: 1 } });
		const local = canvas({ a: { id: 'a', x: 1 }, b: { id: 'b', x: 2 }, d: { id: 'd', x: 1 } });
		const { puts, deletes } = canvasChanges(base, local);
		expect(puts).toEqual([{ id: 'b', x: 2 }, { id: 'd', x: 1 }]);
		expect(deletes).toEqual(['c']);
	});
	test('is nothing without a base', () => {
		expect(canvasChanges(null, canvas({ a: { id: 'a' } }))).toEqual({ puts: [], deletes: [] });
	});
});
