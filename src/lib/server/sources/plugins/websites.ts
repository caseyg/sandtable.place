/**
 * Websites: the public pages of sites a person lists (their own site, a blog). Each site's pages
 * are found from its feed, else its sitemap, else the links on the address given, on the same site
 * only and at most `SITE_MAX` of them; robots.txt is honoured. Every request goes through the
 * public-Internet fetch, so nothing private or local is ever asked for.
 */
import { inScope } from '../../../source-links';
import { host, iso, plainText, publicContext, USER_AGENT, webUrl } from './http';
import { allowedBy, disallowed, feedLinks, pageMeta, parseFeed, parseSitemap } from './feed';
import type { SourceDocument, SourcePlugin, SourceRecord, SourceSurvey, SyncContext, SyncStep } from '../types';

export const SITE_MAX = 500;
/** Pages read in one step: each is a request to someone's site, so a few at a time. */
const STEP_PAGES = 8;

interface Cursor { site: number; pages: string[]; at: number; rules: string[] }

async function text(context: SyncContext, url: string): Promise<{ body: string; type: string; url: string } | null> {
	const fetcher = context.fetcher;
	try {
		const response = await fetcher(url, { headers: { 'user-agent': USER_AGENT, accept: 'text/html, application/xml;q=0.9, */*;q=0.5' }, signal: AbortSignal.timeout(20_000) });
		if (!response.ok) return null;
		return { body: await response.text(), type: response.headers.get('content-type') ?? '', url: response.url || url };
	} catch {
		return null;
	}
}

const sameSite = (a: string, b: string) => host(a) === host(b);
const clean = (url: string) => { try { const parsed = new URL(url); parsed.hash = ''; return parsed.href; } catch { return url; } };

/** The pages of one site to read, newest first where the site says. */
export async function sitePages(context: SyncContext, start: string): Promise<{ pages: string[]; rules: string[] }> {
	const origin = new URL(start).origin;
	const robots = await text(context, `${origin}/robots.txt`);
	const rules = robots && /text\/plain/.test(robots.type) ? disallowed(robots.body) : [];
	const home = await text(context, start);
	const found = new Map<string, string | undefined>();
	const add = (url: string, date?: string) => { const page = clean(url); if (sameSite(page, start) && allowedBy(rules, page) && !found.has(page)) found.set(page, date); };
	add(start);
	for (const feed of home ? feedLinks(home.body, home.url) : []) {
		const read = await text(context, feed);
		for (const item of read ? parseFeed(read.body) : []) add(item.link, item.date);
	}
	if (found.size < 2) {
		const sitemap = await text(context, `${origin}/sitemap.xml`);
		if (sitemap) {
			const { pages, sitemaps } = parseSitemap(sitemap.body);
			for (const page of pages) add(page.url, page.date);
			for (const next of sitemaps.slice(0, 5)) {
				const inner = await text(context, next);
				for (const page of inner ? parseSitemap(inner.body).pages : []) add(page.url, page.date);
				if (found.size >= SITE_MAX) break;
			}
		}
	}
	if (found.size < 2 && home) for (const match of home.body.matchAll(/<a\b[^>]*href=["']([^"'#]+)["']/gi)) try { add(new URL(match[1], home.url).href); } catch { /* not an address */ }
	const pages = [...found].sort((a, b) => (b[1] ?? '').localeCompare(a[1] ?? '')).map(([url]) => url).filter((url) => !/\.(jpg|jpeg|png|gif|webp|svg|pdf|zip|mp3|mp4|xml|css|js)(\?|$)/i.test(url));
	return { pages: pages.slice(0, SITE_MAX), rules };
}

function pageDocument(url: string, html: string, markdown: string): SourceDocument {
	const meta = pageMeta(html);
	const image = meta.image ? webUrl(new URL(meta.image, url).href) : undefined;
	const words = markdown || plainText(html);
	return {
		source: 'websites', id: url, kind: 'page', title: plainText(meta.title ?? '') || url, url, text: words.slice(0, 100_000), ...(meta.description ? { summary: meta.description } : {}),
		site: host(url), ...(image ? { image } : {}), tags: [], places: [host(url)], ...(iso(meta.date) ? { created: iso(meta.date) } : {}), private: false
	};
}

const sites = (context: SyncContext) => (context.link?.urls ?? []).filter((url) => { try { return new URL(url).protocol === 'https:'; } catch { return false; } });

export const websites: SourcePlugin = {
	id: 'websites',
	name: 'Websites',
	icon: '🌐',
	configured: (link) => !!link?.urls?.length,
	// Other people's sites: live mode looks at them once a minute, not every few seconds.
	liveEverySeconds: 60,
	async survey(original): Promise<SourceSurvey> {
		const context = publicContext(original, 8 * 1024 * 1024);
		const places: { id: string; name: string; count: number }[] = [];
		let items = 0;
		for (const site of sites(context)) {
			const { pages } = await sitePages(context, site);
			if (!pages.length) return { items, pictures: Math.round(items * 0.6), places, problem: `${host(site)} couldn’t be read.` };
			places.push({ id: host(site), name: host(site), count: pages.length });
			items += pages.length;
		}
		return { items, pictures: Math.round(items * 0.6), approximate: true, places };
	},
	async sync(original, state): Promise<SyncStep> {
		const context = publicContext(original, 4 * 1024 * 1024);
		const scope = context.link?.scope ?? {};
		const list = sites(context).filter((site) => !scope.places?.length || scope.places.includes(host(site)));
		let cursor = state.cursor as Cursor | undefined;
		if (!cursor) {
			if (!list.length) return { documents: [], done: true, complete: true };
			cursor = { site: 0, at: 0, ...(await sitePages(context, list[0])) };
		}
		const batch = cursor.pages.slice(cursor.at, cursor.at + STEP_PAGES);
		const documents: SourceRecord[] = [];
		for (const page of batch) {
			const read = await text(context, page);
			if (!read || !/html/.test(read.type)) continue;
			const document = pageDocument(read.url || page, read.body, context.markdown(read.body.length > 400_000 ? read.body.slice(0, 400_000) : read.body, page));
			if (inScope({ ...scope, places: undefined }, document)) documents.push({ document });
		}
		const at = cursor.at + batch.length;
		const progress = { label: host(list[cursor.site] ?? ''), part: cursor.site, parts: list.length, done: at, total: cursor.pages.length };
		if (at < cursor.pages.length) return { documents, cursor: { ...cursor, at }, done: false, progress };
		const next = cursor.site + 1;
		if (next >= list.length) return { documents, done: true, complete: true };
		return { documents, cursor: { site: next, at: 0, ...(await sitePages(context, list[next])) }, done: false, progress };
	}
};
