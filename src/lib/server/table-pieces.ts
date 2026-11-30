import Defuddle from 'defuddle';
import { parseHTML } from 'linkedom';
import { piecesIn, socialLinks, type Passage } from '$lib/table-pieces';
import { renderSocialSnapshotBody, type SocialSnapshot } from '$lib/social-snapshots';
import type { Block } from '$lib/tables';
import { safePublicFetch } from './net/public-fetch';
import { readSocialPost } from './social/social-snapshots';
import { marked } from 'marked';
import { arenaBlock, savedAll, type SavesDeps } from './saves';
import { sourceBlock, type Sources } from './sources/access';
import { TEXT_LIMIT } from './sources/index';

const MAX_HTML = 3_000_000;
const TIMEOUT = 10_000;

/** Fetches another site's page, keeps its main text with defuddle, and takes it into paragraphs and pictures. */
/** Public HTTPS hosts only, each redirect checked, and no more than the page limit read. */
const publicPage = ((input: RequestInfo | URL, init?: RequestInit) => safePublicFetch(String(input instanceof Request ? input.url : input), init, fetch, MAX_HTML)) as typeof fetch;

/** A Bluesky post, or what reads as a Mastodon one: their pages are apps, read through their networks instead. */
const SOCIAL_POST = /^https:\/\/(bsky\.app\/profile\/[^/]+\/post\/[a-zA-Z0-9]+|[^/]+\/(@[^/]+|users\/[^/]+\/statuses|web\/statuses)\/\d+)\/?$/;

/** What a saved or freshly read social post leads to: its links, its link card and the posts it quotes. */
export function socialPostPieces(post: SocialSnapshot): Block[] {
	const { document } = parseHTML(`<!doctype html><html><body><div class="body">${renderSocialSnapshotBody(post)}</div></body></html>`);
	const body = document.querySelector('.body');
	return body ? socialLinks(body as unknown as Element, new URL(post.url).origin, false) : [];
}

/** The most of a channel's blocks listed as its pieces. */
const CHANNEL_BLOCKS = 300;

/**
 * An Are.na channel's blocks (and the channels in it), as the blocks they make on a table, in the
 * channel's order. With the site's token in `deps`, Casey's private ones too, marked private;
 * without it, what Are.na shows anyone.
 */
export async function arenaChannelPieces(address: string, deps: SavesDeps): Promise<Block[]> {
	const page = await savedAll(deps, 'arena', { in: address }, CHANNEL_BLOCKS);
	return page.items.map((item) => item.block).filter((block): block is Block => !!block);
}

/** With `passages`, each passage's links are listed into it (see `piecesFrom`). */
export async function remotePagePieces(address: string, fetcher: typeof fetch = publicPage, social: typeof readSocialPost = readSocialPost, passages?: Passage[]): Promise<Block[]> {
	const url = new URL(address);
	// Only HTTPS pages are read; an old link saved as plain HTTP is asked for where it most likely lives now.
	if (url.protocol === 'http:' && !url.port) url.protocol = 'https:';
	if (SOCIAL_POST.test(url.origin + url.pathname)) {
		const post = await social(url.origin + url.pathname.replace(/\/$/, ''));
		if (post) return socialPostPieces(post);
	}
	const response = await fetcher(url.href, {
		headers: { accept: 'text/html,application/xhtml+xml', 'user-agent': 'Mozilla/5.0 (compatible; Sandtable; +https://sandtable.place/about/data/)' },
		redirect: 'follow',
		signal: AbortSignal.timeout(TIMEOUT)
	});
	// A page that refuses to be read (a 403 for anything that isn't a browser, a 404, a server's error) wasn't read: said, not passed off as a page with nothing on it.
	if (!response.ok) throw new Error(`The page answered ${response.status}`);
	if (!/html/i.test(response.headers.get('content-type') ?? '')) return [];
	const html = (await response.text()).slice(0, MAX_HTML);
	return piecesFromHtml(html, response.url || url.href, passages);
}

/** The pieces of a page's HTML, as defuddle reads its article. */
export function piecesFromHtml(html: string, address: string, passages?: Passage[]): Block[] {
	const { document } = parseHTML(html);
	const article = new Defuddle(document as unknown as Document, { url: address }).parse();
	return piecesFromArticle(article.content, address, article.title, passages);
}

/** The pieces of an article's own HTML, already cut out of its page. */
function piecesFromArticle(content: string, address: string, named: string | undefined, passages?: Passage[]): Block[] {
	const { document: body } = parseHTML(`<!doctype html><html><body><article>${content}</article></body></html>`);
	const root = body.querySelector('article');
	if (!root) return [];
	const url = new URL(address);
	url.hash = '';
	const title = (named || url.hostname.replace(/^www\./, '')).replace(/\s+/g, ' ').trim();
	return piecesIn(root as unknown as Element, root as unknown as Element, { path: url.href, origin: url.origin, title, local: false, passages });
}

// ---------------------------------------------------------------- what the site already holds

/** The site's own copy of Casey's saves, as one reader sees it (`sourcesFor`, who is reading already decided). */
export type PieceSources = Pick<Sources, 'get' | 'search'>;

/** Kinds of saved thing whose text isn't the page at their address. */
const NOT_A_PAGE = new Set(['channel', 'image', 'text', 'book', 'highlight']);
/** Less kept text than this is a summary or a stub, not the page. */
const PAGE_TEXT = 600;

/**
 * A page's pieces from the copy of its text the site keeps of Casey's saves, with no request to the
 * page; null when no copy is kept, or it holds too little to be the page.
 */
export async function cachedPagePieces(address: string, sources: PieceSources, passages?: Passage[]): Promise<Block[] | null> {
	const kept = await sources.get(address, { limit: TEXT_LIMIT });
	if (!kept || NOT_A_PAGE.has(kept.kind) || !/^https?:/i.test(kept.url) || kept.text.length < PAGE_TEXT) return null;
	const found: Passage[] = [];
	const pieces = piecesFromArticle(await marked.parse(kept.text, { gfm: true, breaks: false }), address, kept.title, found);
	if (!pieces.length) return null;
	passages?.push(...found);
	return pieces;
}

/**
 * An Are.na channel's blocks from the site's copy, newest first; null when the channel isn't kept.
 * A reader who isn't Casey is given no private block: `sources` leaves them out.
 */
export async function cachedChannelPieces(address: string, sources: PieceSources): Promise<Block[] | null> {
	const [owner, slug] = new URL(address).pathname.split('/').filter(Boolean);
	const channel = await sources.get(`https://www.are.na/${owner}/${slug}`, { source: 'arena', limit: 1 });
	if (channel?.kind !== 'channel') return null;
	const blocks: Block[] = [];
	for (let offset = 0; offset < CHANNEL_BLOCKS; offset += 100) {
		const { hits } = await sources.search({ source: 'arena', place: channel.title, limit: 100, offset });
		blocks.push(...hits.filter((hit) => hit.kind !== 'channel').map(sourceBlock));
		if (hits.length < 100) break;
	}
	return blocks.length ? blocks : null;
}

/**
 * What an Are.na block leads to: the page a link or embed block saved (`page`, read like any other),
 * or the paragraphs of a text block (`pieces`). The site's copy answers first, then Are.na itself.
 * A picture or a file has neither.
 */
export async function arenaBlockLead(address: string, { sources, deps }: { sources?: PieceSources | null; deps: SavesDeps }): Promise<{ page?: string; pieces?: Block[]; passages?: Passage[] }> {
	const words = (text: string, title: string) => {
		const passages: Passage[] = [];
		const pieces = piecesFromArticle(marked.parse(text, { gfm: true, breaks: false, async: false }), address, title, passages);
		return { pieces, passages };
	};
	const kept = sources ? await Promise.resolve(sources.get(address, { source: 'arena', limit: TEXT_LIMIT })).catch(() => null) : null;
	if (kept) {
		if (/^https?:/i.test(kept.url) && !/^https?:\/\/(www\.)?are\.na\//i.test(kept.url)) return { page: kept.url };
		if (kept.kind === 'text' && kept.text) return words(kept.text, kept.title);
		return {};
	}
	const block = await arenaBlock(deps, address);
	if (block.source) return { page: block.source };
	return block.content ? words(block.content, block.title) : {};
}

// ---------------------------------------------------------------- pages read before

/** Where read pages are kept: a bucket, as R2 answers. */
export interface PieceBucket {
	get(key: string): Promise<{ json<T>(): Promise<T> } | null>;
	put(key: string, value: string, options?: { httpMetadata?: { contentType: string } }): Promise<unknown>;
}

export interface PageRead { pieces: Block[]; passages: Passage[] }
interface KeptRead extends PageRead { url: string; at: string }

/** How long a read page is used before it is read again. */
const KEEP_MS = 30 * 24 * 60 * 60 * 1000;

async function readKey(address: string): Promise<string> {
	const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(address));
	return `commons/pieces/${[...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('')}.json`;
}

/**
 * A page's pieces, asking the page itself only when nothing is kept: first the site's copy of Casey's
 * saves, then what an earlier read left in the bucket, then `read` (the page), whose answer is kept
 * for next time. A kept read past its time is read again, and still used if the page can't be reached.
 */
export async function keptPagePieces(address: string, { sources, bucket, read, now = Date.now() }: { sources?: PieceSources | null; bucket?: PieceBucket | null; read: (passages: Passage[]) => Promise<Block[]>; now?: number }): Promise<PageRead & { from: 'saves' | 'kept' | 'page' }> {
	const passages: Passage[] = [];
	const saved = sources ? await cachedPagePieces(address, sources, passages).catch(() => null) : null;
	if (saved) return { pieces: saved, passages, from: 'saves' };
	const key = bucket ? await readKey(address) : '';
	const kept = bucket ? await bucket.get(key).then((object) => object?.json<KeptRead>() ?? null).catch(() => null) : null;
	const usable = kept?.url === address && Array.isArray(kept.pieces) ? kept : null;
	if (usable && now - Date.parse(usable.at) < KEEP_MS) return { pieces: usable.pieces, passages: usable.passages ?? [], from: 'kept' };
	let pieces: Block[];
	try {
		pieces = await read(passages);
	} catch (error) {
		if (usable) return { pieces: usable.pieces, passages: usable.passages ?? [], from: 'kept' };
		throw error;
	}
	if (!pieces.length && usable) return { pieces: usable.pieces, passages: usable.passages ?? [], from: 'kept' };
	if (pieces.length && bucket) await bucket.put(key, JSON.stringify({ url: address, at: new Date(now).toISOString(), pieces, passages } satisfies KeptRead), { httpMetadata: { contentType: 'application/json' } }).catch(() => undefined);
	return { pieces, passages, from: 'page' };
}
