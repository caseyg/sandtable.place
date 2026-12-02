import { byUpdated, isPublished, toSummary, validId, type Block, type Table, type TableSummary } from '../tables';
import { isUntitled } from '../table-names';
import { keepVersion, versionDue, type HistorySegment, type HistoryStore, type HistoryVersion, historySegmentKey, listVersions } from '../table-history';
import { searchTableTexts, tableTexts, type TableSearchResult, type TableText } from '../table-search';

/*
 * Each table's summary is a row in D1 (`tables`, with its owner), so the browse page and a person's
 * own list are one query. The canvas itself is one object in the STATE bucket, `tables/<id>.json`,
 * and its history sits beside it under `tables/history/<id>/`.
 */
export interface TablesStore { db: D1Database; bucket: R2Bucket }

/** Both bindings, or null where tables can't be kept (a plain `vite dev`). */
export function tablesStore(env: { DB?: D1Database; STATE?: R2Bucket } | undefined): TablesStore | null {
	return env?.DB && env.STATE ? { db: env.DB, bucket: env.STATE } : null;
}

const tableKey = (id: string) => `tables/${id}.json`;
const searchKey = (owner: string) => `tables/search/${owner}.json`;
const JSON_TYPE = { httpMetadata: { contentType: 'application/json' } };

interface Row { id: string; owner: string; name: string; published: number; created: string; updated: string; count: number; preview: string; owner_name?: string; owner_handle?: string | null }

const toRow = (row: Row): TableSummary => ({
	id: row.id,
	owner: row.owner,
	name: row.name,
	published: !!row.published,
	created: row.created,
	updated: row.updated,
	count: row.count,
	preview: safePreview(row.preview),
	...(row.owner_name !== undefined ? { ownerName: row.owner_name, ownerHandle: row.owner_handle ?? null } : {})
});

function safePreview(value: string): Block[] {
	try {
		const list = JSON.parse(value) as unknown;
		return Array.isArray(list) ? (list as Block[]) : [];
	} catch {
		return [];
	}
}

const WITH_OWNER = 'SELECT tables.*, users.name AS owner_name, users.handle AS owner_handle FROM tables JOIN users ON users.id = tables.owner';

/** Everyone's published tables, newest change first: the browse page. */
export async function listPublishedTables(store: TablesStore | null, limit = 200): Promise<TableSummary[]> {
	if (!store) return [];
	const { results } = await store.db.prepare(`${WITH_OWNER} WHERE tables.published = 1 ORDER BY tables.updated DESC LIMIT ?`).bind(limit).all<Row>();
	return results.map(toRow);
}

/** One person's tables, drafts included when they are the one asking. */
export async function listTables(store: TablesStore | null, owner: string, options: { drafts?: boolean } = {}): Promise<TableSummary[]> {
	if (!store) return [];
	const { results } = await store.db
		.prepare(`${WITH_OWNER} WHERE tables.owner = ?${options.drafts ? '' : ' AND tables.published = 1'} ORDER BY tables.updated DESC`)
		.bind(owner)
		.all<Row>();
	return results.map(toRow);
}

export async function countTables(store: TablesStore, owner: string): Promise<number> {
	return (await store.db.prepare('SELECT COUNT(*) AS n FROM tables WHERE owner = ?').bind(owner).first<{ n: number }>())?.n ?? 0;
}

/** A table's summary alone, without reading its canvas. */
export async function tableSummary(store: TablesStore | null, id: string): Promise<TableSummary | null> {
	if (!store || !validId(id)) return null;
	const row = await store.db.prepare(`${WITH_OWNER} WHERE tables.id = ?`).bind(id).first<Row>();
	return row ? toRow(row) : null;
}

export async function readTable(store: TablesStore | null, id: string): Promise<Table | null> {
	const summary = await tableSummary(store, id);
	if (!store || !summary) return null;
	try {
		const object = await store.bucket.get(tableKey(id));
		const kept = object ? ((await object.json()) as Partial<Table>) : {};
		return { ...summary, document: kept.document ?? null, ...(kept.versioned ? { versioned: kept.versioned } : {}) };
	} catch (e) {
		console.error('Table read error:', e);
		return null;
	}
}

/** Writes the canvas, then the summary row. The owner never changes once a table is made. */
export async function writeTable(store: TablesStore, table: Table): Promise<TableSummary> {
	if (!table.owner) throw new Error('A table needs an owner.');
	await store.bucket.put(tableKey(table.id), JSON.stringify({ id: table.id, document: table.document, versioned: table.versioned }), JSON_TYPE);
	const summary = toSummary(table);
	await store.db
		.prepare(
			`INSERT INTO tables (id, owner, name, published, created, updated, count, preview) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
			 ON CONFLICT(id) DO UPDATE SET name = excluded.name, published = excluded.published, updated = excluded.updated, count = excluded.count, preview = excluded.preview`
		)
		.bind(summary.id, summary.owner, summary.name, isPublished(summary) ? 1 : 0, summary.created, summary.updated, summary.count, JSON.stringify(summary.preview ?? []))
		.run();
	return summary;
}

/** Takes a table away for good: its canvas, its history and its row. */
export async function deleteTable(store: TablesStore, id: string): Promise<void> {
	const keys: string[] = [tableKey(id)];
	let cursor: string | undefined;
	do {
		const listed = await store.bucket.list({ prefix: `tables/history/${id}/`, cursor });
		keys.push(...listed.objects.map((object) => object.key));
		cursor = listed.truncated ? listed.cursor : undefined;
	} while (cursor);
	for (let i = 0; i < keys.length; i += 1000) await store.bucket.delete(keys.slice(i, i + 1000));
	await store.db.prepare('DELETE FROM tables WHERE id = ?').bind(id).run();
}

/** A table's history, kept in the bucket beside it (`tables/history/<id>/`). */
export function historyStore(bucket: R2Bucket): HistoryStore {
	return {
		get: async (key) => (await bucket.get(key))?.json() ?? null,
		put: async (key, value) => void (await bucket.put(key, JSON.stringify(value), JSON_TYPE)),
		remove: async (keys) => void (await bucket.delete(keys))
	};
}

/**
 * Writes a table whose canvas changed, first keeping the canvas it replaces as a version of its
 * history. While a table is being changed a version is kept every little while, not at every save;
 * `keep` keeps one whatever the time, for a change that replaces the whole canvas (bringing an old
 * version back). History never stands in the way of a save.
 */
export async function writeTableDocument(store: TablesStore, table: Table, prior: Table | null, options: { keep?: boolean; now?: Date } = {}): Promise<TableSummary> {
	const next: Table = { ...table, versioned: prior?.versioned };
	const now = options.now ?? new Date();
	if (prior?.document && (options.keep || versionDue(prior.versioned, now))) {
		try {
			await keepVersion(historyStore(store.bucket), prior.id, prior.document, prior.updated);
			next.versioned = now.toISOString();
		} catch (e) {
			console.error('Table history write error:', e);
		}
	}
	if (!next.versioned) delete next.versioned;
	return writeTable(store, next);
}

/** The versions kept of a table, oldest first. */
export async function tableVersions(store: TablesStore | null, id: string): Promise<HistoryVersion[]> {
	if (!store || !validId(id)) return [];
	return listVersions(historyStore(store.bucket), id).catch((e) => (console.error('Table history read error:', e), []));
}

/** One segment of a table's history; null when there is none. */
export async function tableHistorySegment(store: TablesStore | null, id: string, seg: number): Promise<HistorySegment | null> {
	if (!store || !validId(id) || !Number.isInteger(seg) || seg < 0) return null;
	return (await historyStore(store.bucket).get(historySegmentKey(id, seg))) as HistorySegment | null;
}

/**
 * Gives a table a name if it still has none, and returns it as it now is; null when it is gone.
 * Nothing else about it changes (not even when it was last changed), and only if nobody named it
 * meanwhile.
 */
export async function renameUntitled(store: TablesStore, id: string, name: string): Promise<TableSummary | null> {
	const summary = await tableSummary(store, id);
	if (!summary) return null;
	if (!isUntitled(summary)) return summary;
	await store.db.prepare('UPDATE tables SET name = ? WHERE id = ? AND name = ?').bind(name, id, summary.name).run();
	return tableSummary(store, id);
}

/** What each table says, kept per person so a search reads one object, not every table. */
type SearchIndex = Record<string, { updated: string; texts: TableText[] }>;
/** How many changed tables one search reads again; the rest wait for the next. */
const SEARCH_REFRESH = 25;

/**
 * The things on one person's tables that hold the typed words. The words kept for a table are read
 * again once it has changed, so nothing has to be done when a table is saved. Others search that
 * person's published tables only; `drafts` adds the rest, for the person themselves.
 */
export async function searchTables(store: TablesStore | null, owner: string, query: string, drafts = false): Promise<TableSearchResult[]> {
	if (!store) return [];
	const tables = await listTables(store, owner, { drafts: true });
	const kept = await ownerIndex(store, owner, tables);
	const searched = tables.filter((table) => drafts || isPublished(table)).map((table) => ({ table, texts: kept[table.id]?.texts ?? [] }));
	return searchTableTexts(searched, query);
}

/**
 * One person's search index, with the words of tables changed since read again (`want` first, so
 * the tables asked for are fresh even when many have changed).
 */
async function ownerIndex(store: TablesStore, owner: string, tables: TableSummary[], want: Set<string> = new Set()): Promise<SearchIndex> {
	let kept: SearchIndex = {};
	try {
		const object = await store.bucket.get(searchKey(owner));
		const value = object ? ((await object.json()) as unknown) : null;
		if (value && typeof value === 'object' && !Array.isArray(value)) kept = value as SearchIndex;
	} catch (e) {
		console.error('Tables search index read error:', e);
	}
	const stale = tables
		.filter((table) => kept[table.id]?.updated !== table.updated)
		.sort((a, b) => Number(want.has(b.id)) - Number(want.has(a.id)))
		.slice(0, Math.max(SEARCH_REFRESH, [...want].length));
	const gone = Object.keys(kept).filter((id) => !tables.some((table) => table.id === id));
	if (stale.length || gone.length) {
		const read = await Promise.all(stale.map(async (table) => [table, await readTable(store, table.id)] as const));
		const next: SearchIndex = { ...kept };
		for (const id of gone) delete next[id];
		for (const [table, full] of read) if (full) next[table.id] = { updated: table.updated, texts: tableTexts(full.document) };
		kept = next;
		await store.bucket.put(searchKey(owner), JSON.stringify(next), JSON_TYPE).catch((e) => console.error('Tables search index write error:', e));
	}
	return kept;
}

/** At most this many tables' words in one answer. */
export const MAX_WORDS_ASKED = 50;

/**
 * What each of these tables says, for searching the list of tables in the browser, also without a
 * connection (`$lib/table-words`): a person's own tables, drafts included, and anyone's published.
 * Tables this viewer can't see are left out.
 */
export async function tableWords(store: TablesStore | null, viewer: string | null, ids: string[]): Promise<Record<string, { updated: string; texts: TableText[] }>> {
	const asked = [...new Set(ids.filter(validId))].slice(0, MAX_WORDS_ASKED);
	if (!store || !asked.length) return {};
	const { results } = await store.db.prepare(`SELECT id, owner, published FROM tables WHERE id IN (${asked.map(() => '?').join(',')})`).bind(...asked).all<{ id: string; owner: string; published: number }>();
	const visible = results.filter((row) => row.owner === viewer || !!row.published);
	const owners = new Map<string, Set<string>>();
	for (const row of visible) owners.set(row.owner, (owners.get(row.owner) ?? new Set()).add(row.id));
	const words: Record<string, { updated: string; texts: TableText[] }> = {};
	await Promise.all(
		[...owners].map(async ([owner, want]) => {
			const index = await ownerIndex(store, owner, await listTables(store, owner, { drafts: true }), want);
			for (const id of want) if (index[id]) words[id] = index[id];
		})
	);
	return words;
}

export { byUpdated };
