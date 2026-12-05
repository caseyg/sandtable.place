/**
 * What the Add menu finds: the signed-in person's own copy of their linked sources
 * (`/api/sources`), and nobody else's. Someone signed out, or with nothing linked, finds nothing;
 * a pasted link still makes a block.
 */
import type { SourceId } from './source-links';
import { linkBlock, type Block } from './tables';

const PAGE_SIZE = 24;

/** `uploads` is the pictures set down on the person's own tables (`$lib/server/sources/uploads`). */
export type SourceFilter = 'all' | SourceId | 'uploads';

const FILTERS: readonly string[] = ['all', 'arena', 'bluesky', 'mastodon', 'raindrop', 'websites', 'bookmarks', 'readwise', 'uploads'];
/** A filter as something else named it, or everything. */
export const sourceFilter = (value: unknown): SourceFilter => (typeof value === 'string' && FILTERS.includes(value) ? (value as SourceFilter) : 'all');

/** The person's own documents matching a query, best first; with no words, the newest. Resolves null when there's no copy to search. */
export async function searchBlocks(query: string, filter: SourceFilter = 'all', limit = PAGE_SIZE, signal?: AbortSignal): Promise<Block[] | null> {
	const params = new URLSearchParams({ q: query.trim(), limit: String(limit) });
	if (filter !== 'all') params.set('source', filter);
	try {
		const response = await fetch(`/api/sources?${params}`, { credentials: 'same-origin', signal });
		if (response.status === 401) return null;
		if (!response.ok) return [];
		return ((await response.json()) as { blocks?: Block[] }).blocks ?? [];
	} catch {
		return [];
	}
}

/** Told what a search has found so far, the whole list each time, before its answer. */
export type SearchPart = (blocks: Block[]) => void;

/** The search the Add menu is given: one request, told once. Kept as a factory so tests can swap the search. */
export function withOwnerSources(search: typeof searchBlocks = searchBlocks) {
	return async (query: string, filter: SourceFilter = 'all', limit?: number, onpart?: SearchPart): Promise<Block[] | null> => {
		const found = await search(query, filter, limit ?? PAGE_SIZE);
		if (found?.length) onpart?.(found);
		return found;
	};
}

/** An Are.na address without its scheme, `www.` or trailing slash, so links typed any way match the copy's. */
const arenaKey = (url: string) => url.replace(/^https?:\/\/(www\.)?/i, '').replace(/[?#].*$/, '').replace(/\/+$/, '').toLowerCase();

/** An Are.na channel, by address: the words its slug spells, which search finds it by. */
export function arenaChannelWords(url: string): string | null {
	const match = /^(?:https?:\/\/)?(?:www\.)?are\.na\/([^/?#]+)\/([^/?#]+)\/?(?:[?#].*)?$/i.exec(url.trim());
	if (!match || match[1] === 'block' || match[1] === 'channel') return null;
	return decodeURIComponent(match[2]).replace(/-[a-z0-9]{6,}$/i, (tail) => (/\d/.test(tail) ? '' : tail)).replace(/[-_]+/g, ' ').trim() || null;
}

/** The rich block a plain link block stands for: a link to one of the person's own Are.na channels becomes the channel as their copy has it. */
export async function richerBlock(block: Block, { search = searchBlocks }: { search?: typeof searchBlocks } = {}): Promise<Block | null> {
	if (block.kind !== 'link') return null;
	const words = arenaChannelWords(block.url);
	if (!words) return null;
	const key = arenaKey(block.url);
	const found = await search(words, 'arena', 24).catch(() => null);
	return found?.find((candidate) => candidate.kind === 'arena' && arenaKey(candidate.url) === key) ?? null;
}

/** A link as a block: drawn as itself where the person's copy knows it richer (`richerBlock`), else a plain link block. */
export async function linkedBlock(url: string, _find: readonly string[] = [], origin?: string, search: typeof searchBlocks = searchBlocks): Promise<Block | null> {
	const link = linkBlock(url, origin);
	if (!link) return link;
	return (await richerBlock(link, { search })) ?? link;
}
