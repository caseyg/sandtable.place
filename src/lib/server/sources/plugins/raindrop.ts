/**
 * Raindrop: only the collections a person has made public and pasted the address of, read from
 * each collection's public feed. No token is asked for, so private collections can't be reached.
 */
import { inScope } from '../../../source-links';
import { host, iso, USER_AGENT } from './http';
import { parseFeed, type FeedItem } from './feed';
import type { SourceDocument, SourcePlugin, SourceRecord, SourceSurvey, SyncContext, SyncStep } from '../types';

/** A public collection's id, from its address (`https://raindrop.io/<user>/<name>-<id>`). */
export function collectionId(url: string): string | null {
	try {
		const parsed = new URL(url);
		if (!/(^|\.)raindrop\.io$/.test(parsed.hostname)) return null;
		return parsed.pathname.match(/-(\d+)(?:\/|$)/)?.[1] ?? parsed.pathname.match(/\/(\d+)(?:\/|$)/)?.[1] ?? null;
	} catch {
		return null;
	}
}

const feedUrl = (id: string) => `https://bg.raindrop.io/rss/public/${id}`;

async function readCollection(context: SyncContext, id: string): Promise<{ title: string; items: FeedItem[] }> {
	const fetcher = context.fetcher;
	const response = await fetcher(feedUrl(id), { headers: { 'user-agent': USER_AGENT, accept: 'application/rss+xml, application/xml' }, signal: AbortSignal.timeout(30_000) });
	if (!response.ok) throw new Error(`Raindrop: ${response.status}`);
	const xml = await response.text();
	const title = xml.match(/<channel>[\s\S]*?<title>([\s\S]*?)<\/title>/i)?.[1]?.replace(/^<!\[CDATA\[|\]\]>$/g, '').trim() || `Collection ${id}`;
	return { title, items: parseFeed(xml) };
}

function raindropDocument(item: FeedItem, place: string): SourceDocument {
	return {
		source: 'raindrop', id: item.link, kind: 'link', title: item.title, url: item.link, ...(item.description ? { summary: item.description } : {}),
		site: host(item.link), ...(item.image ? { image: item.image } : {}), tags: item.categories, places: [place], created: iso(item.date), private: false
	};
}

const collections = (context: SyncContext) => (context.link?.urls ?? []).map(collectionId).filter((id): id is string => !!id);

export const raindrop: SourcePlugin = {
	id: 'raindrop',
	name: 'Raindrop',
	icon: '💧',
	configured: (link) => !!link?.urls?.some((url) => collectionId(url)),
	async survey(context): Promise<SourceSurvey> {
		const ids = collections(context);
		if (!ids.length) return { items: 0, pictures: 0, problem: 'None of those are public Raindrop collection links.' };
		const places: { id: string; name: string; count: number }[] = [];
		const tags = new Map<string, number>();
		let items = 0, pictures = 0, earliest: string | undefined;
		for (const id of ids) {
			try {
				const read = await readCollection(context, id);
				places.push({ id, name: read.title, count: read.items.length });
				items += read.items.length;
				for (const item of read.items) {
					if (item.image) pictures++;
					for (const tag of item.categories) tags.set(tag, (tags.get(tag) ?? 0) + 1);
					const when = iso(item.date);
					if (when && (!earliest || when < earliest)) earliest = when;
				}
			} catch {
				return { items, pictures, problem: `Collection ${id} isn’t public, or Raindrop couldn’t be reached.` };
			}
		}
		return { items, pictures, places, tags: [...tags].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count), ...(earliest ? { earliest } : {}) };
	},
	async sync(context, state): Promise<SyncStep> {
		const scope = context.link?.scope ?? {};
		const ids = collections(context).filter((id) => !scope.places?.length || scope.places.includes(id));
		const at = (state.cursor as number | undefined) ?? 0;
		if (at >= ids.length) return { documents: [], done: true, complete: true };
		const read = await readCollection(context, ids[at]);
		const documents: SourceRecord[] = read.items.map((item) => ({ document: raindropDocument(item, read.title), raw: item })).filter(({ document }) => inScope({ ...scope, places: undefined }, document));
		const progress = { label: read.title, part: 0, parts: 1, done: at + 1, total: ids.length };
		return at + 1 < ids.length ? { documents, cursor: at + 1, done: false, progress } : { documents, done: true, complete: true };
	}
};
