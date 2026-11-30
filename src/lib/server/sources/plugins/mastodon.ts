/**
 * Mastodon: a person's posts marked Public, from their own server's public API, with no sign-in.
 * Unlisted, followers-only and direct posts, boosts of other people's posts, favourites and
 * bookmarks are never read. Some servers refuse to list posts to anyone signed out; then there is
 * nothing to copy and the survey says so.
 */
import { inScope } from '../../../source-links';
import { getJson as getAny, iso, plainText, publicContext, wantsFull, webUrl } from './http';
import type { SourceDocument, SourcePlugin, SourceRecord, SourceSurvey, SyncContext, SyncStep } from '../types';

const PAGE = 40;

/** A person's server is a host they named, so it is asked only over the public-Internet fetch. */
const getJson = <T>(context: SyncContext, source: string, url: string) => getAny<T>(publicContext(context), source, url);

interface Status {
	id: string;
	url?: string;
	uri: string;
	created_at: string;
	edited_at?: string | null;
	visibility: string;
	content: string;
	spoiler_text?: string;
	reblog?: unknown;
	in_reply_to_id?: string | null;
	tags?: { name: string }[];
	media_attachments?: { type: string; url?: string; preview_url?: string; description?: string | null }[];
	card?: { url?: string; title?: string; description?: string; image?: string | null } | null;
	account: { acct: string; display_name?: string };
}
interface Account { id: string; statuses_count?: number; created_at?: string }
interface Cursor { account: string; maxId?: string; full: boolean; page: number }

function split(account: string): { user: string; server: string } | null {
	const [user, server] = account.split('@');
	return user && server ? { user, server } : null;
}

async function lookup(context: SyncContext, account: string): Promise<{ server: string; found: Account }> {
	const parts = split(account);
	if (!parts) throw new Error('Mastodon: 400');
	const found = await getJson<Account>(context, 'Mastodon', `https://${parts.server}/api/v1/accounts/lookup?acct=${encodeURIComponent(parts.user)}`);
	return { server: parts.server, found };
}

export function mastodonDocument(status: Status, server: string): SourceDocument {
	const text = plainText(status.content);
	const images = (status.media_attachments ?? []).filter((media) => media.type === 'image' || media.type === 'gifv');
	const image = webUrl(images[0]?.url ?? images[0]?.preview_url ?? status.card?.image ?? undefined);
	const firstLine = (status.spoiler_text || text).split('\n')[0] ?? '';
	const alt = images.map((media) => media.description).filter(Boolean).join('\n');
	return {
		source: 'mastodon', id: status.id, kind: status.in_reply_to_id ? 'reply' : 'post',
		title: firstLine.length > 90 ? `${firstLine.slice(0, 89).trimEnd()}…` : firstLine || 'Post', url: status.url ?? status.uri,
		text: [status.spoiler_text, text, status.card?.title && status.card.url && `[${status.card.title}](${status.card.url})`, status.card?.description, alt].filter(Boolean).join('\n\n'),
		author: status.account.display_name || status.account.acct, site: server, ...(image ? { image } : {}),
		tags: (status.tags ?? []).map((tag) => tag.name), places: [], created: iso(status.created_at), updated: iso(status.edited_at ?? status.created_at), private: false,
		...(status.card?.url ? { links: [status.card.url] } : {})
	};
}

export const mastodon: SourcePlugin = {
	id: 'mastodon',
	name: 'Mastodon',
	icon: '🐘',
	configured: (link) => !!link?.account && !!split(link.account),
	async survey(context): Promise<SourceSurvey> {
		const account = context.link?.account;
		if (!account) return { items: 0, pictures: 0, problem: 'No address.' };
		try {
			const { server, found } = await lookup(context, account);
			// Whether the server lists posts to someone signed out at all.
			await getJson<Status[]>(context, 'Mastodon', `https://${server}/api/v1/accounts/${found.id}/statuses?limit=1&exclude_reblogs=true`);
			const items = found.statuses_count ?? 0;
			return { items, pictures: Math.round(items * 0.2), approximate: true, ...(found.created_at ? { earliest: found.created_at } : {}) };
		} catch (error) {
			return { items: 0, pictures: 0, problem: String(error).includes('401') || String(error).includes('403') ? 'That server doesn’t show posts to people who aren’t signed in, so there’s nothing public to copy.' : 'There’s no Mastodon account at that address, or its server couldn’t be reached.' };
		}
	},
	async sync(context, state): Promise<SyncStep> {
		const scope = context.link?.scope ?? {};
		const account = context.link?.account ?? '';
		const begun = state.cursor as Cursor | undefined;
		const { server, found } = begun ? { server: split(account)!.server, found: { id: begun.account } } : await lookup(context, account);
		const cursor: Cursor = begun ?? { account: found.id, full: wantsFull(state, context.now()), page: 0 };
		const statuses = await getJson<Status[]>(context, 'Mastodon', `https://${server}/api/v1/accounts/${cursor.account}/statuses?limit=${PAGE}&exclude_reblogs=true${cursor.maxId ? `&max_id=${cursor.maxId}` : ''}`);
		const since = cursor.full ? 0 : Date.parse(state.since ?? '') || 0;
		const fresh = statuses.filter((status) => (Date.parse(status.edited_at ?? status.created_at) || Infinity) >= since);
		const documents: SourceRecord[] = fresh
			.filter((status) => status.visibility === 'public' && !status.reblog)
			.map((status) => ({ document: mastodonDocument(status, server), raw: status }))
			.filter(({ document }) => inScope(scope, document));
		const oldest = statuses.at(-1)?.created_at;
		const pastFrom = !!scope.from && !!oldest && Date.parse(oldest) < Date.parse(scope.from);
		const more = statuses.length === PAGE && fresh.length === statuses.length && !pastFrom;
		return more ? { documents, cursor: { ...cursor, maxId: statuses.at(-1)!.id, page: cursor.page + 1 }, done: false, progress: { label: 'Posts', part: 0, parts: 1, done: cursor.page + 1 } } : { documents, done: true, complete: cursor.full && !pastFrom };
	}
};
