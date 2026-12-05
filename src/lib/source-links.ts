/**
 * The sources a person can link, what each one reads, and what they choose to include. Shared by
 * the account page (which says all of this before anything is linked) and the person's
 * `SourceStore`, which keeps their links and syncs only what they chose.
 *
 * Every source but Readwise reads only what is public on the service. Readwise and Reader have no
 * public side, so linking them is an opt-in exception: the person pastes their own access token.
 *
 * Are.na, Bluesky, Mastodon and Raindrop are linked by signing in to them (`server/sources/connect.ts`),
 * so a person can only bring in their own accounts, never someone else's.
 */

import type { BookmarkFile } from './bookmarks';

export type SourceId = 'arena' | 'bluesky' | 'mastodon' | 'raindrop' | 'websites' | 'readwise' | 'bookmarks';

/** What a person chose to include from one source. Empty lists mean everything. */
export interface SourceScope {
	/** Only these channels, collections, shelves or locations (by the id the survey gave). */
	places?: string[];
	/** Only items with at least one of these tags. */
	tags?: string[];
	/** Only items saved on or after, or before, these ISO dates. */
	from?: string;
	to?: string;
	/**
	 * How far back it was chosen to go, which set `from` when it was chosen: the past week, month or
	 * year, or all time. Absent where dates were picked by hand, or on links from before it was asked.
	 */
	span?: SourceSpan;
	/** Read pictures for their words and likeness, not only their captions. On unless turned off. */
	pictures?: boolean;
	/** Raindrop only: also read Unsorted and private collections, which the person turns on. Off unless turned on. */
	private?: boolean;
}

/** What signing in to a source left to read with. Kept in the person's own copy, never sent to a browser. */
export interface SourceAuth {
	/** Are.na, Raindrop and Mastodon: the access token. Bluesky keeps none. */
	token?: string;
	/** Raindrop: the token that renews it, and when it runs out (ms). */
	refresh?: string;
	expires?: number;
	/** Mastodon: the server signed in to. */
	server?: string;
	/** Their id there: a Bluesky DID, a Mastodon or Raindrop account id. */
	id?: string;
}

/** One linked source: who they are there, and what they chose. */
export interface SourceLink {
	source: SourceId;
	/** An Are.na username, a Bluesky handle, a Mastodon `user@server`, Raindrop collection addresses, website addresses. */
	account?: string;
	/** Websites and Raindrop: the addresses to read. */
	urls?: string[];
	/** Readwise only: the person's own access token. Never shown again once saved. */
	token?: string;
	/** Bookmarks only: how many bookmarks the file brought, kept with the file itself apart from the link (`$lib/bookmarks`). */
	items?: number;
	/** Sources linked by signing in: what it left to read with. */
	auth?: SourceAuth;
	scope: SourceScope;
	/** ISO time it was linked. */
	linked: string;
	/** Readwise only: the webhook address it pushes what is new to (`server/sources/hooks.ts`). */
	hook?: SourceHook;
	/** How much the chosen scope holds, counted when it was chosen. */
	count?: SourceCount;
	/**
	 * A choice reaching back further than a week, waiting for the person to say yes to it after seeing
	 * how much it holds. Until they do, `scope` stays what it was (or the past week, for a new link).
	 */
	pending?: { scope: SourceScope; count?: SourceCount };
}

/** How many items a scope holds, and how many have pictures. `approximate` when it is an upper bound. */
export interface SourceCount { items: number; pictures: number; approximate?: boolean }

/** A webhook a service pushes to: the secret part of its address, and what last arrived. */
export interface SourceHook {
	/** The address's secret part: `/api/sources/readwise/hook/<token>`. */
	token: string;
	/** ISO time the address was made. */
	made: string;
	/** The secret the service shows once the webhook is made; when it is kept, every delivery must carry it. */
	secret?: string;
	/** The last delivery: when, and the service's name for the event (none for a test). */
	last?: { at: string; event?: string };
	/** How many deliveries have arrived. */
	count?: number;
}

/** A webhook as its owner's page sees it: the address, never the service's secret. */
export type SourceHookView = Omit<SourceHook, 'secret'> & { hasSecret?: boolean };

/** What a link looks like to the browser: no token is ever sent back. */
export type SourceLinkView = Omit<SourceLink, 'token' | 'auth' | 'hook'> & { hasToken?: boolean; connected?: boolean; hook?: SourceHookView };

/** What linking a source is given: from the person's page, or (`auth`) from a finished sign-in. */
export interface LinkGiven { source: SourceId; account?: string; urls?: string[]; token?: string; auth?: SourceAuth; scope?: unknown; confirm?: boolean; bookmarks?: BookmarkFile }

/** Why Browser bookmarks can't be linked yet. */
export const NO_FILE = 'Choose your bookmarks file first.';

/** Why a source that is linked by signing in can't be linked or changed yet. */
export const NOT_CONNECTED = 'Sign in to it first, with Connect.';

/** A link as its owner's page may see it. */
export function linkView({ token, auth, hook, ...link }: SourceLink): SourceLinkView {
	const { secret, ...shown } = hook ?? ({} as Partial<SourceHook>);
	return { ...link, ...(token ? { hasToken: true } : {}), ...(auth ? { connected: true } : {}), ...(hook ? { hook: { ...(shown as Omit<SourceHook, 'secret'>), ...(secret ? { hasSecret: true } : {}) } } : {}) };
}

export interface SourceInfo {
	id: SourceId;
	name: string;
	icon: string;
	/** Whether what it reads is private to the person on the service. */
	private: boolean;
	/** What to ask for to link it. */
	/**
	 * What to ask for to link it. `connect` is signing in to the service; its label and placeholder,
	 * when there are any, are for what has to be known first (a Bluesky handle, a Mastodon server).
	 */
	ask: { label: string; placeholder: string; kind: 'account' | 'urls' | 'token' | 'connect' | 'file'; input?: boolean };
	/** Plain statements of what is read, kept and not touched. */
	reads: string;
	keeps: string;
	never: string;
	/** What the filter's places are called here, if it has them. */
	placesLabel?: string;
	/** Whether items here carry tags to filter by. */
	tags: boolean;
}

export const SOURCES: readonly SourceInfo[] = [
	{
		id: 'arena', name: 'Are.na', icon: '◼︎', private: false, tags: false, placesLabel: 'Channels',
		ask: { label: 'Connect Are.na', placeholder: '', kind: 'connect' },
		reads: 'You sign in to Are.na to show the account is yours. Then your open and closed channels and the blocks in them, as anyone visiting your Are.na profile sees them.',
		keeps: 'Each block’s title, text, link and picture, and which channels it is in. The sign-in is kept so your copy can stay up to date.',
		never: 'Private channels, even though signing in could reach them, or your followers. Sandtable never sees your Are.na password. It asks to be allowed to add blocks, and adds one only when you send something to a channel from a table; nothing on Are.na is ever changed or removed.'
	},
	{
		id: 'bluesky', name: 'Bluesky', icon: '🦋', private: false, tags: false,
		ask: { label: 'Bluesky handle', placeholder: 'you.bsky.social', kind: 'connect', input: true },
		reads: 'You sign in to Bluesky only to show the account is yours. Then your public posts and replies, from Bluesky’s public API.',
		keeps: 'Each post’s text, links and pictures, and when you posted it. Nothing from the sign-in is kept: it is handed back as soon as it has said who you are.',
		never: 'Likes, follows, lists, direct messages, or anything that isn’t public. Sandtable never sees your Bluesky password, and can’t post or change anything.'
	},
	{
		id: 'mastodon', name: 'Mastodon', icon: '🐘', private: false, tags: true,
		ask: { label: 'Mastodon server', placeholder: 'mastodon.social', kind: 'connect', input: true },
		reads: 'You sign in to your server to show the account is yours, allowing Sandtable only to read your profile and posts. Then your posts marked Public.',
		keeps: 'Each post’s text, hashtags, links and pictures, and when you posted it. The sign-in is kept so your copy can stay up to date.',
		never: 'Unlisted, followers-only or direct posts, favourites or bookmarks. Sandtable never sees your password, and can’t post or change anything.'
	},
	{
		id: 'raindrop', name: 'Raindrop', icon: '💧', private: false, tags: true, placesLabel: 'Collections',
		ask: { label: 'Connect Raindrop', placeholder: '', kind: 'connect' },
		reads: 'You sign in to Raindrop to show the account is yours. Then the collections you have made public, and the bookmarks in them. If you switch it on, Unsorted and your private collections too.',
		keeps: 'Each bookmark’s title, link, excerpt, tags and picture; for thin bookmarks, the text of the page it links to. The sign-in is kept so your copy can stay up to date.',
		never: 'Unsorted or private collections unless you switch them on (and then only you see them), or your highlights. Sandtable never sees your Raindrop password. A bookmark is saved to Raindrop only when you send something to a collection from a table; nothing there is ever changed or removed.'
	},
	{
		id: 'websites', name: 'Websites', icon: '🌐', private: false, tags: false, placesLabel: 'Sites',
		ask: { label: 'Website addresses', placeholder: 'https://your-site.com', kind: 'urls' },
		reads: 'The public pages of the sites you list: their feed or sitemap, and the pages those name on the same site, up to 500 pages a site.',
		keeps: 'Each page’s title, text and main picture.',
		never: 'Pages behind a sign-in, pages a site’s robots.txt asks crawlers to leave alone, or other sites.'
	},
	{
		id: 'bookmarks', name: 'Browser bookmarks', icon: '🔖', private: true, tags: false, placesLabel: 'Folders',
		ask: { label: 'Bookmarks file', placeholder: 'bookmarks.html', kind: 'file' },
		reads: 'The bookmarks file you choose: in Chrome, open the Bookmark manager (⌥⌘B), press ⋮ and choose Export bookmarks. Firefox and Safari export the same kind of file. It is read in your browser; only each bookmark’s link, name, folder and date are sent.',
		keeps: 'Each bookmark’s link, name, folder and the date you saved it, up to 5,000 bookmarks; for thin bookmarks, the text of the page it links to. Choosing a newer file replaces the old one.',
		never: 'Your browsing history, passwords, or anything else in your browser. Nothing is read from Chrome itself, so new bookmarks come in only when you choose a newer file.'
	},
	{
		id: 'readwise', name: 'Readwise and Reader', icon: '📚', private: true, tags: true, placesLabel: 'Kinds and locations',
		ask: { label: 'Readwise access token', placeholder: 'From readwise.io/access_token', kind: 'token' },
		reads: 'With the token you paste: your Reader documents and your Readwise highlights, limited to what you choose below. This is the one source that reads private data, because Readwise has no public side.',
		keeps: 'Each document’s title, author, link, text, tags and highlights, and your notes on them.',
		never: 'Anything outside what you choose. The token is stored only so your copy can stay up to date, and to save to Reader or Readwise what you send there from a table; it is never shown again, and removing Readwise deletes it.'
	}
];

export const sourceInfo = (id: string): SourceInfo | undefined => SOURCES.find((source) => source.id === id);
export const isSourceId = (value: unknown): value is SourceId => typeof value === 'string' && SOURCES.some((source) => source.id === value);

const ISO_DATE = /^\d{4}-\d{2}-\d{2}/;

/** How far back a newly linked source is copied, chosen before it is linked. */
export type SourceSpan = 'week' | 'month' | 'year' | 'all';
export const SPANS: readonly { id: SourceSpan; label: string; short: string; days?: number }[] = [
	{ id: 'week', label: 'Past week', short: 'Week', days: 7 },
	{ id: 'month', label: 'Past month', short: 'Month', days: 30 },
	{ id: 'year', label: 'Past year', short: 'Year', days: 365 },
	{ id: 'all', label: 'All time', short: 'All time' }
];
/** What a source is copied back to unless the person chooses otherwise. */
export const DEFAULT_SPAN: SourceSpan = 'week';
export const isSpan = (value: unknown): value is SourceSpan => SPANS.some((span) => span.id === value);

/** The start of a span, as a date (`YYYY-MM-DD`) in the time where it is asked; none for all time. */
export function spanFrom(span: SourceSpan, now = new Date()): string | undefined {
	const days = SPANS.find((one) => one.id === span)?.days;
	if (!days) return undefined;
	const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - days);
	return `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, '0')}-${String(start.getDate()).padStart(2, '0')}`;
}

/** Whether a scope reaches back further than the past week: copying it waits for the person to confirm. */
export function beyondWeek(scope: SourceScope, now = new Date()): boolean {
	if (!scope.from) return true;
	// A day and a half of slack: the week is counted in the time of whoever chose it.
	return Date.parse(scope.from) < Date.parse(spanFrom('week', now)!) - 36 * 3_600_000;
}

/** A scope cut back to the past week, keeping the rest of what was chosen. */
export function withinWeek(scope: SourceScope, now = new Date()): SourceScope {
	const { to: _to, ...rest } = scope;
	return cleanScope({ ...rest, span: 'week', from: undefined }, { now });
}

/**
 * What a link copies once a new choice is made, and what waits for the person's yes: reaching back
 * further than a week waits, unless it was already confirmed (`confirm`) or reaches no further than
 * before. A new link that waits copies the past week meanwhile; a changed one keeps what it had.
 */
export function settleScope(had: SourceScope | undefined, requested: SourceScope, { confirm = false, now = new Date() }: { confirm?: boolean; now?: Date } = {}): { scope: SourceScope; pending?: SourceScope } {
	const waits = !confirm && beyondWeek(requested, now) && (!had || widens(had, requested));
	return waits ? { scope: had ?? withinWeek(requested, now), pending: requested } : { scope: requested };
}

/** A scope's reach in a few words: "the past year", "everything", "Jan 1, 2025 to Mar 1, 2025". */
export function reachOf(scope: SourceScope): string {
	const day = (iso: string) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
	if (scope.span && scope.span !== 'all') return `the ${SPANS.find((one) => one.id === scope.span)!.label.toLowerCase()}`;
	if (!scope.from && !scope.to) return 'everything';
	return scope.from && scope.to ? `${day(scope.from)} to ${day(scope.to)}` : scope.from ? `everything since ${day(scope.from)}` : `everything until ${day(scope.to!)}`;
}

/** Whether a new choice reaches further than the old one did, so what it adds has to be fetched afresh. */
export function widens(before: SourceScope, after: SourceScope): boolean {
	const earlier = !!before.from && (!after.from || Date.parse(after.from) < Date.parse(before.from));
	const later = !!before.to && (!after.to || Date.parse(after.to) > Date.parse(before.to));
	const more = (was?: string[], now?: string[]) => !!was?.length && (!now?.length || now.some((one) => !was.includes(one)));
	return earlier || later || more(before.tags, after.tags) || more(before.places, after.places);
}

/**
 * A scope as sent from a browser, made safe to keep. A span (`week`, `month`, `year`) with no `from`
 * starts at that far back from `now`; `all` takes away any start. A source being linked for the first
 * time (`fresh`) with neither a span nor a start goes back the default span.
 */
export function cleanScope(value: unknown, { now = new Date(), fresh = false }: { now?: Date; fresh?: boolean } = {}): SourceScope {
	const raw = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
	const list = (items: unknown, max: number) => (Array.isArray(items) ? [...new Set(items.filter((item): item is string => typeof item === 'string' && item.length > 0 && item.length <= 200))].slice(0, max) : undefined);
	const date = (item: unknown) => (typeof item === 'string' && ISO_DATE.test(item) && Number.isFinite(Date.parse(item)) ? new Date(item).toISOString() : undefined);
	const scope: SourceScope = {};
	const places = list(raw.places, 500);
	const tags = list(raw.tags, 200);
	if (places?.length) scope.places = places;
	if (tags?.length) scope.tags = tags;
	const span = isSpan(raw.span) ? raw.span : fresh && !raw.from ? DEFAULT_SPAN : undefined;
	const from = span === 'all' ? undefined : date(raw.from) ?? (span ? date(spanFrom(span, now)) : undefined);
	const to = date(raw.to);
	if (from) scope.from = from;
	if (to) scope.to = to;
	if (span) scope.span = span;
	if (raw.pictures === false) scope.pictures = false;
	if (raw.private === true) scope.private = true;
	return scope;
}

/** Whether an item falls inside what the person chose. Places are checked only where the item says where it is kept. */
export function inScope(scope: SourceScope, item: { created?: string; tags?: string[]; places?: string[]; placeIds?: string[] }): boolean {
	const when = item.created ? Date.parse(item.created) : NaN;
	if (scope.from && Number.isFinite(when) && when < Date.parse(scope.from)) return false;
	if (scope.to && Number.isFinite(when) && when > Date.parse(scope.to)) return false;
	if (scope.tags?.length) {
		const tags = new Set((item.tags ?? []).map((tag) => tag.toLowerCase()));
		if (!scope.tags.some((tag) => tags.has(tag.toLowerCase()))) return false;
	}
	if (scope.places?.length && (item.placeIds?.length || item.places?.length)) {
		const ids = new Set([...(item.placeIds ?? []), ...(item.places ?? [])]);
		if (!scope.places.some((place) => ids.has(place))) return false;
	}
	return true;
}

export const MAX_URLS = 20;

/** Addresses pasted into a box, one per line or separated by spaces or commas. */
/**
 * A Readwise token as pasted: whatever came along with it when copied (a `Token ` from an example header,
 * quotes, spaces, a line break) is dropped. Its exact shape is Readwise's to change, so anything without
 * spaces of a plausible length passes here; whether Readwise takes it is asked of Readwise (`readwiseTakes`).
 */
export function cleanToken(value: unknown): string | null {
	if (typeof value !== 'string') return null;
	const token = value.trim().replace(/^(?:authorization:\s*)?(?:token|bearer)\s+/i, '').replace(/^["'`]+|["'`]+$/g, '').replace(/\s+/g, '');
	return /^[\x21-\x7e]{10,200}$/.test(token) ? token : null;
}

export function cleanUrls(value: unknown): string[] {
	const text = Array.isArray(value) ? value.join('\n') : typeof value === 'string' ? value : '';
	const found = text.split(/[\s,]+/).map((part) => part.trim()).filter(Boolean).map((part) => (/^https?:\/\//i.test(part) ? part : `https://${part}`));
	const urls: string[] = [];
	for (const part of found) {
		try {
			const url = new URL(part);
			if (url.protocol === 'https:' || url.protocol === 'http:') urls.push(url.href);
		} catch { /* not an address */ }
	}
	return [...new Set(urls)].slice(0, MAX_URLS);
}

/** An account name as typed, tidied: no leading @, no profile address around it. */
export function cleanAccount(source: SourceId, value: unknown): string | null {
	if (typeof value !== 'string') return null;
	let account = value.trim();
	if (source === 'arena') account = account.replace(/^https?:\/\/(www\.)?are\.na\//i, '').split(/[/?#]/)[0];
	if (source === 'bluesky') account = account.replace(/^https?:\/\/bsky\.app\/profile\//i, '').split(/[/?#]/)[0].replace(/^@/, '');
	if (source === 'mastodon') {
		const profile = account.match(/^https?:\/\/([^/]+)\/@([^/?#]+)/i);
		account = profile ? `${profile[2]}@${profile[1]}` : account.replace(/^@/, '');
	}
	account = account.toLowerCase();
	const valid = source === 'arena' ? /^[a-z0-9-_]{1,80}$/ : source === 'bluesky' ? /^[a-z0-9.-]{3,253}$/ : source === 'mastodon' ? /^[a-z0-9_.]{1,60}@[a-z0-9.-]+\.[a-z]{2,}$/ : null;
	return valid && valid.test(account) ? account : null;
}
