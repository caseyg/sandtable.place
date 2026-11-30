/**
 * Are.na: a person's public channels and the blocks in them. They link it by signing in to Are.na,
 * so it is their own account, and it is read with their sign-in, so the requests count against their
 * own limit, not the site's. Signing in could reach private channels; they are never kept: every
 * channel and block is checked to be open or closed (`isVisible`) before anything is copied.
 *
 * A pass lists the person's channels, keeps those that are public (and among the ones they chose),
 * then reads each channel's contents a page at a time; that is also what says which channels a
 * block is in. The first pass, and one a week, lists everything, which is how removals are noticed.
 */
import { arenaDocument, isVisible, type ArenaItem } from '../../../arena';
import { inScope } from '../../../source-links';
import { flat, getJson, iso, wantsFull, webUrl } from './http';
import type { SourceDocument, SourcePlugin, SourceRecord, SourceSurvey, SyncContext, SyncStep } from '../types';

const API = 'https://api.are.na/v3';
const PAGE = 100;

interface Channel { slug: string; title: string; count?: number }
interface Cursor { phase: 'channels' | 'contents'; page: number; full: boolean; channels: Channel[]; ids: string[]; of?: number }
type Page = { data?: ArenaRecord[]; meta?: { has_more_pages?: boolean; total_count?: number; total_pages?: number } };
export type ArenaRecord = ArenaItem & { content?: { markdown?: string | null; plain?: string | null } | null; description?: { markdown?: string | null; plain?: string | null } | null; attachment?: { filename?: string | null; url?: string | null; content_type?: string | null } | null };

const channelUrl = (item: ArenaItem, user: string) => `https://www.are.na/${item.owner?.slug ?? user}/${item.slug ?? item.id}`;
const channelId = (slug: string) => `channel:${slug}`;
const available = (item: ArenaItem) => !item.state || item.state === 'available';
/** Channels anyone can see (open and closed); never private ones, which Are.na doesn't show a guest anyway. */
const isPublicChannel = (item: ArenaItem) => item.type === 'Channel' && available(item) && isVisible(item);

export function arenaSourceDocument(item: ArenaRecord, user: string): SourceDocument {
	const about = arenaDocument(item);
	if (item.type === 'Channel') {
		return {
			source: 'arena', id: channelId(item.slug ?? String(item.id)), kind: 'channel', title: about.title, url: channelUrl(item, user), ...(about.text ? { text: about.text } : {}), summary: about.detail,
			tags: [], places: [], created: iso(item.created_at), updated: iso(item.updated_at), private: false, ...(typeof item.counts?.contents === 'number' ? { extra: { blocks: item.counts.contents } } : {})
		};
	}
	const open = `https://www.are.na/block/${item.id}`;
	const page = item.type === 'Link' || item.type === 'Embed' ? webUrl(item.source?.url) : undefined;
	const text = [item.content?.markdown ?? item.content?.plain, item.description?.markdown ?? item.description?.plain].map((part) => (typeof part === 'string' ? part.trim() : '')).filter(Boolean).join('\n\n');
	const site = flat(item.source?.provider?.name).replace(/^www\./, '');
	const image = webUrl(item.image?.src ?? item.image?.small?.src);
	return {
		source: 'arena', id: String(item.id), kind: about.kind, title: about.title, url: page ?? open, ...(page ? { openUrl: open } : {}), ...(text ? { text } : {}),
		...(site ? { site } : {}), ...(flat(item.embed?.author_name) ? { author: flat(item.embed?.author_name) } : {}), ...(image ? { image } : {}),
		tags: [], places: [], created: iso(item.created_at), updated: iso(item.updated_at), private: false,
		extra: { ...(item.user?.slug && item.user.slug !== user ? { addedBy: item.user.slug } : {}), ...(flat(item.attachment?.filename) ? { file: flat(item.attachment?.filename) } : {}), ...(webUrl(item.source?.url) && !page ? { sourceUrl: webUrl(item.source?.url)! } : {}) }
	};
}

/** The person's own sign-in, for every request. */
const signedIn = (context: SyncContext): Record<string, string> => (context.link?.auth?.token ? { authorization: `Bearer ${context.link.auth.token}` } : {});

async function publicChannels(context: SyncContext, user: string): Promise<Channel[]> {
	const channels: Channel[] = [];
	for (let page = 1; page <= 20; page++) {
		const { data = [], meta } = await getJson<Page>(context, 'Are.na', `${API}/users/${encodeURIComponent(user)}/contents?type=Channel&per=${PAGE}&page=${page}&sort=updated_at_desc`, signedIn(context));
		for (const item of data) if (isPublicChannel(item) && item.slug && (!item.owner?.slug || item.owner.slug === user)) channels.push({ slug: item.slug, title: item.title?.trim() || item.slug, count: item.counts?.contents });
		if (!meta?.has_more_pages || !data.length) break;
	}
	return channels;
}

export const arena: SourcePlugin = {
	id: 'arena',
	name: 'Are.na',
	icon: '◼︎',
	configured: (link) => !!link?.account && !!link.auth?.token,
	async survey(context): Promise<SourceSurvey> {
		const user = context.link?.account;
		if (!user) return { items: 0, pictures: 0, problem: 'Connect Are.na first.' };
		try {
			const channels = await publicChannels(context, user);
			const items = channels.reduce((sum, channel) => sum + (channel.count ?? 0), 0);
			// Most Are.na blocks are pictures or links with a picture.
			return { items, pictures: Math.round(items * 0.7), approximate: true, places: channels.map((channel) => ({ id: channel.slug, name: channel.title, count: channel.count })) };
		} catch (error) {
			return { items: 0, pictures: 0, problem: String(error).includes('401') ? 'Are.na needs connecting again.' : 'Are.na couldn’t be reached.' };
		}
	},
	async sync(context: SyncContext, state): Promise<SyncStep> {
		const user = context.link?.account ?? '';
		const scope = context.link?.scope ?? {};
		const cursor = (state.cursor as Cursor | undefined) ?? { phase: 'channels', page: 1, full: wantsFull(state, context.now()), channels: [], ids: [] };

		if (cursor.phase === 'channels') {
			const all = await publicChannels(context, user);
			const channels = scope.places?.length ? all.filter((channel) => scope.places!.includes(channel.slug)) : all;
			if (!channels.length) return { documents: [], done: true, complete: true };
			return { documents: [], cursor: { ...cursor, phase: 'contents', page: 1, channels, ids: [], of: channels.length }, done: false, progress: { label: 'Channels', part: 0, parts: 2, done: 1, total: 1 } };
		}

		const [channel, ...rest] = cursor.channels;
		const { data = [], meta } = await getJson<Page>(context, 'Are.na', `${API}/channels/${encodeURIComponent(channel.slug)}/contents?per=${PAGE}&page=${cursor.page}`, signedIn(context));
		const blocks = data.filter((item) => item.type !== 'Channel' && available(item) && isVisible(item));
		const documents: SourceRecord[] = blocks
			.map((item) => ({ document: arenaSourceDocument(item, user), raw: item, keepPlaces: true }))
			.filter(({ document }) => inScope({ ...scope, places: undefined }, document));
		const ids = [...cursor.ids, ...documents.map((record) => record.document.id)];
		const of = cursor.of ?? cursor.channels.length;
		const progress = { label: 'Inside channels', part: 1, parts: 2, done: of - cursor.channels.length, total: of };
		if (meta?.has_more_pages && data.length) return { documents, cursor: { ...cursor, page: cursor.page + 1, ids }, done: false, progress };
		const places = [{ place: channel.title, ids }];
		return rest.length ? { documents, places, cursor: { ...cursor, page: 1, channels: rest, ids: [] }, done: false, progress: { ...progress, done: progress.done + 1 } } : { documents, places, done: true, complete: cursor.full };
	}
};
