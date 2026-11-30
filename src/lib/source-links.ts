/**
 * The sources a person can link, what each one reads, and what they choose to include. Shared by
 * the account page (which says all of this before anything is linked) and the person's
 * `SourceStore`, which keeps their links and syncs only what they chose.
 *
 * Every source but Readwise reads only what is public on the service. Readwise and Reader have no
 * public side, so linking them is an opt-in exception: the person pastes their own access token.
 */

export type SourceId = 'arena' | 'bluesky' | 'mastodon' | 'raindrop' | 'websites' | 'readwise';

/** What a person chose to include from one source. Empty lists mean everything. */
export interface SourceScope {
	/** Only these channels, collections, shelves or locations (by the id the survey gave). */
	places?: string[];
	/** Only items with at least one of these tags. */
	tags?: string[];
	/** Only items saved on or after, or before, these ISO dates. */
	from?: string;
	to?: string;
	/** Read pictures for their words and likeness, not only their captions. On unless turned off. */
	pictures?: boolean;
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
	scope: SourceScope;
	/** ISO time it was linked. */
	linked: string;
}

/** What a link looks like to the browser: the token is never sent back. */
export type SourceLinkView = Omit<SourceLink, 'token'> & { hasToken?: boolean };

export interface SourceInfo {
	id: SourceId;
	name: string;
	icon: string;
	/** Whether what it reads is private to the person on the service. */
	private: boolean;
	/** What to ask for to link it. */
	ask: { label: string; placeholder: string; kind: 'account' | 'urls' | 'token' };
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
		ask: { label: 'Are.na username', placeholder: 'your-name', kind: 'account' },
		reads: 'Your open and closed channels and the blocks in them, as anyone visiting your Are.na profile sees them.',
		keeps: 'Each block’s title, text, link and picture, and which channels it is in.',
		never: 'Private channels, your followers, or anything that needs you to sign in. We never ask for your Are.na password or a token.'
	},
	{
		id: 'bluesky', name: 'Bluesky', icon: '🦋', private: false, tags: false,
		ask: { label: 'Bluesky handle', placeholder: 'you.bsky.social', kind: 'account' },
		reads: 'Your public posts and replies, from Bluesky’s public API.',
		keeps: 'Each post’s text, links and pictures, and when you posted it.',
		never: 'Likes, follows, lists, direct messages, or anything that needs you to sign in.'
	},
	{
		id: 'mastodon', name: 'Mastodon', icon: '🐘', private: false, tags: true,
		ask: { label: 'Mastodon address', placeholder: 'you@mastodon.social', kind: 'account' },
		reads: 'Your posts marked Public, from your server’s public API.',
		keeps: 'Each post’s text, hashtags, links and pictures, and when you posted it.',
		never: 'Unlisted, followers-only or direct posts, favourites, bookmarks, or anything that needs you to sign in.'
	},
	{
		id: 'raindrop', name: 'Raindrop', icon: '💧', private: false, tags: true, placesLabel: 'Collections',
		ask: { label: 'Public collection links', placeholder: 'https://raindrop.io/you/reading-123', kind: 'urls' },
		reads: 'Only the collections you have made public and paste here, from their public feed.',
		keeps: 'Each bookmark’s title, link, excerpt, tags and picture; for thin bookmarks, the text of the page it links to.',
		never: 'Private collections, highlights, or your account. We never ask for a Raindrop token.'
	},
	{
		id: 'websites', name: 'Websites', icon: '🌐', private: false, tags: false, placesLabel: 'Sites',
		ask: { label: 'Website addresses', placeholder: 'https://your-site.com', kind: 'urls' },
		reads: 'The public pages of the sites you list: their feed or sitemap, and the pages those name on the same site, up to 500 pages a site.',
		keeps: 'Each page’s title, text and main picture.',
		never: 'Pages behind a sign-in, pages a site’s robots.txt asks crawlers to leave alone, or other sites.'
	},
	{
		id: 'readwise', name: 'Readwise and Reader', icon: '📚', private: true, tags: true, placesLabel: 'Kinds and locations',
		ask: { label: 'Readwise access token', placeholder: 'From readwise.io/access_token', kind: 'token' },
		reads: 'With the token you paste: your Reader documents and your Readwise highlights, limited to what you choose below. This is the one source that reads private data, because Readwise has no public side.',
		keeps: 'Each document’s title, author, link, text, tags and highlights, and your notes on them.',
		never: 'Anything outside what you choose. The token is stored only so your copy can stay up to date; it is never shown again, and removing Readwise deletes it.'
	}
];

export const sourceInfo = (id: string): SourceInfo | undefined => SOURCES.find((source) => source.id === id);
export const isSourceId = (value: unknown): value is SourceId => typeof value === 'string' && SOURCES.some((source) => source.id === value);

const ISO_DATE = /^\d{4}-\d{2}-\d{2}/;

/** A scope as sent from a browser, made safe to keep. */
export function cleanScope(value: unknown): SourceScope {
	const raw = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
	const list = (items: unknown, max: number) => (Array.isArray(items) ? [...new Set(items.filter((item): item is string => typeof item === 'string' && item.length > 0 && item.length <= 200))].slice(0, max) : undefined);
	const date = (item: unknown) => (typeof item === 'string' && ISO_DATE.test(item) && Number.isFinite(Date.parse(item)) ? new Date(item).toISOString() : undefined);
	const scope: SourceScope = {};
	const places = list(raw.places, 500);
	const tags = list(raw.tags, 200);
	if (places?.length) scope.places = places;
	if (tags?.length) scope.tags = tags;
	const from = date(raw.from);
	const to = date(raw.to);
	if (from) scope.from = from;
	if (to) scope.to = to;
	if (raw.pictures === false) scope.pictures = false;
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
