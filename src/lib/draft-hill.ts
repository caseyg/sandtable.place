/**
 * The drafts hill chart: where each unpublished post stands, from "figuring it out" (left of the
 * top) to "getting it done" (right of it), as Basecamp draws scopes of work. Casey sets the
 * places by hand; visitors see dots and, on hover, titles. Everything here is pure.
 */

/** A draft as the publishing side knows it. */
export interface HillDraft {
	/** `c:<id>` for a composer draft, `p:<path>` for a post marked draft in the content repository. */
	key: string;
	title: string;
	/** Where the owner edits it. Never sent to visitors. */
	href: string;
}

/** A draft with its place on the hill. The list's order is the owner's order. */
export interface HillItem extends HillDraft {
	/** 0 (just started) to 100 (done); 50 is the top. */
	x: number;
	hidden: boolean;
}

/** All a visitor is given: a place and a title. No ids, addresses, kinds or dates. */
export interface HillDot {
	x: number;
	title: string;
}

export type HillAction =
	| { action: 'move'; key: string; x: number }
	| { action: 'hide' | 'show'; key: string }
	| { action: 'order'; keys: string[] };

const MAX_ITEMS = 200;
const MAX_TITLE = 80;
const MAX_KEY = 300;

export const clampX = (x: number): number => Math.round(Math.min(100, Math.max(0, Number.isFinite(x) ? x : 0)) * 10) / 10;

/** The hill's height (0 to 1) at a place: a smooth bell that meets the ground at both ends. */
export const hillHeight = (x: number): number => 0.5 - 0.5 * Math.cos((2 * Math.PI * clampX(x)) / 100);

/** Which side of the hill a place is on, in words. */
export const hillSide = (x: number): string => (x < 50 ? 'figuring it out' : x > 50 ? 'getting it done' : 'at the top');

export const composerDraftKey = (id: string): string => `c:${id}`;
export const contentDraftKey = (path: string): string => `p:${path}`;

const title = (value: unknown): string => {
	const text = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
	return text.length > MAX_TITLE ? `${text.slice(0, MAX_TITLE - 1)}…` : text || 'Untitled';
};
const key = (value: unknown): string | null => (typeof value === 'string' && /^[cp]:\S+$/.test(value) && value.length <= MAX_KEY ? value : null);
/** Only the site's own pages: an owner link is never somewhere else. */
const href = (value: unknown): string => (typeof value === 'string' && /^\/(?!\/)[^\s\\]*$/.test(value) && value.length <= 600 ? value : '/new/');

/** Reads stored or submitted items, dropping anything malformed. */
export function parseItems(value: unknown): HillItem[] {
	if (!Array.isArray(value)) return [];
	const seen = new Set<string>();
	const items: HillItem[] = [];
	for (const raw of value.slice(0, MAX_ITEMS)) {
		const id = key((raw as HillItem | null)?.key);
		if (!id || seen.has(id)) continue;
		seen.add(id);
		const one = raw as HillItem;
		items.push({ key: id, title: title(one.title), href: href(one.href), x: clampX(Number(one.x)), hidden: one.hidden === true });
	}
	return items;
}

/**
 * Brings the kept places up to date with the drafts that exist now. A new draft starts hidden,
 * at the foot of the hill, first in the list: nothing reaches visitors until Casey shows it. A draft that is gone (published or discarded) leaves,
 * unless the listing was incomplete, when what could not be checked is kept.
 */
export function mergeDrafts(items: HillItem[], drafts: HillDraft[], complete = true): HillItem[] {
	const found = new Map(parseItems(drafts.map((draft) => ({ ...draft, x: 0, hidden: true }))).map((draft) => [draft.key, draft]));
	const kept = items.flatMap((item) => {
		const now = found.get(item.key);
		found.delete(item.key);
		return now ? [{ ...item, title: now.title, href: now.href }] : complete ? [] : [item];
	});
	return [...found.values(), ...kept].slice(0, MAX_ITEMS);
}

export function applyHillAction(items: HillItem[], action: HillAction): HillItem[] {
	switch (action.action) {
		case 'move':
			return items.map((item) => (item.key === action.key ? { ...item, x: clampX(action.x) } : item));
		case 'hide':
		case 'show':
			return items.map((item) => (item.key === action.key ? { ...item, hidden: action.action === 'hide' } : item));
		case 'order': {
			const byKey = new Map(items.map((item) => [item.key, item]));
			const first = action.keys.flatMap((id) => {
				const item = byKey.get(id);
				byKey.delete(id);
				return item ? [item] : [];
			});
			// Anything the order left out keeps its place after what it named.
			return [...first, ...byKey.values()];
		}
	}
}

export function parseHillAction(body: unknown): HillAction | null {
	if (!body || typeof body !== 'object') return null;
	const raw = body as Record<string, unknown>;
	const id = key(raw.key);
	switch (raw.action) {
		case 'move':
			return id && typeof raw.x === 'number' && Number.isFinite(raw.x) ? { action: 'move', key: id, x: clampX(raw.x) } : null;
		case 'hide':
		case 'show':
			return id ? { action: raw.action, key: id } : null;
		case 'order': {
			if (!Array.isArray(raw.keys) || raw.keys.length > MAX_ITEMS) return null;
			const keys = raw.keys.map(key);
			return keys.every((one): one is string => !!one) ? { action: 'order', keys } : null;
		}
	}
	return null;
}

/** What anyone may see: the drafts not hidden, as places and titles, in the owner's order. */
export const publicDots = (items: HillItem[]): HillDot[] => items.filter((item) => !item.hidden).map((item) => ({ x: item.x, title: item.title }));

/** Moves one key a step up or down the list, for the menu and the keyboard. */
export function stepOrder(keys: string[], id: string, by: -1 | 1): string[] {
	const from = keys.indexOf(id);
	const to = from + by;
	if (from < 0 || to < 0 || to >= keys.length) return keys;
	const next = [...keys];
	[next[from], next[to]] = [next[to], next[from]];
	return next;
}

/**
 * How many earlier dots already sit where each dot is, so dots at one place stack upward
 * instead of covering each other. `near` is how close, in the hill's units, counts as one place.
 */
export function stackLevels(xs: number[], near = 4): number[] {
	const levels: number[] = [];
	xs.forEach((x, index) => {
		const taken = new Set(xs.slice(0, index).flatMap((other, at) => (Math.abs(other - x) < near ? [levels[at]] : [])));
		let level = 0;
		while (taken.has(level)) level++;
		levels.push(level);
	});
	return levels;
}

/** Stand-in drafts for trying the owner's controls where sign-in is off (`?owner=demo`). */
export const demoHillItems = (): HillItem[] => [
	{ key: 'c:demo-1', title: 'Notes on keeping a wiki in public', href: '/new/article/', x: 22, hidden: false },
	{ key: 'p:/2026/11/28/changelog/', title: '2026-11-28 Changelog', href: '/new/', x: 71, hidden: false },
	{ key: 'c:demo-2', title: 'What tables are for', href: '/new/note/', x: 46, hidden: false },
	{ key: 'c:demo-3', title: 'A reply about feeds', href: '/new/reply/', x: 90, hidden: false },
	{ key: 'c:demo-4', title: 'Untitled note', href: '/new/note/', x: 0, hidden: true }
];
