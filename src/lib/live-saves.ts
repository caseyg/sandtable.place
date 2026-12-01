/**
 * Live mode for a table: while it is on, the signed-in person's sources are synced every few
 * seconds and what they save meanwhile (on Are.na, Raindrop, Readwise…, say while watching a talk)
 * is found as it comes in, to show in Recent and, if they choose, to set down on the table.
 * The parts with no Svelte in them, shared by `live-saves.svelte.ts` and its tests.
 */
import { blockKey } from './tables';
import { recentSaves, sortFeed, type FeedItem } from './table-feed';

/**
 * Milliseconds between looks for what came in. Looking only reads the copy, so it is done often: a
 * save is shown about as soon as a round has brought it in, not up to a whole cycle later.
 */
export const LIVE_LOOK_EVERY = 1_000;
/** Milliseconds between asks for a sync: a round asks each source once (at the same time), a second or two. */
export const LIVE_ASK_EVERY = 3_000;
/** Milliseconds between quiet re-reads of the Recent list while it is showing. */
export const FEED_REFRESH = 30_000;
/** A little before live mode was switched on also counts: a save from just before it that the copy hadn't synced yet is still new. */
export const LIVE_GRACE = 2 * 60_000;

type Fetcher = typeof fetch;

/** Asks for a sync soon of each source not synced in the last few seconds. Never throws. */
export async function askLive(csrf: string, fetcher: Fetcher = fetch): Promise<boolean> {
	try {
		const response = await fetcher('/api/sources', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json', 'x-csrf-token': csrf }, body: JSON.stringify({ live: true }) });
		return response.ok;
	} catch {
		return false;
	}
}

/**
 * What in `items` is new: saved at or after `since`, and not seen before. Each new thing is added to
 * `seen`. Answers them oldest first, the order they were saved in, the same link listed once.
 */
export function freshItems(items: FeedItem[], seen: Set<string>, since: number): FeedItem[] {
	const fresh: FeedItem[] = [];
	for (const item of sortFeed(items)) {
		const key = blockKey(item.block);
		if (seen.has(key) || !(Date.parse(item.at) >= since)) continue;
		seen.add(key);
		fresh.push(item);
	}
	return fresh.reverse();
}

/** Looks for what was saved since a time and isn't in `seen`. */
export async function lookForFresh(since: number, seen: Set<string>, fetcher: Fetcher = fetch): Promise<FeedItem[]> {
	return freshItems(await recentSaves(new Date(since), fetcher), seen, since);
}
