import type { Block } from './tables';

/**
 * Casey's private Are.na blocks matching a query, for the signed-in owner (`/api/arena`). Anyone
 * else, or any failure, gets none: private blocks only ever come from the Worker, never the index.
 */
export const searchPrivateArena = (query: string, limit = 24, signal?: AbortSignal) => ownerBlocks('/api/arena', query, limit, signal);

/** Casey's Raindrop bookmarks matching a query, for the signed-in owner (`/api/raindrop`); none for anyone else. */
export const searchRaindrop = (query: string, limit = 24, signal?: AbortSignal) => ownerBlocks('/api/raindrop', query, limit, signal);

/**
 * What Casey saved to Readwise matching a query, for the signed-in owner: Reader's articles and other documents by
 * their whole text, and what was highlighted elsewhere, from the site's own copy (`/api/sources`). No words lists the newest.
 */
export const searchReadwise = (query: string, limit = 24, signal?: AbortSignal) => ownerBlocks('/api/sources?source=readwise', query, limit, signal);

async function ownerBlocks(path: string, query: string, limit: number, signal?: AbortSignal): Promise<Block[]> {
	try {
		const response = await fetch(`${path}${path.includes('?') ? '&' : '?'}q=${encodeURIComponent(query.trim())}&limit=${limit}`, { credentials: 'same-origin', signal });
		if (!response.ok) return [];
		return ((await response.json()) as { blocks?: Block[] }).blocks ?? [];
	} catch {
		return [];
	}
}
