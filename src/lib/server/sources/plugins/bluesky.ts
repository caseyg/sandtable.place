/**
 * Bluesky: a person's own public posts and replies, from Bluesky's public AppView. They link it by
 * signing in to Bluesky, which only proves the account is theirs (`connect.ts`): nothing from the
 * sign-in is kept but their DID, which is what the feed is read by, so a changed handle still works.
 * Reposts of other people's posts, likes and follows are left alone.
 *
 * The author feed comes newest first, so a pass after the first stops at the last one it saw; one
 * a week reads everything again, which is how deleted posts are noticed.
 */
import { inScope } from '../../../source-links';
import { getJson, iso, wantsFull, webUrl } from './http';
import type { SourceDocument, SourcePlugin, SourceRecord, SourceSurvey, SyncStep } from '../types';

const API = 'https://public.api.bsky.app/xrpc';
const PAGE = 100;

interface Image { thumb?: string; fullsize?: string; alt?: string }
interface Post {
	uri: string;
	author: { did: string; handle: string; displayName?: string };
	record: { text?: string; createdAt?: string; facets?: { features?: { $type?: string; uri?: string; tag?: string }[] }[]; reply?: unknown };
	embed?: { $type?: string; images?: Image[]; external?: { uri?: string; title?: string; description?: string; thumb?: string }; media?: { images?: Image[] } };
	indexedAt?: string;
}
interface Feed { feed?: { post: Post; reason?: unknown }[]; cursor?: string }
interface Cursor { next?: string; full: boolean; page: number }

const postUrl = (post: Post) => `https://bsky.app/profile/${post.author.handle}/post/${post.uri.split('/').pop()}`;

export function blueskyDocument(post: Post): SourceDocument {
	const text = (post.record.text ?? '').trim();
	const features = (post.record.facets ?? []).flatMap((facet) => facet.features ?? []);
	const links = features.map((feature) => feature.uri).filter((uri): uri is string => !!webUrl(uri));
	const tags = features.map((feature) => feature.tag).filter((tag): tag is string => !!tag);
	const images = post.embed?.images ?? post.embed?.media?.images ?? [];
	const external = post.embed?.external;
	const image = webUrl(images[0]?.fullsize ?? images[0]?.thumb ?? external?.thumb);
	const alt = images.map((one) => one.alt).filter(Boolean).join('\n');
	const firstLine = text.split('\n')[0] ?? '';
	return {
		source: 'bluesky', id: post.uri.split('/').pop() ?? post.uri, kind: post.record.reply ? 'reply' : 'post',
		title: firstLine.length > 90 ? `${firstLine.slice(0, 89).trimEnd()}…` : firstLine || external?.title || 'Post', url: postUrl(post),
		text: [text, external?.title && `[${external.title}](${external.uri})`, external?.description, alt].filter(Boolean).join('\n\n'),
		author: post.author.displayName || post.author.handle, site: 'bsky.app', ...(image ? { image } : {}),
		tags, places: [], created: iso(post.record.createdAt ?? post.indexedAt), updated: iso(post.indexedAt), private: false,
		...(links.length || external?.uri ? { links: [...new Set([...links, ...(external?.uri ? [external.uri] : [])])] } : {})
	};
}

export const bluesky: SourcePlugin = {
	id: 'bluesky',
	name: 'Bluesky',
	icon: '🦋',
	configured: (link) => !!link?.account && !!link.auth?.id,
	async survey(context): Promise<SourceSurvey> {
		const actor = context.link?.auth?.id;
		if (!actor) return { items: 0, pictures: 0, problem: 'Connect Bluesky first.' };
		try {
			const profile = await getJson<{ postsCount?: number; createdAt?: string }>(context, 'Bluesky', `${API}/app.bsky.actor.getProfile?actor=${encodeURIComponent(actor)}`);
			const items = profile.postsCount ?? 0;
			return { items, pictures: Math.round(items * 0.25), approximate: true, ...(profile.createdAt ? { earliest: profile.createdAt } : {}) };
		} catch {
			return { items: 0, pictures: 0, problem: 'There’s no Bluesky account with that handle, or Bluesky couldn’t be reached.' };
		}
	},
	async sync(context, state): Promise<SyncStep> {
		const actor = context.link?.auth?.id ?? '';
		const scope = context.link?.scope ?? {};
		const cursor = (state.cursor as Cursor | undefined) ?? { full: wantsFull(state, context.now()), page: 0 };
		const query = `actor=${encodeURIComponent(actor)}&filter=posts_with_replies&limit=${PAGE}${cursor.next ? `&cursor=${encodeURIComponent(cursor.next)}` : ''}`;
		const { feed = [], cursor: next } = await getJson<Feed>(context, 'Bluesky', `${API}/app.bsky.feed.getAuthorFeed?${query}`);
		const own = feed.filter((item) => !item.reason && item.post.author.did === actor);
		const since = cursor.full ? 0 : Date.parse(state.since ?? '') || 0;
		const fresh = own.filter((item) => (Date.parse(item.post.indexedAt ?? '') || Infinity) >= since);
		const documents: SourceRecord[] = fresh.map((item) => ({ document: blueskyDocument(item.post), raw: item.post })).filter(({ document }) => inScope(scope, document));
		// Past the earliest date asked for, nothing older is wanted.
		const oldest = feed.at(-1)?.post.record.createdAt;
		const pastFrom = !!scope.from && !!oldest && Date.parse(oldest) < Date.parse(scope.from);
		const more = !!next && feed.length > 0 && fresh.length === own.length && !pastFrom;
		const progress = { label: 'Posts', part: 0, parts: 1, done: cursor.page + 1 };
		return more ? { documents, cursor: { ...cursor, next, page: cursor.page + 1 }, done: false, progress } : { documents, done: true, complete: cursor.full && !pastFrom };
	}
};
