/**
 * What a pasted link's page says it is: its title, a line about it and whose site it is, read from
 * the page's head the way a link preview reads it (Open Graph, then Twitter's card, then the
 * page's own `<title>` and description). A link block shows these in place of its address.
 *
 * Only public https pages, through `safePublicFetch`, with a size limit and a timeout. Nothing is
 * kept here: the browser and Cloudflare's cache hold the answer for a day.
 */
import { safePublicFetch, type PublicFetcher } from './public-fetch';
import { sharedPicture } from '../sources/recover';

/** As much of a page as is read: what a preview names is in its head. */
const HEAD_BYTES = 800_000;
const PAGE_MS = 8_000;
/** Lengths past which a title or a description is cut, at a word. */
export const UNFURL_TITLE_MAX = 200;
export const UNFURL_DESCRIPTION_MAX = 300;

export interface PageCard {
	/** The address the page was found at, after any redirects. */
	url: string;
	title?: string;
	description?: string;
	/** Whose site it is: `og:site_name`, else none (the block shows the host). */
	site?: string;
	/** The picture it shares, as an https address. */
	image?: string;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'", '#x27': "'", mdash: '—', ndash: '–', hellip: '…', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“' };
const decode = (value: string) =>
	value.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+[0-9]*);/gi, (whole, name: string) => {
		const lower = name.toLowerCase();
		if (lower in ENTITIES) return ENTITIES[lower];
		const code = lower.startsWith('#x') ? parseInt(lower.slice(2), 16) : lower.startsWith('#') ? parseInt(lower.slice(1), 10) : NaN;
		return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : whole;
	});

/** Words as one line, cut at a word past `max`. */
const tidy = (value: string | undefined, max: number): string | undefined => {
	const line = decode(value ?? '').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
	if (!line) return undefined;
	if (line.length <= max) return line;
	const cut = line.slice(0, max);
	return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), max * 0.6)).replace(/[\s,.;:–—-]+$/, '')}…`;
};

/** The first `content` of a `<meta>` named any of `names` (by `property` or `name`), read from the markup as text. */
function metaContent(html: string, names: string[]): string | undefined {
	const tags = [...html.matchAll(/<meta\b[^>]*>/gi)].map(([tag]) => tag);
	for (const name of names) {
		const named = new RegExp(`\\b(?:property|name|itemprop)\\s*=\\s*["']?${name.replace(/[.:]/g, '\\$&')}["'\\s/>]`, 'i');
		for (const tag of tags) {
			if (!named.test(tag)) continue;
			const content = /\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(tag);
			const value = (content?.[1] ?? content?.[2] ?? content?.[3] ?? '').trim();
			if (value) return value;
		}
	}
	return undefined;
}

/** A page's card, from its markup. */
export function pageCard(html: string, base: string): PageCard {
	// Only the head is read: a page's body can name other pages' titles in its own meta tags.
	const head = html.slice(0, Math.max(html.search(/<body\b/i), 0) || html.length);
	const titleTag = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(head)?.[1];
	const title = tidy(metaContent(head, ['og:title', 'twitter:title']) ?? titleTag, UNFURL_TITLE_MAX);
	const description = tidy(metaContent(head, ['og:description', 'twitter:description', 'description']), UNFURL_DESCRIPTION_MAX);
	const site = tidy(metaContent(head, ['og:site_name', 'application-name']), 80);
	const image = sharedPicture(head, base);
	return { url: base, ...(title ? { title } : {}), ...(description && description !== title ? { description } : {}), ...(site && site !== title ? { site } : {}), ...(image ? { image } : {}) };
}

/** Reads the card of the page at a public https address. Null when the page doesn't answer with HTML. */
export async function unfurl(address: string, fetcher?: PublicFetcher): Promise<PageCard | null> {
	let page: URL;
	try { page = new URL(address); } catch { return null; }
	if (page.protocol === 'http:' && !page.port) page.protocol = 'https:';
	if (page.protocol !== 'https:') return null;
	const headers = { accept: 'text/html,application/xhtml+xml', 'user-agent': 'Mozilla/5.0 (compatible; Sandtable; +https://sandtable.place/about/data/)' };
	const response = await (fetcher ?? ((target, init) => safePublicFetch(target, init, fetch, HEAD_BYTES)))(page.href, { headers, redirect: 'follow', signal: AbortSignal.timeout(PAGE_MS) });
	if (!response.ok || !/html|xml/i.test(response.headers.get('content-type') ?? '')) { await response.body?.cancel(); return null; }
	return pageCard(await response.text(), response.url || page.href);
}
