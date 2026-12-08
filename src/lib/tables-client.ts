import { historyReader, type HistoryReader, type HistorySegment, type HistoryVersion } from './table-history';
import type { TableSearchResult } from './table-search';
import { isUntitled, UNTITLED } from './table-names';
import type { Table, TableSummary } from './tables';
import { documentMarkdown } from './table-markdown';
import { isLocalTable, knownPerson, rememberPerson } from './offline-tables';

/**
 * Who is looking at a table, and where changes go: its `owner` saves to the site; `pass`, a
 * browser holding an invitation that lets it change this table alone (`$lib/server/table-pass`);
 * `visitor`, anyone else, who only looks (and, signed in, can still make tables of their own).
 */
export type TablesMode = 'owner' | 'pass' | 'visitor';

export interface TablesPerson { id: string; name: string; handle: string }

export interface TablesSession {
	mode: TablesMode;
	csrf?: string;
	/** Who is signed in, if anyone. */
	user?: TablesPerson | null;
	/** Their own tables, drafts included. */
	tables?: TableSummary[];
	/** Everyone's published tables. */
	published?: TableSummary[];
	/** Sandtable couldn't be reached: who is here is who was last signed in on this device, and there is no CSRF token until it can be. */
	offline?: boolean;
}

/**
 * Who is here, for a page about the table owned by `owner` (or, with none, the list of tables, where
 * being signed in is being the owner of one's own).
 */
export async function tablesSession(owner?: string): Promise<TablesSession> {
	try {
		const response = await fetch('/api/tables', { credentials: 'same-origin', cache: 'no-store' });
		const data = (await response.json()) as { user?: TablesPerson | null; csrf?: string; tables?: TableSummary[]; published?: TableSummary[] };
		if (response.ok && data.user && data.csrf) {
			rememberPerson(data.user);
			return { mode: owner === undefined || owner === data.user.id ? 'owner' : 'visitor', csrf: data.csrf, user: data.user, tables: data.tables, published: data.published };
		}
		if (response.ok) {
			rememberPerson(null);
			return { mode: 'visitor', user: null, published: data.published };
		}
	} catch {
		// No connection: whoever was last signed in here still owns their tables, to change on this device until it's back.
		const person = knownPerson();
		if (person) return { mode: owner === undefined || owner === person.id ? 'owner' : 'visitor', csrf: '', user: { id: person.id, name: person.name, handle: person.handle ?? '' }, offline: true };
		return { mode: 'visitor', user: null, offline: true };
	}
	return { mode: 'visitor', user: null };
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

/** The tables this session can see, for a page that wasn't given them. */
export async function listTables(session: TablesSession): Promise<TableSummary[]> {
	if (session.tables) return session.tables;
	if (!session.user) return [];
	try {
		const response = await fetch('/api/tables', { credentials: 'same-origin' });
		return response.ok ? (((await response.json()) as { tables?: TableSummary[] }).tables ?? []) : [];
	} catch {
		return [];
	}
}

/** The things on the signed-in person's own tables that hold the typed words. */
export async function searchTables(_mode: TablesMode, query: string, signal?: AbortSignal): Promise<TableSearchResult[]> {
	const response = await fetch(`/api/tables?search=${encodeURIComponent(query)}`, { credentials: 'same-origin', signal });
	const data = (response.ok ? await response.json() : null) as { results?: TableSearchResult[] } | null;
	return data?.results ?? [];
}

/** Creates a table and returns it: empty, or starting from a canvas (an old version made a table of its own). */
export async function createTable(session: TablesSession, name = UNTITLED, document?: unknown, id?: string): Promise<Table> {
	return (await send<{ table: Table }>(session, 'POST', '/api/tables', { name, ...(document ? { document } : {}), ...(id ? { id } : {}) })).table;
}

/** What a table's copy is called: its name with “copy” after it. */
export const copyName = (name: string) => `${name || UNTITLED} copy`;

/**
 * A copy of a table, as a new draft of the signed-in person's own: of one of their tables, or of
 * anyone's published one. `document` is the canvas to copy when the page has it open (it may be
 * newer than what Sandtable has kept); otherwise the kept canvas is read first.
 */
export async function duplicateTable(session: TablesSession, table: { id: string; name: string }, document?: unknown): Promise<Table> {
	if (document === undefined) {
		const response = await fetch(`/api/tables/${table.id}`, { credentials: 'same-origin' });
		const data = (await response.json().catch(() => ({}))) as { table?: Table; error?: string };
		if (!response.ok || !data.table) throw new Error(data.error || 'The table couldn’t be read.');
		document = data.table.document;
	}
	return createTable(session, copyName(table.name), document ?? undefined);
}

/**
 * A table's history, oldest first, for whoever may change it here: the versions kept, and a reader
 * that works out each one's canvas, a segment at a time.
 */
export async function tableHistory(_session: TablesSession, id: string): Promise<HistoryReader> {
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
	return (await send<{ table: TableSummary }>(session, 'PUT', `/api/tables/${id}`, change)).table;
}

/** Deletes a table, its canvas and its history, for its owner. */
export async function deleteTable(session: TablesSession, id: string): Promise<void> {
	await send<{ deleted: boolean }>(session, 'DELETE', `/api/tables/${id}`, {});
}

/**
 * A link to send someone, to the table and its call: whoever opens it within a day can join, to
 * change the table with everyone on it (`edit`) or only to talk and watch.
 */
export async function inviteLink(session: TablesSession, id: string, edit: boolean): Promise<string> {
	return (await send<{ url: string }>(session, 'POST', `/api/tables/${id}/invite`, { edit })).url;
}

/** Everything on a table as Markdown, under its name, read from what Sandtable has saved. */
export async function tableMarkdown(id: string): Promise<string> {
	const response = await fetch(`/api/tables/${id}`, { credentials: 'same-origin' });
	const data = (await response.json().catch(() => ({}))) as { table?: Table; error?: string };
	if (!response.ok || !data.table) throw new Error(data.error || 'The table couldn’t be read.');
	return documentMarkdown(data.table.name, data.table.document, location.origin);
}

/**
 * Puts words on the clipboard that are still being fetched. Safari only lets a page write to the
 * clipboard during the tap that asked, so the write starts then and waits for the words.
 */
export async function copyLater(text: Promise<string>): Promise<void> {
	if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
		try {
			await navigator.clipboard.write([new ClipboardItem({ 'text/plain': text.then((words) => new Blob([words], { type: 'text/plain' })) })]);
			return;
		} catch (cause) {
			// The words themselves failed: say why, rather than trying again.
			await text;
			if (!(cause instanceof DOMException)) throw cause;
		}
	}
	await navigator.clipboard.writeText(await text);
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
	const found = askName(session, table.id, { keepalive: true }).then((answer) => answer.name);
	naming.set(table.id, found);
	void found.then(() => setTimeout(() => naming.delete(table.id), 5000));
}

/** What the site said when asked for a table's name: its name now (null while it stays untitled), and `off` when naming isn't on for it. */
export type NameAnswer = { name: string | null; named: boolean; off: boolean };

/** Asks the site to name a table that is still untitled from what is on it. Never throws: a failure is an answer with no name. */
export async function askName(session: TablesSession, id: string, options: { keepalive?: boolean } = {}): Promise<NameAnswer> {
	try {
		const response = await fetch(`/api/tables/${id}/name`, { method: 'POST', credentials: 'same-origin', keepalive: options.keepalive, headers: { 'x-csrf-token': session.csrf ?? '' } });
		if (!response.ok) return { name: null, named: false, off: false };
		const data = (await response.json()) as { name?: string | null; named?: boolean; off?: boolean };
		return { name: data.name ?? null, named: !!data.named, off: !!data.off };
	} catch {
		return { name: null, named: false, off: false };
	}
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

/** A table's page. */
/** A table's page; one made on this device and not yet on Sandtable opens from the page the app keeps for those. */
export const tableHref = (id: string, _mode?: TablesMode) => (isLocalTable(id) ? draftHref(id) : `/tables/${id}/`);
/** A table made on this device that Sandtable hasn't got yet: it opens from the page the app keeps for those. */
export const draftHref = (id: string) => `/tables/draft?id=${id}`;

/** Where a table's picture comes from: drawn by the server from the saved canvas. */
export function thumbnailUrl(table: TableSummary, _mode?: TablesMode): string | undefined {
	if (isLocalTable(table.id)) return undefined;
	return `/api/tables/${table.id}/thumbnail?v=${encodeURIComponent(table.updated)}`;
}
