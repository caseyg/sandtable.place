/**
 * Which pages on a table link to one another, from the links kept with each page's text: what live
 * mode joins a new save to (`/api/sources/linked`). The parts with no server in them, shared by
 * the store and its tests.
 */
import { linkKey } from './tables';

/** As many pages on a table as are looked at for each new one. */
export const LINKED_OTHERS_MAX = 300;

/**
 * An address as the page it is, for telling whether one page links to another: its `linkKey`, its
 * escapes read (`Calm_technology` and `Calm%5Ftechnology` are one page) and Wikipedia's phone
 * addresses taken as the page itself.
 */
export function pageKey(url: string): string {
	let key = linkKey(url).replace(/^([a-z-]+)\.m\.(wikipedia|wiktionary|wikiquote|wikibooks|wikivoyage)\.org/, '$1.$2.org');
	try {
		key = decodeURI(key);
	} catch {
		// Escapes that don't read as text stay as they are.
	}
	return key;
}

/** A page, by its address and the addresses its text links to. */
export interface LinkedPage {
	url: string;
	links?: string[];
}

/**
 * Which of `others` a page links to (`to`) and which link to it (`from`), by their own `url`s. A page
 * is never linked to itself, and the same page at another address counts as itself.
 */
export function linkedWith(page: LinkedPage, others: LinkedPage[]): { to: string[]; from: string[] } {
	const self = pageKey(page.url);
	const out = new Set((page.links ?? []).map(pageKey));
	const to: string[] = [];
	const from: string[] = [];
	for (const other of others) {
		const key = pageKey(other.url);
		if (key === self) continue;
		if (out.has(key)) to.push(other.url);
		if (other.links?.some((link) => pageKey(link) === self)) from.push(other.url);
	}
	return { to, from };
}

/** How one new block is joined to the others on the table: by their ids, an arrow each way the links go. */
export interface LinkedJoin {
	/** The other block's id on the table. */
	other: string;
	/** The new page links to it. */
	to: boolean;
	/** It links to the new page. */
	from: boolean;
}

/** The answer of `/api/sources/linked` as joins to draw, given the ids of the pages it was asked about. */
export function joinsFor(found: { to?: string[]; from?: string[] }, others: { id: string; url: string }[]): LinkedJoin[] {
	const to = new Set(found.to ?? []);
	const from = new Set(found.from ?? []);
	return others.filter((other) => to.has(other.url) || from.has(other.url)).map((other) => ({ other: other.id, to: to.has(other.url), from: from.has(other.url) }));
}

/** Asks which of the pages on a table one page links to, or is linked from. Never throws: nothing found is no joins. */
export async function askLinked(url: string, others: string[], fetcher: typeof fetch = fetch): Promise<{ to: string[]; from: string[] }> {
	if (!others.length) return { to: [], from: [] };
	try {
		const response = await fetcher('/api/sources/linked', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url, others: others.slice(0, LINKED_OTHERS_MAX) }) });
		if (!response.ok) return { to: [], from: [] };
		const body = (await response.json()) as { to?: unknown; from?: unknown };
		const urls = (value: unknown) => (Array.isArray(value) ? value.filter((one): one is string => typeof one === 'string') : []);
		return { to: urls(body.to), from: urls(body.from) };
	} catch {
		return { to: [], from: [] };
	}
}

/** One line to draw between two blocks: from the page that links to the page linked to, a head at both ends when each links to the other. */
export interface LinkLine {
	from: string;
	to: string;
	both: boolean;
}

/** Joins as lines (`LinkLine`), from the block they were found for. */
export const linesOf = (id: string, joins: LinkedJoin[]): LinkLine[] =>
	joins.filter((join) => join.to || join.from).map((join) => ({ from: join.to ? id : join.other, to: join.to ? join.other : id, both: join.to && join.from }));

/**
 * The lines for several blocks' joins at once, each pair of blocks once: two selected pages that
 * link to each other are found from both sides, and drawn as one line with a head at both ends.
 */
export function mergeLines(lines: LinkLine[]): LinkLine[] {
	const pairs = new Map<string, { a: string; b: string; ab: boolean; ba: boolean }>();
	for (const line of lines) {
		if (line.from === line.to) continue;
		const [a, b] = [line.from, line.to].toSorted();
		const pair = pairs.get(`${a} ${b}`) ?? { a, b, ab: false, ba: false };
		const forward = line.from === a;
		if (forward || line.both) pair.ab = true;
		if (!forward || line.both) pair.ba = true;
		pairs.set(`${a} ${b}`, pair);
	}
	return [...pairs.values()].map((pair) => (pair.ab ? { from: pair.a, to: pair.b, both: pair.ba } : { from: pair.b, to: pair.a, both: false }));
}

/** As many selected pages as are asked about at once: the rest of a big selection waits its turn. */
const ASK_AT_ONCE = 6;
/** As many selected pages as are looked at for one press: one ask each. */
export const LINKED_SELECTED_MAX = 40;

/**
 * The lines between the selected pages and every other page on the table that they link with, or
 * that link to them: one ask per selected page, a few at a time. Pages that aren't whole pages
 * (a picture, a quote, a note) are left out.
 */
export async function linksForSelection(selected: string[], pages: { id: string; url: string }[], ask: (url: string, others: string[]) => Promise<{ to: string[]; from: string[] }> = askLinked): Promise<LinkLine[]> {
	const chosen = new Set(selected.map((id) => id.replace(/^shape:/, '')));
	const mine = pages.filter((page) => chosen.has(page.id)).slice(0, LINKED_SELECTED_MAX);
	const lines: LinkLine[] = [];
	for (let at = 0; at < mine.length; at += ASK_AT_ONCE) {
		await Promise.all(mine.slice(at, at + ASK_AT_ONCE).map(async (page) => {
			const others = pages.filter((other) => other.id !== page.id);
			if (!others.length) return;
			const found = await ask(page.url, others.map((other) => other.url));
			lines.push(...linesOf(page.id, joinsFor(found, others)));
		}));
	}
	return mergeLines(lines);
}
