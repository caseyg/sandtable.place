/*
 * Searching the list of tables as you type, through everything on them, with or without a
 * connection.
 *
 * What each table says (its blocks' titles and excerpts, its notes and text, its areas' names: the
 * same `tableTexts` the server's search reads) is kept on this device in the offline database's
 * `words` store, one entry per table with the `updated` it was read at. Opening the list asks
 * Sandtable only for the tables changed since (`GET /api/tables?words=`), so after the first visit
 * a search costs nothing but the device's own time. A table changed on this device and not sent yet,
 * or made here, is read from its copy on the device, so what was typed offline is found offline.
 *
 * Matching is plain string search on folded text (lower case, no accents): every typed word has to
 * be somewhere on the table, in its name or on the canvas, and words match as they are being typed
 * ("tran" finds "transcript"). No index or library: a few hundred tables' words fold once and are
 * kept folded, and `includes` over them is quicker than a keystroke.
 */

import { done, keptTables, open, WORDS } from './offline-tables';
import { around, fold, searchWords, tableTexts, type TableText } from './table-search';

export interface TableWords {
	table: string;
	/** The table's `updated` when its words were read. */
	updated: string;
	texts: TableText[];
}

/** Where a table matched, to show under its card: the first thing on it holding the most typed words. */
export interface TableFound {
	/** The shape found, to open the table showing it; missing when only the name matched. */
	item?: string;
	icon: string;
	label: string;
	excerpt?: string;
}

const ASK_AT_ONCE = 50;
/** Wi-Fi without internet can hang rather than fail. */
const GIVE_UP_MS = 8000;

/** Every table's words kept on this device. Never throws: none is the answer then. */
export async function keptWords(): Promise<Map<string, TableWords>> {
	try {
		const all = (await done((await open()).transaction(WORDS, 'readonly').objectStore(WORDS).getAll())) as TableWords[];
		return new Map(all.map((entry) => [entry.table, entry]));
	} catch {
		return new Map();
	}
}

async function keepWords(entries: TableWords[], drop: string[] = []): Promise<void> {
	if (!entries.length && !drop.length) return;
	try {
		const store = (await open()).transaction(WORDS, 'readwrite').objectStore(WORDS);
		for (const entry of entries) store.put(entry);
		for (const table of drop) store.delete(table);
	} catch {
		/* No database (private browsing): searching still works on this visit. */
	}
}

/**
 * The words of every table listed, as fresh as can be had: kept ones at once (`onWords`), then those
 * of tables changed on this device, then, with a connection, Sandtable's for tables changed since
 * they were kept (`onWords` again as each batch arrives). Words of tables no longer listed are let go.
 */
export async function loadWords(tables: { id: string; updated: string; local?: boolean }[], person: string | null, onWords: (words: Map<string, TableWords>) => void): Promise<void> {
	const words = await keptWords();
	const onDevice = new Set<string>();
	// Changed here and not on Sandtable yet (or made here): what the device has is what to search.
	if (person) {
		for (const copy of await keptTables(person)) {
			const listed = tables.find((table) => table.id === copy.table);
			if (!listed || !copy.document) continue;
			const fresher = copy.local || copy.unsent || (copy.synced ?? '') > (words.get(copy.table)?.updated ?? '');
			if (!fresher) continue;
			if (copy.unsent || copy.local) onDevice.add(copy.table);
			words.set(copy.table, { table: copy.table, updated: copy.unsent || copy.local ? '' : (copy.synced ?? ''), texts: tableTexts(copy.document) });
		}
	}
	onWords(new Map(words));
	if (typeof navigator !== 'undefined' && navigator.onLine === false) return;

	const stale = tables.filter((table) => !table.local && !onDevice.has(table.id) && words.get(table.id)?.updated !== table.updated).map((table) => table.id);
	for (let at = 0; at < stale.length; at += ASK_AT_ONCE) {
		const ids = stale.slice(at, at + ASK_AT_ONCE);
		let answer: Record<string, { updated: string; texts: TableText[] }>;
		try {
			const response = await fetch(`/api/tables?words=${ids.join(',')}`, { credentials: 'same-origin', signal: AbortSignal.timeout(GIVE_UP_MS) });
			if (!response.ok) return;
			answer = ((await response.json()) as { words?: typeof answer }).words ?? {};
		} catch {
			return; // Gone offline: the kept words do until next time.
		}
		const fresh = Object.entries(answer).map(([table, entry]) => ({ table, updated: entry.updated, texts: entry.texts }));
		for (const entry of fresh) words.set(entry.table, entry);
		await keepWords(fresh);
		onWords(new Map(words));
	}
	const listed = new Set(tables.map((table) => table.id));
	await keepWords([], [...words.keys()].filter((table) => !listed.has(table)));
}

/** Each table's words folded once, so a keystroke only searches. */
const folded = new WeakMap<TableWords, { all: string; each: string[] }>();
function foldedWords(entry: TableWords) {
	let kept = folded.get(entry);
	if (!kept) {
		const each = entry.texts.map((text) => fold(`${text.title} ${text.text}`));
		kept = { all: each.join('\n'), each };
		folded.set(entry, kept);
	}
	return kept;
}

/**
 * The tables holding every typed word, in their name or anywhere on them; tables whose name has
 * them all come first, otherwise in the order given. Each comes with where it matched.
 */
export function findInTables<T extends { id: string; name: string }>(tables: T[], query: string, words: Map<string, TableWords>): { table: T; found?: TableFound }[] {
	const typed = searchWords(query);
	if (!typed.length) return tables.map((table) => ({ table }));
	const byName: { table: T; found?: TableFound }[] = [];
	const byWords: { table: T; found?: TableFound }[] = [];
	for (const table of tables) {
		const name = fold(table.name);
		const entry = words.get(table.id);
		const kept = entry ? foldedWords(entry) : null;
		if (!typed.every((word) => name.includes(word) || !!kept?.all.includes(word))) continue;
		const named = typed.every((word) => name.includes(word));
		(named ? byName : byWords).push({ table, found: entry && kept ? whereFound(entry, kept.each, typed, named) : undefined });
	}
	return [...byName, ...byWords];
}

function whereFound(entry: TableWords, each: string[], typed: string[], named: boolean): TableFound | undefined {
	// The thing that holds the most of the words not already in the name, the first of those.
	let best = -1;
	let most = 0;
	each.forEach((text, index) => {
		const count = typed.filter((word) => text.includes(word)).length;
		if (count > most) [best, most] = [index, count];
	});
	if (best < 0 || (named && most < typed.length)) return undefined;
	const text = entry.texts[best];
	// A block by its title, with the words around the match below it; a note or text by its words.
	const label = text.title || around(text.text, typed, 90);
	const excerpt = text.title && text.text && typed.some((word) => fold(text.text).includes(word)) ? around(text.text, typed, 120) : undefined;
	return { item: text.id, icon: text.icon, label, excerpt };
}

/** A text cut where the typed words are, for marking them: `[plain, marked, plain, …]`. */
export function marked(text: string, query: string): { text: string; hit: boolean }[] {
	const typed = searchWords(query);
	if (!typed.length) return [{ text, hit: false }];
	const folded = fold(text);
	// A letter whose lower case is longer (rare): no marks rather than marks in the wrong place.
	if (folded.length !== text.length) return [{ text, hit: false }];
	const hits = new Array<boolean>(text.length).fill(false);
	for (const word of typed) for (let at = folded.indexOf(word); at >= 0; at = folded.indexOf(word, at + word.length)) hits.fill(true, at, at + word.length);
	const parts: { text: string; hit: boolean }[] = [];
	for (let at = 0; at < text.length; at++) {
		const last = parts.at(-1);
		if (last && last.hit === hits[at]) last.text += text[at];
		else parts.push({ text: text[at], hit: hits[at] });
	}
	return parts;
}
