import { describe, expect, test } from 'bun:test';
import { arenaBlockLead, cachedChannelPieces, cachedPagePieces, keptPagePieces, remotePagePieces, type PieceBucket } from '../src/lib/server/table-pieces';
import { localBackend, sourcesFor } from '../src/lib/server/sources/access';
import { remotePiecesUrl, type Passage } from '../src/lib/table-pieces';
import type { Block } from '../src/lib/tables';
import { document, memoryIndex } from './helpers/sources';

const ESSAY = 'https://example.com/essay';
const TEXT = [
	'# On kettles',
	`A kettle is a small thing that asks for patience, and this first paragraph says so at some length so that it reads as a passage worth keeping on a table. It points to [a history of kettles](https://example.org/history) on the way.`,
	'![A copper kettle](https://images.example/copper.jpg)',
	`The second paragraph goes on about whistles and steam for long enough to be a passage of its own, with nothing to link to at all, only the sound of water coming to the boil in a quiet kitchen in the morning.`,
	`A third paragraph closes the essay by saying what kettles teach about waiting, which is that the watching does not help, and that the whistle comes when it comes, and not a moment before that.`
].join('\n\n');

function saves() {
	const index = memoryIndex();
	index.upsert([
		document({ id: 'essay', title: 'On kettles', url: ESSAY, text: TEXT, private: false }),
		document({ id: 'stub', title: 'A stub', url: 'https://example.com/stub', text: 'Too short to be the page.', private: false }),
		document({ id: 'secret', title: 'A private essay', url: 'https://example.com/secret', text: TEXT, private: true }),
		document({ id: 'channel:calm-analytics', source: 'arena', kind: 'channel', title: 'Calm Analytics', url: 'https://www.are.na/casey-gollan/calm-analytics', private: false }),
		document({ id: '1', source: 'arena', kind: 'image', title: 'A dashboard', url: 'https://www.are.na/block/1', image: 'https://images.example/dash.jpg', places: ['Calm Analytics'], private: false }),
		document({ id: '2', source: 'arena', kind: 'text', title: 'A private note', url: 'https://www.are.na/block/2', text: 'Not for others', places: ['Calm Analytics'], private: true }),
		document({ id: '3', source: 'arena', kind: 'image', title: 'Elsewhere', url: 'https://www.are.na/block/3', places: ['Another channel'], private: false })
	]);
	return localBackend(index);
}

function bucket() {
	const held = new Map<string, string>();
	const store: PieceBucket = {
		get: async (key) => (held.has(key) ? { json: async <T>() => JSON.parse(held.get(key)!) as T } : null),
		put: async (key, value) => void held.set(key, value)
	};
	return { held, store };
}

const quote = (text: string): Block => ({ kind: 'quote', url: ESSAY, title: 'An essay', excerpt: text });

describe('pieces from what the site already holds', () => {
	test('a saved page’s kept text gives its paragraphs, pictures and links, with no request', async () => {
		const owner = sourcesFor(saves(), { owner: true })!;
		const passages: Passage[] = [];
		const pieces = (await cachedPagePieces(ESSAY, owner, passages))!;
		expect(pieces.filter((piece) => piece.kind === 'quote').length).toBe(3);
		expect(pieces.find((piece) => piece.kind === 'image')?.image).toBe('https://images.example/copper.jpg');
		expect(JSON.stringify(passages)).toContain('https://example.org/history');
	});

	test('a stub, or a page that isn’t saved, is left to be read from the page', async () => {
		const owner = sourcesFor(saves(), { owner: true })!;
		expect(await cachedPagePieces('https://example.com/stub', owner)).toBeNull();
		expect(await cachedPagePieces('https://example.com/unknown', owner)).toBeNull();
	});

	test('what is private is Casey’s alone', async () => {
		const backend = saves();
		expect(await cachedPagePieces('https://example.com/secret', sourcesFor(backend, { owner: false })!)).toBeNull();
		expect((await cachedPagePieces('https://example.com/secret', sourcesFor(backend, { owner: true })!))!.length).toBeGreaterThan(0);
		const address = 'https://are.na/casey-gollan/calm-analytics';
		expect((await cachedChannelPieces(address, sourcesFor(backend, { owner: true })!))!.map((block) => block.title).sort()).toEqual(['A dashboard', 'A private note']);
		// Anyone else isn't told where things are kept, so the channel is read from Are.na, which shows them only what is public.
		expect(await cachedChannelPieces(address, sourcesFor(backend, { owner: false })!)).toBeNull();
	});

	test('a channel the site doesn’t keep is left to Are.na', async () => {
		expect(await cachedChannelPieces('https://www.are.na/someone/else', sourcesFor(saves(), { owner: true })!)).toBeNull();
	});
});

describe('a page is asked for only when nothing is kept', () => {
	test('saves first, and the page is never asked', async () => {
		let asked = 0;
		const { held, store } = bucket();
		const answer = await keptPagePieces(ESSAY, { sources: sourcesFor(saves(), { owner: true }), bucket: store, read: async () => { asked++; return []; } });
		expect(answer.from).toBe('saves');
		expect(asked).toBe(0);
		// Casey's saves are never copied out into the bucket.
		expect(held.size).toBe(0);
	});

	test('a page read once is kept, and not asked for again until its time is up', async () => {
		let asked = 0;
		const { store } = bucket();
		const read = async (passages: Passage[]) => { asked++; passages.push({ text: 'A passage', links: [] } as unknown as Passage); return [quote(`Read ${asked}`)]; };
		const first = await keptPagePieces(ESSAY, { bucket: store, read, now: 0 });
		const second = await keptPagePieces(ESSAY, { bucket: store, read, now: 86_400_000 });
		expect([first.from, second.from, asked]).toEqual(['page', 'kept', 1]);
		expect(second.pieces[0].excerpt).toBe('Read 1');
		expect(second.passages.length).toBe(1);
		const later = await keptPagePieces(ESSAY, { bucket: store, read, now: 40 * 86_400_000 });
		expect([later.from, asked, later.pieces[0].excerpt]).toEqual(['page', 2, 'Read 2']);
	});

	test('an old read is still used when the page can’t be reached, and nothing empty is kept', async () => {
		const { held, store } = bucket();
		await keptPagePieces(ESSAY, { bucket: store, read: async () => [quote('Kept')], now: 0 });
		const failed = await keptPagePieces(ESSAY, { bucket: store, read: async () => { throw new Error('down'); }, now: 40 * 86_400_000 });
		expect([failed.from, failed.pieces[0].excerpt]).toEqual(['kept', 'Kept']);
		const other = 'https://example.com/empty';
		expect((await keptPagePieces(other, { bucket: store, read: async () => [] })).pieces).toEqual([]);
		expect(held.size).toBe(1);
		await expect(keptPagePieces(other, { bucket: store, read: async () => { throw new Error('down'); } })).rejects.toThrow('down');
	});
});

describe('pieces of an Are.na block', () => {
	const LINK = 'https://www.are.na/block/41';
	const NOTE = 'https://www.are.na/block/42';
	const WORDS = 'A note kept on Are.na that runs long enough to be a passage of its own, about how a table is a place to set things side by side and see what they say to each other.';
	const kept = () => {
		const index = memoryIndex();
		index.upsert([
			document({ id: '41', source: 'arena', kind: 'link', title: 'On kettles', url: ESSAY, openUrl: LINK, private: false }),
			document({ id: '42', source: 'arena', kind: 'text', title: 'A note', url: NOTE, text: WORDS, private: false }),
			document({ id: '43', source: 'arena', kind: 'image', title: 'A picture', url: 'https://www.are.na/block/43', private: false })
		]);
		return sourcesFor(localBackend(index), { owner: true })!;
	};
	const never = { env: {}, fetcher: (async () => { throw new Error('asked Are.na'); }) as unknown as typeof fetch };
	const arena = (block: object) => ({ env: {}, fetcher: (async () => Response.json(block)) as unknown as typeof fetch });

	test('a block’s address is one whose pieces can be asked for', () => {
		expect(remotePiecesUrl({ kind: 'arena', url: LINK })).toBe(LINK);
		expect(remotePiecesUrl({ kind: 'arena', url: 'https://www.are.na/about' })).toBeNull();
	});

	test('a kept link block leads to the page it saved, and a kept text block to its own words, with no request', async () => {
		expect(await arenaBlockLead(LINK, { sources: kept(), deps: never })).toEqual({ page: ESSAY });
		const note = await arenaBlockLead(NOTE, { sources: kept(), deps: never });
		expect(note.pieces?.map((piece) => piece.kind)).toEqual(['quote']);
		expect(note.pieces?.[0].excerpt).toContain('side by side');
		expect(await arenaBlockLead('https://www.are.na/block/43', { sources: kept(), deps: never })).toEqual({});
	});

	test('a block the site doesn’t keep is asked of Are.na', async () => {
		expect(await arenaBlockLead('https://www.are.na/block/7', { sources: kept(), deps: arena({ id: 7, type: 'Link', title: 'Elsewhere', source: { url: 'https://example.org/elsewhere' } }) })).toEqual({ page: 'https://example.org/elsewhere' });
		const note = await arenaBlockLead('https://www.are.na/block/8', { deps: arena({ id: 8, type: 'Text', title: 'A note', content: { markdown: WORDS } }) });
		expect(note.pieces?.length).toBe(1);
		expect(await arenaBlockLead('https://www.are.na/block/9', { deps: arena({ id: 9, type: 'Image', title: 'A picture', source: { url: 'https://example.org/picture.jpg' } }) })).toEqual({});
	});
});

describe('a page that refuses to be read', () => {
	test('is an error, not a page with nothing on it', async () => {
		const refused = (async () => new Response('Forbidden', { status: 403, headers: { 'content-type': 'text/html' } })) as unknown as typeof fetch;
		await expect(remotePagePieces('https://journal.example/doi/full/10.1/abc', refused)).rejects.toThrow('403');
	});

	test('while a file that isn’t a page has nothing to take', async () => {
		const file = (async () => new Response('%PDF', { headers: { 'content-type': 'application/pdf' } })) as unknown as typeof fetch;
		expect(await remotePagePieces('https://journal.example/paper.pdf', file)).toEqual([]);
	});
});

describe('an old link saved as plain HTTP', () => {
	test('is read over HTTPS', async () => {
		const asked: string[] = [];
		const fetcher = (async (input: RequestInfo | URL) => {
			asked.push(String(input));
			return new Response('<html><body><article><p>Nothing much.</p></article></body></html>', { headers: { 'content-type': 'text/html' } });
		}) as unknown as typeof fetch;
		await remotePagePieces('http://example.com/2012/old-post', fetcher);
		expect(asked).toEqual(['https://example.com/2012/old-post']);
	});
});
