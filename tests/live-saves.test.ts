import { describe, expect, test } from 'bun:test';
import { askLive, freshItems, lookForFresh } from '../src/lib/live-saves';
import type { FeedItem } from '../src/lib/table-feed';

const item = (url: string, at: string, source: FeedItem['source'] = 'arena'): FeedItem => ({ at, source, block: { kind: 'link', url, title: url } });
const start = Date.parse('2026-11-30T19:00:00Z');

describe('live mode finds what is new', () => {
	test('only what was saved since it started and not seen before, oldest first', () => {
		const seen = new Set<string>();
		const first = freshItems([item('https://a.example/', '2026-11-30T19:05:00Z'), item('https://old.example/', '2026-11-30T18:00:00Z'), item('https://b.example/', '2026-11-30T19:02:00Z', 'raindrop')], seen, start);
		expect(first.map((one) => one.block.url)).toEqual(['https://b.example/', 'https://a.example/']);
		// Looked at again with one more: only that one is new.
		const again = freshItems([item('https://a.example/', '2026-11-30T19:05:00Z'), item('https://c.example/', '2026-11-30T19:06:00Z', 'readwise'), item('https://b.example/', '2026-11-30T19:02:00Z', 'raindrop')], seen, start);
		expect(again.map((one) => one.block.url)).toEqual(['https://c.example/']);
	});

	test('a link saved in two places at once is one new thing', () => {
		const fresh = freshItems([item('https://a.example/', '2026-11-30T19:05:00Z'), item('https://a.example/', '2026-11-30T19:05:30Z', 'raindrop')], new Set(), start);
		expect(fresh).toHaveLength(1);
		expect(fresh[0].also).toEqual(['arena']);
	});

	test('looks in the owner’s copy from the time it started', async () => {
		const asked: string[] = [];
		const fetcher = (async (url: string) => {
			asked.push(url);
			return Response.json({ total: 1, items: [item('https://a.example/', '2026-11-30T19:05:00Z')] });
		}) as unknown as typeof fetch;
		const fresh = await lookForFresh(start, new Set(), fetcher);
		expect(fresh.map((one) => one.block.url)).toEqual(['https://a.example/']);
		expect(asked[0]).toContain(`since=${encodeURIComponent(new Date(start).toISOString())}`);
	});

	test('asks for a sync with the session’s token, and a failure is only false', async () => {
		let sent: RequestInit | undefined;
		const ok = (async (_url: string, init: RequestInit) => ((sent = init), Response.json({ live: true }))) as unknown as typeof fetch;
		expect(await askLive('token', ok)).toBe(true);
		expect(sent?.method).toBe('POST');
		expect((sent?.headers as Record<string, string>)['x-csrf-token']).toBe('token');
		expect(JSON.parse(String(sent?.body))).toEqual({ live: true });
		expect(await askLive('token', (async () => { throw new Error('offline'); }) as unknown as typeof fetch)).toBe(false);
	});
});
