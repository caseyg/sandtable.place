/**
 * RSS, Atom and sitemaps, read as text (a Worker has no XML parser, and these are simple enough).
 * Used by Raindrop's public collection feeds and the website crawler.
 */
import { plainText, webUrl } from './http';

export interface FeedItem { title: string; link: string; date?: string; description?: string; categories: string[]; image?: string }

const decode = (value: string) =>
	value
		.replace(/^<!\[CDATA\[([\s\S]*?)\]\]>$/, '$1')
		.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&amp;/g, '&')
		.trim();

function tag(block: string, name: string): string | undefined {
	const match = block.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i'));
	return match ? decode(match[1]) : undefined;
}

function attr(block: string, name: string, attribute: string, where?: RegExp): string | undefined {
	for (const match of block.matchAll(new RegExp(`<${name}\\b([^>]*)/?>`, 'gi'))) {
		if (where && !where.test(match[1])) continue;
		const value = match[1].match(new RegExp(`${attribute}\\s*=\\s*["']([^"']+)["']`, 'i'));
		if (value) return decode(value[1]);
	}
	return undefined;
}

export function parseFeed(xml: string): FeedItem[] {
	const blocks = [...xml.matchAll(/<(item|entry)\b[\s\S]*?<\/\1>/gi)].map((match) => match[0]);
	return blocks
		.map((block) => {
			const link = webUrl(tag(block, 'link')) ?? webUrl(attr(block, 'link', 'href', /rel\s*=\s*["']alternate["']/i) ?? attr(block, 'link', 'href')) ?? webUrl(tag(block, 'guid'));
			const description = tag(block, 'description') ?? tag(block, 'summary') ?? tag(block, 'content') ?? tag(block, 'content:encoded');
			const categories = [...block.matchAll(/<category\b([^>]*)>([\s\S]*?)<\/category>|<category\b([^>]*)\/>/gi)].map((match) => decode(match[2] ?? '') || attr(match[0], 'category', 'term') || '').filter(Boolean);
			const image = webUrl(attr(block, 'media:content', 'url') ?? attr(block, 'media:thumbnail', 'url') ?? attr(block, 'enclosure', 'url', /type\s*=\s*["']image/i) ?? description?.match(/<img[^>]+src=["']([^"']+)["']/i)?.[1]);
			return {
				title: plainText(tag(block, 'title') ?? '') || link || 'Untitled',
				link: link ?? '',
				date: tag(block, 'pubDate') ?? tag(block, 'published') ?? tag(block, 'updated') ?? tag(block, 'dc:date'),
				...(description ? { description: plainText(description).slice(0, 4000) } : {}),
				categories,
				...(image ? { image } : {})
			};
		})
		.filter((item) => item.link);
}

/** The addresses a sitemap lists, and the sitemaps a sitemap index points to. */
export function parseSitemap(xml: string): { pages: { url: string; date?: string }[]; sitemaps: string[] } {
	const urls = (name: string) => [...xml.matchAll(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`, 'gi'))].map((match) => match[1]);
	const sitemaps = urls('sitemap').map((block) => webUrl(tag(block, 'loc'))).filter((url): url is string => !!url);
	const pages = urls('url').map((block) => ({ url: webUrl(tag(block, 'loc')) ?? '', date: tag(block, 'lastmod') })).filter((page) => page.url);
	return { pages, sitemaps };
}

/** Feeds a page names in its head. */
export function feedLinks(html: string, base: string): string[] {
	const found: string[] = [];
	for (const match of html.matchAll(/<link\b[^>]*>/gi)) {
		const element = match[0];
		if (!/rel\s*=\s*["'][^"']*alternate/i.test(element) || !/type\s*=\s*["']application\/(rss|atom)\+xml/i.test(element)) continue;
		const href = element.match(/href\s*=\s*["']([^"']+)["']/i)?.[1];
		if (href) try { found.push(new URL(decode(href), base).href); } catch { /* not an address */ }
	}
	return found;
}

/** What robots.txt asks of every crawler (and of Sandtable by name): the paths to leave alone. */
export function disallowed(robots: string): string[] {
	const rules: string[] = [];
	let applies = false;
	for (const raw of robots.split('\n')) {
		const line = raw.replace(/#.*/, '').trim();
		const [key, ...rest] = line.split(':');
		const value = rest.join(':').trim();
		if (/^user-agent$/i.test(key)) applies = value === '*' || /sandtable/i.test(value);
		else if (applies && /^disallow$/i.test(key) && value) rules.push(value);
	}
	return rules;
}

export const allowedBy = (rules: string[], url: string) => {
	try {
		const path = new URL(url).pathname;
		return !rules.some((rule) => path.startsWith(rule.replace(/\*.*$/, '')));
	} catch {
		return false;
	}
};

/** A page's head: its title, description, picture and date, as it says them. */
export function pageMeta(html: string): { title?: string; description?: string; image?: string; date?: string } {
	const meta = (name: string) => {
		for (const match of html.matchAll(/<meta\b[^>]*>/gi)) {
			const element = match[0];
			if (!new RegExp(`(property|name)\\s*=\\s*["']${name}["']`, 'i').test(element)) continue;
			const content = element.match(/content\s*=\s*["']([^"']*)["']/i)?.[1];
			if (content) return decode(content);
		}
		return undefined;
	};
	return {
		title: meta('og:title') ?? (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ? decode(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)![1]) : undefined),
		description: meta('og:description') ?? meta('description'),
		image: meta('og:image') ?? meta('twitter:image'),
		date: meta('article:published_time') ?? meta('date') ?? html.match(/<time[^>]+datetime=["']([^"']+)["']/i)?.[1]
	};
}
