import { describe, expect, test } from 'bun:test';
import { feedSources, forgetFound, groupByDay, isPicture, likeSeeds, likeTitle, localDay, rangeStart, recentFeed, recentSaves, similarBlocks, sortFeed, timeLabel, type FeedItem } from '../src/lib/table-feed';
import { linkKey, mergeBlocks, placedKeys, placedTest, type Block } from '../src/lib/tables';

const NY = 'America/New_York';
const now = new Date('2026-11-28T20:30:00Z'); // 3:30 pm in New York
const item = (url: string, at: string, source: FeedItem['source'] = 'post'): FeedItem => ({ at, source, block: { kind: source === 'post' ? 'post' : 'link', url, title: url } });

describe('the feed groups by the reader’s days', () => {
	test('a group for each day, newest first, each day newest first', () => {
		const days = groupByDay([
			item('/a', '2026-11-28T14:00:00Z'), item('/c', '2026-11-27T23:00:00Z', 'arena'), item('/b', '2026-11-28T19:00:00Z', 'readwise'),
			// 03:30 UTC on the 28th is still the evening of the 27th in New York.
			item('/d', '2026-11-28T03:30:00Z', 'raindrop'), item('/e', '2026-11-24T12:00:00Z')
		], now, NY);
		expect(days.map((day) => [day.day, day.label, day.items.map((one) => one.block.url)])).toEqual([
			['2026-11-28', 'Today', ['/b', '/a']],
			['2026-11-27', 'Yesterday', ['/d', '/c']],
			['2026-11-24', 'Tuesday, Nov 24', ['/e']]
		]);
	});

	test('the same thing is listed once, and things without a time are left out', () => {
		expect(sortFeed([item('/a', '2026-11-28T14:00:00Z'), item('/a', '2026-11-27T14:00:00Z'), item('/b', 'someday')]).map((one) => one.at)).toEqual(['2026-11-28T14:00:00Z']);
	});

	test('a range starts at the beginning of its first day, so that day is whole', () => {
		const start = rangeStart(7, now, NY);
		expect(start.toISOString().slice(0, 16)).toBe('2026-11-21T05:00');
		expect(localDay(start, NY)).toBe('2026-11-21');
		expect(localDay(new Date(start.getTime() - 2000), NY)).toBe('2026-11-20');
	});

	test('times read as the reader’s clock', () => {
		expect(timeLabel('2026-11-28T20:05:00Z', NY)).toBe('3:05 pm');
	});
});

describe('reading the feed', () => {
	const answer = (body: unknown, ok = true) => ({ ok, json: async () => body }) as Response;

	test('saves are read a page at a time until all are in', async () => {
		const asked: string[] = [];
		const all = Array.from({ length: 130 }, (_, at) => item(`https://example.com/${at}`, '2026-11-25T10:00:00Z', 'raindrop'));
		const fetcher = (async (url: string) => {
			asked.push(url);
			const offset = Number(new URL(url, 'https://x.test').searchParams.get('offset'));
			return answer({ total: all.length, items: all.slice(offset, offset + 100) });
		}) as unknown as typeof fetch;
		expect((await recentSaves(new Date('2026-11-21T05:00:00Z'), fetcher)).length).toBe(130);
		expect(asked.length).toBe(2);
		expect(asked[0]).toContain('since=2026-11-21T05%3A00%3A00.000Z');
	});

	test('anyone the copy refuses gets an empty feed, not an error', async () => {
		const fetcher = (async () => answer({}, false)) as unknown as typeof fetch;
		const feed = await recentFeed({ saves: true, fetcher })(new Date('2026-11-21T05:00:00Z'));
		expect(feed).toEqual([]);
	});
});

describe('likeness', () => {
	const picture: Block = { kind: 'arena', url: 'https://www.are.na/block/1', title: 'Kettle', icon: '🖼️', image: 'https://images.example/kettle.jpg' };
	const article: Block = { kind: 'post', url: '/2026/11/20/tables/', title: 'On tables', excerpt: 'Boards of things.', icon: '📄', image: '/files/cover.jpg' };

	test('a picture is what leads with its picture', () => {
		expect(isPicture(picture)).toBe(true);
		expect(isPicture({ kind: 'image', image: '/a.jpg' })).toBe(true);
		expect(isPicture(article)).toBe(false);
		expect(isPicture({ kind: 'arena', icon: '🖼️' })).toBe(false);
	});

	test('a picture asks by how it looks, a block by its address and words, a sticky by its words', async () => {
		const asked: { url: string; body: { seeds: unknown[]; limit: number } }[] = [];
		const fetcher = (async (url: string, init: RequestInit) => {
			asked.push({ url, body: JSON.parse(String(init.body)) });
			return { ok: true, json: async () => ({ blocks: [picture] }) } as Response;
		}) as unknown as typeof fetch;
		expect(await similarBlocks([{ block: picture }], 12, fetcher, 'https://site.test')).toEqual([picture]);
		expect(asked[0].url).toBe('/api/sources/alike');
		expect(asked[0].body.seeds).toEqual([{ url: picture.url, words: picture.title, picture: 'https://images.example/kettle.jpg' }]);
		await similarBlocks([{ block: article }, { words: '  Why do kettles whistle?  ' }, { picture: '/media/scan.png' }], 12, fetcher, 'https://site.test');
		expect(asked[1].body).toEqual({
			seeds: [{ url: 'https://site.test/2026/11/20/tables/', words: 'On tables. Boards of things.' }, { words: 'Why do kettles whistle?' }, { picture: 'https://site.test/media/scan.png' }],
			limit: 12
		});
		// Nothing with words or a picture selected: nothing is asked.
		expect(await similarBlocks([{ words: '  ' }], 12, fetcher)).toEqual([]);
		expect(asked).toHaveLength(2);
	});

	test('the looking ends when what was asked for is no longer wanted', async () => {
		const looking = new AbortController();
		let given: AbortSignal | undefined;
		const fetcher = (async (_input: RequestInfo | URL, init: RequestInit) => {
			given = init.signal ?? undefined;
			looking.abort();
			throw new DOMException('Aborted', 'AbortError');
		}) as unknown as typeof fetch;
		expect(await similarBlocks([{ words: 'Kettles' }], 12, fetcher, 'https://site.test', undefined, looking.signal)).toEqual([]);
		expect(given).toBe(looking.signal);
	});

	test('what is found along the way is told as it comes, and the last line is the answer', async () => {
		forgetFound();
		const lines = [{ blocks: [picture] }, { blocks: [article, picture] }, { blocks: [article, picture], done: true }].map((line) => `${JSON.stringify(line)}\n`).join('');
		// Cut mid-line, as the network may cut it.
		const fetcher = (async () => new Response(new ReadableStream({ start(controller) { for (const piece of [lines.slice(0, 40), lines.slice(40)]) controller.enqueue(new TextEncoder().encode(piece)); controller.close(); } }), { headers: { 'content-type': 'application/x-ndjson' } })) as unknown as typeof fetch;
		const parts: Block[][] = [];
		expect(await similarBlocks([{ block: picture }], 12, fetcher, 'https://site.test', (blocks) => parts.push(blocks))).toEqual([article, picture]);
		expect(parts).toEqual([[picture], [article, picture]]);
	});

	test('the same things selected again show what was found before at once, while they are asked about again', async () => {
		forgetFound();
		let answer = [picture];
		const fetcher = (async () => ({ ok: true, headers: new Headers(), json: async () => ({ blocks: answer }) }) as unknown as Response) as unknown as typeof fetch;
		const parts: Block[][] = [];
		expect(await similarBlocks([{ words: 'Kettles' }], 12, fetcher, 'https://site.test', (blocks) => parts.push(blocks))).toEqual([picture]);
		expect(parts).toEqual([]);
		answer = [article, picture];
		expect(await similarBlocks([{ words: 'Kettles' }], 12, fetcher, 'https://site.test', (blocks) => parts.push(blocks))).toEqual([article, picture]);
		expect(parts).toEqual([[picture]]);
		// Asking fails: what was found before stands.
		const failing = (async () => ({ ok: false }) as Response) as unknown as typeof fetch;
		expect(await similarBlocks([{ words: 'Kettles' }], 12, failing, 'https://site.test')).toEqual([article, picture]);
	});

	test('the same thing selected twice is asked about once, and only so many at a time', () => {
		expect(likeSeeds([{ words: 'tea' }, { words: 'tea' }, { block: article }, { block: article }], 'https://site.test')).toHaveLength(2);
		expect(likeSeeds(Array.from({ length: 30 }, (_, at) => ({ words: `note ${at}` })))).toHaveLength(12);
		expect(likeSeeds([{ words: 'x'.repeat(5000) }])[0].words).toHaveLength(2000);
	});

	test('a selected thing is named by its title or its first words', () => {
		expect(likeTitle({ block: article })).toBe('On tables');
		expect(likeTitle({ words: 'Why do\nkettles whistle?' })).toBe('Why do kettles whistle?');
		expect(likeTitle({ words: 'word '.repeat(40) }).length).toBeLessThanOrEqual(60);
		expect(likeTitle({ picture: '/media/scan.png' })).toBe('this picture');
	});
});

describe('the same link from several sources', () => {
	const readwise: Block = { kind: 'link', url: 'https://ethanmarcotte.com/wrote/propellant/?utm_source=rss#top', title: 'Propellant.', meta: 'Readwise · ethanmarcotte.com · 2026-06-30', ref: 'readwise:document:1' };
	const raindrop: Block = { kind: 'raindrop', url: 'http://www.ethanmarcotte.com/wrote/propellant', title: 'Propellant.', meta: 'Raindrop · ethanmarcotte.com · 2026-06-30', image: 'https://img.example/p.jpg', ref: 'raindrop:2' };
	const other: Block = { kind: 'link', url: 'https://example.org/a?b=1', title: 'Other', meta: 'Readwise · example.org' };

	test('addresses are compared without scheme, www, fragment, campaign tags or closing slash', () => {
		expect(linkKey(readwise.url)).toBe('ethanmarcotte.com/wrote/propellant');
		expect(linkKey(raindrop.url)).toBe(linkKey(readwise.url));
		expect(linkKey('https://example.org/a?b=1')).not.toBe(linkKey('https://example.org/a?b=2'));
		expect(linkKey('/2026/11/24/note/')).toBe('/2026/11/24/note');
	});

	test('is one line that names every source, where the first stood', () => {
		const merged = mergeBlocks([readwise, other, raindrop, raindrop]);
		expect(merged.map((block) => block.title)).toEqual(['Propellant.', 'Other']);
		expect(merged[0]).toMatchObject({ meta: 'Readwise, Raindrop · ethanmarcotte.com · 2026-06-30', ref: 'readwise:document:1', image: 'https://img.example/p.jpg' });
	});

	test('pieces of one page stay apart', () => {
		const piece = (image: string): Block => ({ kind: 'image', url: '/wiki/page', title: 'Page', image });
		expect(mergeBlocks([piece('/a.jpg'), piece('/b.jpg'), { kind: 'wiki', url: '/wiki/page', title: 'Page' }])).toHaveLength(3);
	});

	test('the feed lists it once, under both sources', () => {
		const feed = sortFeed([{ at: '2026-11-28T14:00:00Z', source: 'raindrop', block: raindrop }, { at: '2026-11-28T15:00:00Z', source: 'readwise', block: readwise }]);
		expect(feed).toHaveLength(1);
		expect(feedSources(feed[0])).toEqual(['readwise', 'raindrop']);
		expect(feed[0].block.meta).toBe('Readwise, Raindrop · ethanmarcotte.com · 2026-06-30');
	});

	test('one on the table marks the other as there, but not the page a piece came from', () => {
		const there = placedTest(placedKeys(raindrop));
		expect(there(readwise)).toBe(true);
		expect(there(other)).toBe(false);
		const piece: Block = { kind: 'image', url: '/wiki/page', title: 'Page', image: '/a.jpg' };
		expect(placedTest(placedKeys(piece))({ kind: 'wiki', url: '/wiki/page' })).toBe(false);
		expect(placedTest(placedKeys(piece))(piece)).toBe(true);
	});
});
