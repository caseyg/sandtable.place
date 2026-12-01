import { describe, expect, test } from 'bun:test';
import { arena } from '../src/lib/server/sources/plugins/arena';
import { fillThin } from '../src/lib/server/sources/sync';
import { elapsed, stageOf, type LiveProgress, type ProgressFacts } from '../src/lib/live-progress';
import { LiveFill } from '../src/lib/live-fill';
import type { SyncContext } from '../src/lib/server/sources/types';
import type { Block } from '../src/lib/tables';
import { document, memoryIndex } from './helpers/sources';

const NOW = new Date('2026-12-01T22:30:00Z');

function arenaContext(blocks: unknown[]): SyncContext {
	const fetcher = (async (input: RequestInfo | URL) => {
		const url = String(input);
		if (url.includes('/users/someone/contents')) return Response.json({ data: [{ id: 1, type: 'Channel', slug: 'calm', title: 'calm', visibility: 'public', state: 'available', updated_at: '2026-12-01T22:29:58Z', owner: { slug: 'someone' } }], meta: { has_more_pages: false } });
		if (url.includes('/channels/calm/contents')) return Response.json({ data: blocks, meta: { has_more_pages: false } });
		return new Response('no', { status: 404 });
	}) as typeof fetch;
	const link = { source: 'arena', account: 'someone', auth: { token: 't', expires: NOW.getTime() + 86_400_000 }, scope: {}, linked: '' };
	return { env: {}, link, fetcher, now: () => NOW, markdown: (html: string) => html } as unknown as SyncContext;
}

describe('a save Are.na is still making', () => {
	test('is kept at once, named by its address, and marked as still being made', async () => {
		const making = { id: 9, type: 'Link', title: null, visibility: 'public', state: 'processing', created_at: '2026-12-01T22:29:57Z', source: { url: 'https://en.wikipedia.org/wiki/Mark_Weiser' } };
		const failed = { id: 10, type: 'Link', title: 'Broken', visibility: 'public', state: 'failed', created_at: '2026-12-01T22:29:57Z', source: { url: 'https://example.com/broken' } };
		const hidden = { ...making, id: 11, visibility: 'private' };
		const ctx = arenaContext([making, failed, hidden]);
		const first = await arena.sync(ctx, { since: '2026-12-01T22:29:00.000Z', full: '2026-11-30T00:00:00.000Z' });
		const second = await arena.sync(ctx, { since: '2026-12-01T22:29:00.000Z', full: '2026-11-30T00:00:00.000Z', cursor: first.cursor });
		const [record] = second.documents;
		expect(second.documents).toHaveLength(1);
		expect(record.document).toMatchObject({ id: '9', kind: 'link', title: 'en.wikipedia.org/wiki/Mark_Weiser', url: 'https://en.wikipedia.org/wiki/Mark_Weiser', openUrl: 'https://www.are.na/block/9', extra: { making: true } });
	});

	test('once Are.na has finished, it has its title and picture and is no longer marked', async () => {
		const done = { id: 9, type: 'Link', title: 'Mark Weiser - Wikipedia', visibility: 'public', state: 'available', created_at: '2026-12-01T22:29:57Z', source: { url: 'https://en.wikipedia.org/wiki/Mark_Weiser' }, image: { src: 'https://d2w9rnfcy7mm78.cloudfront.net/9/original.png' } };
		const ctx = arenaContext([done]);
		const first = await arena.sync(ctx, { since: '2026-12-01T22:29:00.000Z', full: '2026-11-30T00:00:00.000Z' });
		const { documents: [record] } = await arena.sync(ctx, { since: '2026-12-01T22:29:00.000Z', full: '2026-11-30T00:00:00.000Z', cursor: first.cursor });
		expect(record.document.title).toBe('Mark Weiser - Wikipedia');
		expect(record.document.image).toBe('https://d2w9rnfcy7mm78.cloudfront.net/9/original.png');
		expect(record.document.extra?.making).toBeUndefined();
	});
});

describe('how far a save has got', () => {
	const all = { keeps: true, words: true, pictures: true };
	const facts = (over: Partial<ProgressFacts> = {}): ProgressFacts => ({ making: false, picture: true, pictureTried: true, pictureKept: true, unread: false, wordsEmbedded: true, pictureEmbedded: true, ...over });

	test('walks received, saving a copy, reading the page, embedding text, embedding the picture, done', () => {
		expect(stageOf(facts({ making: true, pictureTried: false, unread: true, wordsEmbedded: false }), all)).toBe('received');
		expect(stageOf(facts({ pictureTried: false, unread: true }), all)).toBe('copying');
		expect(stageOf(facts({ unread: true, wordsEmbedded: false }), all)).toBe('extracting');
		expect(stageOf(facts({ wordsEmbedded: false, pictureEmbedded: false }), all)).toBe('embedding-text');
		expect(stageOf(facts({ pictureEmbedded: false }), all)).toBe('embedding-image');
		expect(stageOf(facts(), all)).toBe('done');
	});

	test('passes over what doesn’t apply: no picture, no bucket, AI features off', () => {
		expect(stageOf(facts({ picture: false, pictureTried: false, pictureEmbedded: false }), all)).toBe('done');
		expect(stageOf(facts({ pictureTried: false, wordsEmbedded: false, pictureEmbedded: false }), { keeps: false, words: false, pictures: false })).toBe('done');
	});

	test('the copy says what it knows of each document, and fills in only those it is asked to', async () => {
		const index = memoryIndex();
		index.upsert([
			document({ id: 'new', source: 'arena', kind: 'link', title: 'en.wikipedia.org/wiki/Calm', url: 'https://en.wikipedia.org/wiki/Calm', image: 'https://img.example/a.png', extra: { making: true }, created: '2026-12-01T22:29:57.000Z' }),
			document({ id: 'old', source: 'arena', kind: 'link', title: 'Old', url: 'https://example.com/old', created: '2026-11-01T00:00:00.000Z' })
		]);
		const [fresh] = index.progressFacts(['arena:new', 'arena:gone']);
		expect(fresh).toEqual({ key: 'arena:new', making: true, picture: true, pictureTried: false, pictureKept: false, unread: true, wordsEmbedded: false, pictureEmbedded: false });
		expect(index.savedSince('2026-12-01T22:27:00.000Z', 10)).toEqual(['arena:new']);
		const read: string[] = [];
		await fillThin(index, async (url) => { read.push(url); return { text: 'Calm technology engages both the center and the periphery of our attention.' }; }, 10, ['arena:new']);
		expect(read).toEqual(['https://en.wikipedia.org/wiki/Calm']);
		expect(index.progressFacts(['arena:new'])[0].unread).toBe(false);
		expect(index.thin(10).map((thin) => thin.key)).toEqual(['arena:old']);
	});

	test('counts seconds, then minutes', () => {
		expect(elapsed(7_400)).toBe('7s');
		expect(elapsed(65_000)).toBe('1m 05s');
	});
});

describe('following what live mode set down', () => {
	const placeholder: Block = { kind: 'arena', url: 'https://www.are.na/block/9', title: 'en.wikipedia.org/wiki/Mark_Weiser', meta: 'Are.na · 2026-12-01', icon: '◼︎' };
	const finished: Block = { ...placeholder, title: 'Mark Weiser - Wikipedia', image: 'https://img.example/weiser.png' };

	function harness(answers: LiveProgress[][]) {
		let clock = 1_000_000;
		const timers: (() => void)[] = [];
		const statuses = new Map<string, string>();
		const blocks = new Map<string, Block>([['shape:a', placeholder]]);
		const asked: string[] = [];
		const fetcher = (async (input: RequestInfo | URL) => {
			asked.push(String(input));
			return Response.json({ items: answers.shift() ?? [] });
		}) as typeof fetch;
		const fill = new LiveFill({
			canvas: () => ({
				setLiveStatus: (id, status) => (status ? statuses.set(id, status.stage) : statuses.delete(id)),
				fillBlock: (id, block, was) => {
					if (blocks.get(id) !== was) return false;
					blocks.set(id, block);
					return true;
				}
			}),
			fetcher, now: () => clock, later: (run) => timers.push(run), cancel: () => undefined
		});
		const tick = async (ms = 1000) => { clock += ms; const run = timers.shift(); run?.(); await new Promise((resolve) => setTimeout(resolve, 0)); };
		return { fill, statuses, blocks, asked, tick, timers };
	}

	test('shows each step, gives the block its title and picture, and lets it go once done', async () => {
		const { fill, statuses, blocks, asked, tick } = harness([
			[{ key: 'arena:9', stage: 'received', block: placeholder }],
			[{ key: 'arena:9', stage: 'embedding-text', block: finished }],
			[{ key: 'arena:9', stage: 'done', block: finished }]
		]);
		fill.follow([{ id: 'shape:a', key: 'arena:9', block: placeholder }]);
		expect(statuses.get('shape:a')).toBe('received');
		await tick();
		expect(asked[0]).toBe('/api/sources?progress=arena%3A9');
		await tick();
		expect(statuses.get('shape:a')).toBe('embedding-text');
		expect(blocks.get('shape:a')).toEqual(finished);
		await tick();
		expect(statuses.get('shape:a')).toBe('done');
		// "Done" shows a moment, then the line goes.
		await tick();
		expect(statuses.has('shape:a')).toBe(false);
		expect(fill.size).toBe(0);
	});

	test('a block someone changed meanwhile keeps their changes', async () => {
		const { fill, blocks, tick } = harness([[{ key: 'arena:9', stage: 'done', block: finished }]]);
		fill.follow([{ id: 'shape:a', key: 'arena:9', block: placeholder }]);
		const theirs = { ...placeholder, title: 'Weiser, renamed by hand' };
		blocks.set('shape:a', theirs);
		await tick();
		expect(blocks.get('shape:a')).toBe(theirs);
	});

	test('stopping takes every line away', () => {
		const { fill, statuses } = harness([]);
		fill.follow([{ id: 'shape:a', key: 'arena:9', block: placeholder }, { id: 'shape:b', block: placeholder }]);
		expect([...statuses.keys()]).toEqual(['shape:a']);
		fill.stop();
		expect(statuses.size).toBe(0);
	});
});
