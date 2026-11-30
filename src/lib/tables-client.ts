import { ownerHint } from './owner';
import { searchBlocks } from './table-sources';
import { historyReader, historySegmentKey, keepVersion, listVersions, versionDue, type HistoryReader, type HistorySegment, type HistoryStore, type HistoryVersion } from './table-history';
import { searchTableTexts, tableTexts, type TableSearchResult } from './table-search';
import { isUntitled, UNTITLED } from './table-names';
import { tableWireframe } from './table-wireframe';
import { byUpdated, cleanName, emptyTable, linkBlock, summarizeDocument, toSummary, validId, type Block, type Table, type TableSummary } from './tables';

/**
 * Who is looking at tables, and where changes go: the signed-in owner saves to the site, `demo`
 * (`?owner=demo` away from caseyagollan.com, where sign-in is off) saves in this browser only,
 * and visitors only look. `pass`: a browser that opened one table from the Claude connector and may
 * change that table alone (`$lib/server/table-pass`), without the owner's other tools.
 */
export type TablesMode = 'owner' | 'pass' | 'demo' | 'visitor';

export interface TablesSession {
	mode: TablesMode;
	csrf?: string;
	/** The owner's tables, drafts included. */
	tables?: TableSummary[];
}

const DEMO_FLAG = 'tables-demo';
const DEMO_STORE = 'tables-demo-store';

/** Remembers `?owner=demo` for this tab, so moving between tables keeps it. */
function demoRequested(): boolean {
	if (location.hostname === 'caseyagollan.com') return false;
	try {
		if (new URLSearchParams(location.search).get('owner') === 'demo') sessionStorage.setItem(DEMO_FLAG, '1');
		return sessionStorage.getItem(DEMO_FLAG) === '1';
	} catch {
		return new URLSearchParams(location.search).get('owner') === 'demo';
	}
}

export async function tablesSession(): Promise<TablesSession> {
	if (ownerHint()) {
		try {
			const response = await fetch('/api/tables?owner', { credentials: 'same-origin' });
			const data = (await response.json()) as { owner?: boolean; csrf?: string; tables?: TableSummary[] };
			if (response.ok && data.owner && data.csrf) return { mode: 'owner', csrf: data.csrf, tables: data.tables };
		} catch {
			/* Fall through: without a session the page is read-only. */
		}
	}
	return { mode: demoRequested() ? 'demo' : 'visitor' };
}

async function send<T>(session: TablesSession, method: string, path: string, body: unknown): Promise<T> {
	const response = await fetch(path, {
		method,
		credentials: 'same-origin',
		headers: { 'content-type': 'application/json', 'x-csrf-token': session.csrf ?? '' },
		body: JSON.stringify(body)
	});
	const data = (await response.json().catch(() => ({}))) as T & { error?: string };
	if (!response.ok) throw new Error(data.error || 'The table couldn’t be saved.');
	return data;
}

/* The demo keeps whole tables in localStorage. It can be unavailable; then nothing persists. */

interface DemoTable extends Table {
	/** Blocks to set out when the sample table first opens. */
	seed?: Block[];
}

function demoStore(): Record<string, DemoTable> {
	try {
		return JSON.parse(localStorage.getItem(DEMO_STORE) ?? '{}') as Record<string, DemoTable>;
	} catch {
		return {};
	}
}

function writeDemo(store: Record<string, DemoTable>) {
	try {
		localStorage.setItem(DEMO_STORE, JSON.stringify(store));
	} catch {
		/* Full or blocked: changes last as long as the page. */
	}
}

const DEMO_HISTORY = 'tables-demo-history';

/** The demo's history sits in localStorage too, a few segments of it: enough to try the slider. */
function demoHistory(): HistoryStore {
	const read = (): Record<string, unknown> => {
		try {
			return JSON.parse(localStorage.getItem(DEMO_HISTORY) ?? '{}') as Record<string, unknown>;
		} catch {
			return {};
		}
	};
	const write = (all: Record<string, unknown>) => {
		try {
			localStorage.setItem(DEMO_HISTORY, JSON.stringify(all));
		} catch {
			/* Full or blocked: the demo goes without its history. */
		}
	};
	return {
		get: async (key) => read()[key] ?? null,
		put: async (key, value) => write({ ...read(), [key]: value }),
		remove: async (keys) => write(Object.fromEntries(Object.entries(read()).filter(([key]) => !keys.includes(key))))
	};
}

/** A first table for the demo, set with real posts, books, wiki pages and Are.na blocks from the search index. */
async function sampleTable(): Promise<DemoTable> {
	const [posts, books, wiki, arena] = await Promise.all([searchBlocks('changelog', 'post', 2), searchBlocks('', 'book', 40), searchBlocks('', 'wiki', 2), searchBlocks('', 'arena', 40)]);
	const covers = (books ?? []).filter((book) => book.image).slice(0, 3);
	const pictures = (arena ?? []).filter((block) => block.image).slice(0, 2);
	const link = linkBlock('https://tabletop.grantcuster.com');
	const seed = [...(posts ?? []), ...covers, ...(wiki ?? []), ...pictures, ...(link ? [link] : [])];
	return { ...emptyTable('Sample table'), seed, published: true };
}

export async function listDemoTables(): Promise<TableSummary[]> {
	const store = demoStore();
	if (!Object.keys(store).length) {
		const sample = await sampleTable();
		store[sample.id] = sample;
		writeDemo(store);
	}
	return Object.values(store).map(({ seed: _seed, ...table }) => toSummary(table)).sort(byUpdated);
}

/** The tables this session can see, for a page that wasn't given them. */
export async function listTables(session: TablesSession): Promise<TableSummary[]> {
	if (session.mode === 'demo') return listDemoTables();
	if (session.tables) return session.tables;
	try {
		const response = await fetch('/api/tables');
		return response.ok ? (((await response.json()) as { tables?: TableSummary[] }).tables ?? []) : [];
	} catch {
		return [];
	}
}

export function readDemoTable(id: string): DemoTable | null {
	return validId(id) ? (demoStore()[id] ?? null) : null;
}

/** The things on tables that hold the typed words: the site's tables, or this browser's in the demo. */
export async function searchTables(mode: TablesMode, query: string, signal?: AbortSignal): Promise<TableSearchResult[]> {
	if (mode === 'demo') {
		const tables = Object.values(demoStore()).sort(byUpdated);
		return searchTableTexts(tables.map((table) => ({ table, texts: tableTexts(table.document) })), query);
	}
	const response = await fetch(`/api/tables?search=${encodeURIComponent(query)}`, { credentials: 'same-origin', signal });
	const data = (response.ok ? await response.json() : null) as { results?: TableSearchResult[] } | null;
	return data?.results ?? [];
}

/** Creates a table and returns it: empty, or starting from a canvas (an old version made a table of its own). */
export async function createTable(session: TablesSession, name = UNTITLED, document?: unknown): Promise<Table> {
	if (session.mode === 'demo') {
		const table = { ...emptyTable(cleanName(name) ?? UNTITLED), ...(document ? { document, ...summarizeDocument(document) } : {}) };
		writeDemo({ ...demoStore(), [table.id]: table });
		return table;
	}
	return (await send<{ table: Table }>(session, 'POST', '/api/tables', { name, ...(document ? { document } : {}) })).table;
}

/**
 * A table's history, oldest first, for whoever may change it here: the versions kept, and a reader
 * that works out each one's canvas, a segment at a time.
 */
export async function tableHistory(session: TablesSession, id: string): Promise<HistoryReader> {
	if (session.mode === 'demo') {
		const store = demoHistory();
		return historyReader(await listVersions(store, id), async (seg) => (await store.get(historySegmentKey(id, seg))) as HistorySegment | null);
	}
	const response = await fetch(`/api/tables/${id}/history`, { credentials: 'same-origin' });
	const data = (await response.json().catch(() => ({}))) as { versions?: HistoryVersion[]; error?: string };
	if (!response.ok) throw new Error(data.error || 'The table’s history couldn’t be read.');
	return historyReader(data.versions ?? [], async (seg) => {
		const read = await fetch(`/api/tables/${id}/history?segment=${seg}`, { credentials: 'same-origin' });
		return read.ok ? (((await read.json()) as { segment?: HistorySegment }).segment ?? null) : null;
	});
}

/**
 * Saves a rename, a canvas, publishing, or several together, and returns the table's new summary.
 * `keep` leaves the canvas being replaced in the table's history whatever the time.
 */
export async function saveTable(session: TablesSession, id: string, change: { name?: string; document?: unknown; published?: boolean; keep?: boolean }): Promise<TableSummary> {
	if (session.mode === 'demo') {
		const store = demoStore();
		const current = store[id] ?? emptyTable(UNTITLED, id);
		const next: DemoTable = { ...current, updated: new Date().toISOString() };
		if (change.name !== undefined) next.name = cleanName(change.name) ?? current.name;
		if (change.published !== undefined) next.published = change.published;
		if (change.document !== undefined) {
			const now = new Date();
			if (current.document && (change.keep || versionDue(current.versioned, now))) {
				await keepVersion(demoHistory(), id, current.document, current.updated, { maxSegments: 3, segmentBytes: 400_000 }).catch(() => false);
				next.versioned = now.toISOString();
			}
			next.document = change.document;
			delete next.seed;
			Object.assign(next, summarizeDocument(change.document));
		}
		writeDemo({ ...store, [id]: next });
		const { seed: _seed, ...table } = next;
		return toSummary(table);
	}
	return (await send<{ table: TableSummary }>(session, 'PUT', `/api/tables/${id}`, change)).table;
}

/* Names being found for tables just left, so the list of tables can show them when they come. */
const naming = new Map<string, Promise<string | null>>();

/**
 * Asks for a name for a table that is being left still untitled. The answer comes after the page
 * is gone, so the request outlives it (`keepalive`); a failure is nothing, since the site names
 * tables left untitled on its own a few minutes later.
 */
export function nameOnLeave(session: TablesSession, table: { id: string; name: string }): void {
	if (session.mode !== 'owner' || !isUntitled(table) || naming.has(table.id)) return;
	const found = fetch(`/api/tables/${table.id}/name`, { method: 'POST', credentials: 'same-origin', keepalive: true, headers: { 'x-csrf-token': session.csrf ?? '' } })
		.then(async (response) => (response.ok ? (((await response.json()) as { name?: string | null }).name ?? null) : null))
		.catch(() => null);
	naming.set(table.id, found);
	void found.then(() => setTimeout(() => naming.delete(table.id), 5000));
}

/** The list with the names that were being found as it loaded: a table left a moment ago shows its new name. */
export async function withNewNames(tables: TableSummary[]): Promise<TableSummary[]> {
	if (!naming.size) return tables;
	const names = new Map(await Promise.all([...naming].map(async ([id, name]) => [id, await name] as const)));
	return tables.map((table) => { const name = names.get(table.id); return name && isUntitled(table) ? { ...table, name } : table; });
}

/** Names every untitled table that has words on it, a few at a time, telling `onnamed` as they come. */
export async function nameUntitledTables(session: TablesSession, onnamed: (named: { id: string; name: string }[]) => void): Promise<number> {
	let count = 0;
	for (let round = 0; round < 100; round++) {
		const { named, left } = await send<{ named: { id: string; name: string }[]; left: number }>(session, 'POST', '/api/tables/names', {});
		count += named.length;
		if (named.length) onnamed(named);
		if (!left) break;
	}
	return count;
}

/**
 * Starts a draft post with the table in it and returns where it opens in the composer. `picture`
 * is the table drawn by the open canvas; without one the post frames the table live.
 */
export async function postTable(session: TablesSession, id: string, picture?: Blob): Promise<string> {
	const response = await fetch(`/api/tables/${id}/post`, {
		method: 'POST',
		credentials: 'same-origin',
		headers: { 'content-type': picture ? picture.type : 'application/json', 'x-csrf-token': session.csrf ?? '' },
		body: picture ?? JSON.stringify({ as: 'embed' })
	});
	const data = (await response.json().catch(() => ({}))) as { href?: string; error?: string };
	if (!response.ok || !data.href) throw new Error(data.error || 'The post couldn’t be started.');
	return data.href;
}

/** Keeps `?owner=demo` on links between tables in the demo, so a copied link works the same. */
export const tableHref = (id: string, mode: TablesMode) => `/tables/${id}/${mode === 'demo' ? '?owner=demo' : ''}`;

/** Where a table's picture comes from: drawn by the server from the saved canvas, or here in the demo. */
export function thumbnailUrl(table: TableSummary, mode: TablesMode): string | undefined {
	if (mode === 'demo') {
		const svg = tableWireframe(readDemoTable(table.id)?.document);
		return svg ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}` : undefined;
	}
	return `/api/tables/${table.id}/thumbnail?v=${encodeURIComponent(table.updated)}`;
}
