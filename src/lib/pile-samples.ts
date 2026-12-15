/**
 * The saves the landing page’s hourglass processes, one after another: a few of the sandbox's
 * samples (`$lib/pile-sandbox-docs`), with what processing adds to each written out beside them.
 */
import { SANDBOX_DOCS } from './pile-sandbox-docs';

export interface PileSample {
	id: string;
	source: string;
	sourceName: string;
	/** Where it is kept at the source: a channel, a collection, a shelf. */
	place: string;
	kind: string;
	title: string;
	url: string;
	site: string;
	/** What reading it gives. */
	words: number;
	summary: string;
	tags: string[];
	highlight: string | null;
}

export const SAMPLE_SOURCES = [
	{ id: 'raindrop', name: 'Raindrop', total: 1204 },
	{ id: 'bluesky', name: 'Bluesky', total: 943 },
	{ id: 'arena', name: 'Are.na', total: 2310 },
	{ id: 'readwise', name: 'Readwise', total: 612 },
	{ id: 'bookmarks', name: 'Bookmarks', total: 3870 },
	{ id: 'mastodon', name: 'Mastodon', total: 388 },
	{ id: 'websites', name: 'Your website', total: 212 },
	{ id: 'uploads', name: 'Uploads', total: 64 }
];

/** In the order they go through the neck. */
const PICKS: { id: string; words: number; tags?: string[] }[] = [
	{ id: 's-ar-1', words: 1180, tags: ['attention', 'interaction design', 'periphery'] },
	{ id: 's-ma-1', words: 640, tags: ['fediverse', 'activitypub', 'social web'] },
	{ id: 's-rw-1', words: 6310, tags: ['digital gardens', 'hypertext', 'web history'] },
	{ id: 's-bs-4', words: 9420, tags: ['local-first', 'sync', 'data ownership'] },
	{ id: 's-up-1', words: 58, tags: ['planning', 'whiteboard', 'handwriting'] },
	{ id: 's-rd-1', words: 8050, tags: ['hypertext', 'history', 'memex'] }
];

export const PILE_SAMPLES: PileSample[] = PICKS.flatMap((pick) => {
	const doc = SANDBOX_DOCS.find((one) => one.id === pick.id);
	if (!doc) return [];
	const highlights = (doc as { highlights?: { text: string }[] }).highlights;
	return [{
		id: doc.id,
		source: doc.source,
		sourceName: SAMPLE_SOURCES.find((one) => one.id === doc.source)?.name ?? doc.source,
		place: doc.places[0] ?? '',
		kind: doc.kind,
		title: doc.title,
		url: doc.url,
		site: doc.site ?? new URL(doc.url).host,
		words: pick.words,
		summary: doc.text ?? '',
		tags: pick.tags ?? doc.tags,
		highlight: highlights?.[0]?.text ?? null
	}];
});
