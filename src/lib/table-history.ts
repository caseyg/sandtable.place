/**
 * A table's history: what its canvas was at moments in the past, kept so it can be played back and
 * brought back. Shared by the server (kept in R2) and the demo (kept in the browser), through a
 * small `HistoryStore`.
 *
 * A version is kept as what changed since the one before (the records put and removed), in
 * segments that each start from a whole canvas. A segment is one object, so playing back a stretch
 * of history reads a few objects rather than one per version, and a version costs the bytes that
 * changed rather than the whole table again. See `docs/tables/history.md`.
 */

/** A tldraw document: its records by id, and the schema they were written with. */
export interface HistoryDocument {
	store: Record<string, unknown>;
	schema?: unknown;
}

/** What changed from one version to the next. */
export interface HistoryStep {
	put?: Record<string, unknown>;
	remove?: string[];
	/** The schema, when it changed too. */
	schema?: unknown;
}

/** A run of versions: a whole canvas, then each later version as what changed. */
export interface HistorySegment {
	base: HistoryDocument;
	steps: HistoryStep[];
}

/** One version, as the list of them names it: when the canvas was so, and where it is kept. */
export interface HistoryVersion {
	/** ISO time the table was last saved as this. */
	at: string;
	/** Which segment, and which place in it: 0 is its whole canvas, n its nth step. */
	seg: number;
	step: number;
	/** How many records the canvas held, to tell an empty table from a full one without reading it. */
	count: number;
}

export interface HistoryIndex {
	versions: HistoryVersion[];
}

/** Where history is kept: JSON values under keys. */
export interface HistoryStore {
	get(key: string): Promise<unknown | null>;
	put(key: string, value: unknown): Promise<void>;
	remove(keys: string[]): Promise<void>;
}

/** While a table is being changed, a version is kept this often at most. */
export const VERSION_INTERVAL_MS = 20_000;
/** A segment starts afresh from a whole canvas after this many steps, or once it is this large. */
export const SEGMENT_STEPS = 60;
export const SEGMENT_BYTES = 1_500_000;
/** The oldest segments are dropped past this many: some 6,000 versions a table. */
export const MAX_SEGMENTS = 100;

export const historyIndexKey = (id: string) => `tables/history/${id}/index.json`;
export const historySegmentKey = (id: string, seg: number) => `tables/history/${id}/${seg}.json`;

const asDocument = (value: unknown): HistoryDocument | null => {
	const store = (value as { store?: unknown } | null)?.store;
	return store && typeof store === 'object' ? (value as HistoryDocument) : null;
};

const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);

/** What turns one canvas into another; null when they are the same. */
export function diffDocuments(from: HistoryDocument, to: HistoryDocument): HistoryStep | null {
	const put: Record<string, unknown> = {};
	const remove: string[] = [];
	for (const [id, record] of Object.entries(to.store)) if (!same(from.store[id], record)) put[id] = record;
	for (const id of Object.keys(from.store)) if (!Object.hasOwn(to.store, id)) remove.push(id);
	const schema = same(from.schema, to.schema) ? undefined : to.schema;
	if (!Object.keys(put).length && !remove.length && schema === undefined) return null;
	return { ...(Object.keys(put).length ? { put } : {}), ...(remove.length ? { remove } : {}), ...(schema !== undefined ? { schema } : {}) };
}

/** The canvas a step leads to. The canvas it starts from is left as it was. */
export function applyStep(document: HistoryDocument, step: HistoryStep): HistoryDocument {
	const store = { ...document.store, ...step.put };
	for (const id of step.remove ?? []) delete store[id];
	return { store, schema: step.schema ?? document.schema };
}

/** The canvas at a place in a segment: 0 is the one it starts from. */
export function segmentDocument(segment: HistorySegment, step: number): HistoryDocument {
	let document = segment.base;
	for (const next of segment.steps.slice(0, step)) document = applyStep(document, next);
	return document;
}

/** Whether a table whose last version was kept at `versioned` is due another. */
export function versionDue(versioned: string | undefined, now: Date, interval = VERSION_INTERVAL_MS): boolean {
	const last = versioned ? Date.parse(versioned) : NaN;
	return !Number.isFinite(last) || now.getTime() - last >= interval;
}

async function readIndex(store: HistoryStore, id: string): Promise<HistoryIndex> {
	const value = (await store.get(historyIndexKey(id))) as HistoryIndex | null;
	return { versions: Array.isArray(value?.versions) ? value.versions : [] };
}

/** The versions kept of a table, oldest first. */
export async function listVersions(store: HistoryStore, id: string): Promise<HistoryVersion[]> {
	return (await readIndex(store, id)).versions;
}

export interface KeepOptions {
	segmentSteps?: number;
	segmentBytes?: number;
	maxSegments?: number;
}

/**
 * Keeps a canvas as the table's newest version, unless it is the same as the last one kept.
 * Returns whether a version was added.
 */
export async function keepVersion(store: HistoryStore, id: string, document: unknown, at: string, options: KeepOptions = {}): Promise<boolean> {
	const next = asDocument(document);
	if (!next) return false;
	const { segmentSteps = SEGMENT_STEPS, segmentBytes = SEGMENT_BYTES, maxSegments = MAX_SEGMENTS } = options;
	const index = await readIndex(store, id);
	const last = index.versions.at(-1);
	const count = Object.keys(next.store).length;
	const segment = last ? ((await store.get(historySegmentKey(id, last.seg))) as HistorySegment | null) : null;

	if (last && segment?.base) {
		const step = diffDocuments(segmentDocument(segment, segment.steps.length), next);
		if (!step) return false;
		if (segment.steps.length < segmentSteps && JSON.stringify(segment).length + JSON.stringify(step).length <= segmentBytes) {
			await store.put(historySegmentKey(id, last.seg), { base: segment.base, steps: [...segment.steps, step] } satisfies HistorySegment);
			index.versions.push({ at, seg: last.seg, step: segment.steps.length + 1, count });
			await store.put(historyIndexKey(id), index);
			return true;
		}
	}

	// The first version, a full segment, or one that couldn't be read: start from the whole canvas.
	const seg = last ? last.seg + 1 : 0;
	await store.put(historySegmentKey(id, seg), { base: next, steps: [] } satisfies HistorySegment);
	index.versions.push({ at, seg, step: 0, count });
	const oldest = seg - maxSegments + 1;
	const dropped = [...new Set(index.versions.filter((version) => version.seg < oldest).map((version) => version.seg))];
	index.versions = index.versions.filter((version) => version.seg >= oldest);
	await store.put(historyIndexKey(id), index);
	if (dropped.length) await store.remove(dropped.map((old) => historySegmentKey(id, old)));
	return true;
}

/** Forgets a table's history. */
export async function dropHistory(store: HistoryStore, id: string): Promise<void> {
	const segments = [...new Set((await readIndex(store, id)).versions.map((version) => version.seg))];
	await store.remove([...segments.map((seg) => historySegmentKey(id, seg)), historyIndexKey(id)]);
}

/** Reads versions' canvases, a segment at a time, keeping the segments it has read. */
export function historyReader(versions: HistoryVersion[], loadSegment: (seg: number) => Promise<HistorySegment | null>) {
	const segments = new Map<number, Promise<HistorySegment | null>>();
	// Scrubbing asks for neighbours: the last canvas worked out is one step from the next.
	let warm: { seg: number; step: number; document: HistoryDocument } | undefined;
	return {
		versions,
		/** The canvas of the nth version; null when it can't be read. */
		async document(n: number): Promise<HistoryDocument | null> {
			const version = versions[n];
			if (!version) return null;
			if (!segments.has(version.seg)) segments.set(version.seg, loadSegment(version.seg).catch(() => null));
			const segment = await segments.get(version.seg)!;
			if (!segment?.base || version.step > segment.steps.length) {
				// A failed read is tried again the next time it is asked for.
				if (!segment) segments.delete(version.seg);
				return null;
			}
			let document: HistoryDocument;
			if (warm && warm.seg === version.seg && warm.step <= version.step) {
				document = warm.document;
				for (const step of segment.steps.slice(warm.step, version.step)) document = applyStep(document, step);
			} else document = segmentDocument(segment, version.step);
			warm = { seg: version.seg, step: version.step, document };
			return document;
		}
	};
}

export type HistoryReader = ReturnType<typeof historyReader>;

/** When a version is from, as the history bar says it: the day and time, and the year when it isn't this one. */
export function versionLabel(at: string, now = new Date(), locale?: string): string {
	const date = new Date(at);
	if (Number.isNaN(date.getTime())) return '';
	return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', ...(date.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}), hour: 'numeric', minute: '2-digit' }).format(date);
}
