/**
 * Reads the page a thin link leads to, for the cache: its main text as Markdown (defuddle, as the
 * chat's `fetch_page` does), what it links to, and the picture it names for sharing. Only public
 * https addresses, through `safePublicFetch`, with a size limit and a timeout.
 *
 * Pages are fetched several at a time but taken apart one at a time (`oneAtATime`): waiting on the
 * network is what takes long, and parsing is what takes the Worker's memory. A page our own fetch
 * can't read (refused, an error, or an app that shows nothing without JavaScript) is asked of
 * Cloudflare's browser instead, when this deployment has one (`renderedPage`).
 */
import Defuddle from 'defuddle';
import { parseHTML } from 'linkedom';
import { readableMarkdown } from '../net/fetch-page';
import { publicUrl, safePublicFetch, type PublicFetcher } from '../net/public-fetch';
import { linksIn } from './plugins/http';
import type { PageText } from './sync';

/** Pages larger than this are left alone: parsing one whole can take more memory than the Worker has. */
const PAGE_BYTES = 800_000;
/** Fewer words than this from our own fetch reads as a page that needs a browser to show itself. */
export const THIN_PAGE = 200;

/** Fetches a page's rendered HTML; null when it can't. */
export type PageRenderer = (address: string) => Promise<{ html: string; url: string } | null>;

let parsing: Promise<unknown> = Promise.resolve();
/** Runs `work` once every parse started before it has finished: one page in memory as a document at a time. */
function oneAtATime<T>(work: () => T): Promise<T> {
	const turn = parsing.then(work, work);
	parsing = turn.catch(() => undefined);
	return turn;
}

/** A page's text, links and sharing picture from its HTML. */
export function pageFromHtml(html: string, base: string): PageText {
	const { document } = parseHTML(html);
	const meta = (name: string) => document.querySelector(`meta[property="${name}"], meta[name="${name}"]`)?.getAttribute('content')?.trim() || undefined;
	const article = new Defuddle(document as unknown as Document, { url: base }).parse();
	const text = readableMarkdown(article.content, base);
	let image: string | undefined;
	try { const shared = meta('og:image') ?? meta('twitter:image'); image = shared ? new URL(shared, base).href : undefined; } catch { image = undefined; }
	return { text, links: linksIn(text), ...(image?.startsWith('https:') ? { image } : {}) };
}

const parsed = (html: string, base: string) => oneAtATime(() => { try { return pageFromHtml(html, base); } catch { return null; } });

export async function readPageText(address: string, fetcher?: PublicFetcher, render?: PageRenderer): Promise<PageText | null> {
	if (!/^https:\/\//i.test(address)) return null;
	const headers = { accept: 'text/html,application/xhtml+xml', 'user-agent': 'Mozilla/5.0 (compatible; Sandtable/1.0; +https://sandtable.place/about/data)' };
	const own = await (async (): Promise<PageText | null> => {
		const response = await (fetcher ?? ((target, init) => safePublicFetch(target, init, fetch, PAGE_BYTES)))(address, { headers, redirect: 'follow', signal: AbortSignal.timeout(12_000) });
		if (!response.ok || !/html|xml/i.test(response.headers.get('content-type') ?? '')) { await response.body?.cancel(); return null; }
		const base = response.url || address;
		const html = await response.text();
		if (html.length > PAGE_BYTES) return null;
		return parsed(html, base);
	})().catch(() => null);
	if (own && own.text.trim().length >= THIN_PAGE) return own;
	if (!render) return own;
	const rendered = await render(address).catch(() => null);
	if (!rendered || rendered.html.length > PAGE_BYTES) return own;
	const page = await parsed(rendered.html, rendered.url);
	// The browser's reading stands only when it found a page's worth, and more than ours did (a challenge page is neither); our sharing picture is kept if it found none.
	if (!page || page.text.trim().length < THIN_PAGE || page.text.trim().length <= (own?.text.trim().length ?? 0)) return own;
	return { ...page, ...(page.image || !own?.image ? {} : { image: own.image }) };
}

/** How long Cloudflare's browser is given for a page before taking it as it stands, in milliseconds. */
const RENDER_WAIT = 5_000;

/**
 * Cloudflare Browser Rendering's `/content` for a public page: its HTML once scripts have run. Without
 * an account and token there is none. The address is checked as public before the browser is asked.
 */
export function renderedPage(env: { CLOUDFLARE_ACCOUNT_ID?: string; CLOUDFLARE_API_TOKEN?: string }, fetcher: typeof fetch = fetch): PageRenderer | undefined {
	const accountId = env.CLOUDFLARE_ACCOUNT_ID, apiToken = env.CLOUDFLARE_API_TOKEN;
	if (!accountId || !apiToken) return undefined;
	return async (address) => {
		try { publicUrl(address); } catch { return null; }
		const response = await fetcher(`https://api.cloudflare.com/client/v4/accounts/${accountId}/browser-rendering/content`, {
			method: 'POST',
			headers: { Authorization: `Bearer ${apiToken}`, 'Content-Type': 'application/json' },
			body: JSON.stringify({
				url: address,
				gotoOptions: { waitUntil: 'networkidle2', timeout: RENDER_WAIT },
				bestAttempt: true,
				rejectResourceTypes: ['image', 'media', 'font']
			}),
			signal: AbortSignal.timeout(RENDER_WAIT + 15_000)
		});
		if (!response.ok) { console.warn(JSON.stringify({ event: 'page_render_failed', status: response.status })); await response.body?.cancel(); return null; }
		const body = (await response.json()) as { success?: boolean; result?: string };
		return body.success && typeof body.result === 'string' ? { html: body.result, url: address } : null;
	};
}
