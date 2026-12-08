/**
 * Reads the page a thin link leads to, for the cache: its main text as Markdown (defuddle, as the
 * chat's `fetch_page` does), what it links to, and the picture it names for sharing. Only public
 * https addresses, through `safePublicFetch`, with a size limit and a timeout.
 */
import Defuddle from 'defuddle';
import { parseHTML } from 'linkedom';
import { readableMarkdown } from '../net/fetch-page';
import { safePublicFetch, type PublicFetcher } from '../net/public-fetch';
import { linksIn } from './plugins/http';
import { isTweetUrl, tweetPageText } from '../../post-words';
import type { PageText } from './sync';

/** Pages larger than this are left alone: parsing one whole can take more memory than the Worker has. */
const PAGE_BYTES = 800_000;

export async function readPageText(address: string, fetcher?: PublicFetcher): Promise<PageText | null> {
	if (!/^https:\/\//i.test(address)) return null;
	const headers = { accept: 'text/html,application/xhtml+xml', 'user-agent': 'Mozilla/5.0 (compatible; Sandtable/1.0; +https://sandtable.place/about/data)' };
	const response = await (fetcher ?? ((target, init) => safePublicFetch(target, init, fetch, PAGE_BYTES)))(address, { headers, redirect: 'follow', signal: AbortSignal.timeout(12_000) });
	if (!response.ok || !/html|xml/i.test(response.headers.get('content-type') ?? '')) { await response.body?.cancel(); return null; }
	const base = response.url || address;
	const html = await response.text();
	if (html.length > PAGE_BYTES) return null;
	const { document } = parseHTML(html);
	const meta = (name: string) => document.querySelector(`meta[property="${name}"], meta[name="${name}"]`)?.getAttribute('content')?.trim() || undefined;
	// A post on X: its page is a script that draws it, but it names the post's words and author for link previews.
	if (isTweetUrl(address) || isTweetUrl(base)) {
		const text = tweetPageText({ title: meta('og:title'), description: meta('og:description') });
		return text ? { text, links: linksIn(text) } : null;
	}
	const article = new Defuddle(document as unknown as Document, { url: base }).parse();
	const text = readableMarkdown(article.content, base);
	let image: string | undefined;
	try { const shared = meta('og:image') ?? meta('twitter:image'); image = shared ? new URL(shared, base).href : undefined; } catch { image = undefined; }
	return { text, links: linksIn(text), ...(image?.startsWith('https:') ? { image } : {}) };
}
