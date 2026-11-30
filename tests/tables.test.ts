import { describe, expect, test } from 'bun:test';
import { blockKey, blockUrl, nextPlaced, cleanBlock, isPublished, cleanName, emptyTable, linkBlock, summarizeDocument, typedLink, validDocument, validId, BLOCK_SHAPE, type Block, type Table } from '../src/lib/tables';
import { blockFromSearch } from '../src/lib/table-sources';
import { arenaChannelSlug, passageUrl, pickPieces, piecesFrom, piecesPath, quoteLinks, quoteScore, quoteSize, remotePiecesUrl, siftPieces, withLinks, type Passage } from '../src/lib/table-pieces';
import { parseHTML } from 'linkedom';
import { arenaChannelPieces, piecesFromHtml, remotePagePieces, socialPostPieces } from '../src/lib/server/table-pieces';
import { renderSocialSnapshotBody, type SocialSnapshot } from '../src/lib/social-snapshots';
import { connectorPath, straightPath, tableLayout, tableWireframe } from '../src/lib/table-wireframe';
import { listPublishedTables, listTables, readTable, writeTable } from '../src/lib/server/tables';
import { renderContent } from '../src/lib/utils/renderContent';

/** An in-memory stand-in for the R2 bucket's get and put. */
function bucket() {
	const objects = new Map<string, string>();
	return {
		objects,
		async get(key: string) {
			const value = objects.get(key);
			return value === undefined ? null : { json: async () => JSON.parse(value) };
		},
		async put(key: string, value: string) {
			objects.set(key, value);
		}
	} as unknown as R2Bucket & { objects: Map<string, string> };
}

const shape = (id: string, x: number, y: number, props: Record<string, unknown>) => ({ [id]: { id, typeName: 'shape', type: BLOCK_SHAPE, x, y, props } });

describe('tables', () => {
	test('blocks keep only safe links and imagery', () => {
		expect(blockUrl('/library/123')).toBe('/library/123');
		expect(blockUrl('//evil.example/')).toBeNull();
		expect(blockUrl('javascript:alert(1)')).toBeNull();
		expect(cleanBlock({ kind: 'book', url: '/library/1', title: ' Book ', image: 'http://insecure.example/a.jpg' })).toEqual({ kind: 'book', url: '/library/1', title: 'Book', meta: undefined, excerpt: undefined, image: undefined, icon: undefined });
		expect(cleanBlock({ kind: 'nope', url: '/', title: 'x' })).toBeNull();
		expect(cleanBlock({ kind: 'post', url: '/', title: '  ' })).toBeNull();
	});

	test('names are trimmed and ids are plain', () => {
		expect(cleanName('  Reading   room ')).toBe('Reading room');
		expect(cleanName('   ')).toBeNull();
		expect(validId(emptyTable('A').id)).toBe(true);
		expect(validId('../index')).toBe(false);
	});

	test('a pasted link becomes a link block; this site’s pages keep their path', () => {
		expect(linkBlock('tabletop.grantcuster.com')).toMatchObject({ kind: 'link', url: 'https://tabletop.grantcuster.com/', title: 'tabletop.grantcuster.com' });
		expect(linkBlock('https://caseyagollan.com/library/?x=1')).toMatchObject({ kind: 'link', url: '/library/?x=1', icon: '🏠' });
		expect(linkBlock('not a url at all')).toBeNull();
		expect(linkBlock('ftp://example.com')).toBeNull();
	});

	test('a document is summarized in reading order', () => {
		const document = {
			schema: {},
			store: {
				...shape('shape:b', 300, 0, { kind: 'book', url: '/library/2', title: 'Second' }),
				...shape('shape:a', 0, 0, { kind: 'post', url: '/a/', title: 'First' }),
				...shape('shape:c', 0, 400, { kind: 'wiki', url: 'https://cag.wiki/C', title: 'Third' }),
				'shape:note': { id: 'shape:note', typeName: 'shape', type: 'note', x: 0, y: 0, props: {} }
			}
		};
		const summary = summarizeDocument(document);
		expect(summary.count).toBe(3);
		expect(summary.preview.map((block) => block.title)).toEqual(['First', 'Second', 'Third']);
		expect(validDocument(document)).toBe(true);
		expect(validDocument({ store: {} })).toBe(false);
		expect(validDocument({ store: { big: 'x'.repeat(2_000_001) }, schema: {} })).toBe(false);
	});

	test('search results become blocks without repeating their title', () => {
		expect(blockFromSearch({ url: '/https://cag.wiki/Aesthetic+Crisis', excerpt: 'Aesthetic Crisis. Architects <mark>dressed</mark> up', meta: { title: 'Aesthetic Crisis', type: 'wiki' } })).toEqual({
			kind: 'wiki',
			url: 'https://cag.wiki/Aesthetic+Crisis',
			title: 'Aesthetic Crisis',
			meta: 'cag.wiki',
			excerpt: 'Architects dressed up'
		});
		// Wiki pages are indexed at their wiki browser address, with the cag.wiki one kept as `source`.
		expect(blockFromSearch({ url: '/wiki/aesthetic-crisis', excerpt: 'Architects', meta: { title: 'Aesthetic Crisis', type: 'wiki', source: 'https://cag.wiki/aesthetic-crisis' } })).toMatchObject({ kind: 'wiki', url: 'https://cag.wiki/aesthetic-crisis' });
		expect(blockFromSearch({ url: '/https://www.are.na/block/2092617', excerpt: 'Light Phone 2. A phone', meta: { title: 'Light Phone 2', type: 'arena', kind: 'image', detail: 'Image · indiegogo.com', image: 'https://images.are.na/a.jpg' } })).toEqual({
			kind: 'arena',
			url: 'https://www.are.na/block/2092617',
			title: 'Light Phone 2',
			meta: 'Image · indiegogo.com',
			excerpt: 'A phone',
			image: 'https://images.are.na/a.jpg',
			icon: '🖼️'
		});
		expect(cleanBlock({ kind: 'arena', url: 'https://www.are.na/block/1', title: 'x' })).toMatchObject({ kind: 'arena' });
		expect(blockFromSearch({ url: '/library/1', excerpt: '', meta: { title: 'Book', type: 'book', author: 'Hyde, Lewis', year: '2010', image: '/library/img/1.jpg' } })).toMatchObject({ kind: 'book', meta: 'Hyde, Lewis · 2010', image: '/library/img/1.jpg' });
		expect(blockFromSearch({ url: '/2026/11/14/x/', excerpt: 'Hello', meta: { title: 'Note', type: 'note', date: '2026-11-14T12:00:00Z' } })).toMatchObject({ kind: 'post', meta: 'note · 2026-11-14', icon: '📝' });
	});

	test('tables are stored with an index, newest change first', async () => {
		const store = bucket();
		const first = { ...emptyTable('First', 'aaaa1111', '2026-11-01T00:00:00.000Z') };
		const second = { ...emptyTable('Second', 'bbbb2222', '2026-11-02T00:00:00.000Z') };
		await writeTable(store, first);
		await writeTable(store, second);
		expect((await listTables(store)).map((table) => table.name)).toEqual(['Second', 'First']);
		await writeTable(store, { ...first, name: 'Renamed', updated: '2026-11-03T00:00:00.000Z' });
		const list = await listTables(store);
		expect(list.map((table) => table.name)).toEqual(['Renamed', 'Second']);
		expect('document' in list[0]).toBe(false);
		expect((await readTable(store, 'aaaa1111'))?.name).toBe('Renamed');
		expect(await readTable(store, '../x')).toBeNull();
		expect(await listTables(undefined)).toEqual([]);
	});

	test('new tables are drafts that only the owner lists; older tables stay public', async () => {
		const store = bucket();
		const draft = emptyTable('Draft', 'cccc3333', '2026-11-01T00:00:00.000Z');
		const { published: _published, ...older } = emptyTable('Older', 'dddd4444', '2026-11-02T00:00:00.000Z');
		const shown = { ...emptyTable('Shown', 'eeee5555', '2026-11-03T00:00:00.000Z'), published: true };
		expect(isPublished(draft)).toBe(false);
		expect(isPublished(older as Table)).toBe(true);
		for (const table of [draft, older as Table, shown]) await writeTable(store, table);
		expect((await listPublishedTables(store)).map((table) => table.name)).toEqual(['Shown', 'Older']);
		expect((await listTables(store)).map((table) => table.name)).toEqual(['Shown', 'Older', 'Draft']);
	});

	test('a bare table link in a post becomes a framed table, with its link kept', () => {
		const html = renderContent('Look:\n\nhttps://caseyagollan.com/tables/abcd1234\n\n[a table](https://caseyagollan.com/tables/abcd1234)');
		expect(html).toContain('<iframe src="https://caseyagollan.com/tables/abcd1234/embed"');
		expect(html).toContain('<a href="https://caseyagollan.com/tables/abcd1234">Open the table</a>');
		// A labelled link stays a link.
		expect(html).toContain('>a table</a>');
		expect(html.match(/<iframe/g)).toHaveLength(1);
		// Frames from elsewhere on the site, or other hosts, are dropped.
		expect(renderContent('<iframe src="https://caseyagollan.com/account"></iframe>', 'html')).not.toContain('iframe');
		expect(renderContent('<iframe src="https://evil.example/tables/abcd1234/embed"></iframe>', 'html')).not.toContain('iframe');
	});
});

describe('table pieces', () => {
	test('reads pieces from posts and wiki pages, not books or links', () => {
		expect(piecesPath({ kind: 'post', url: '/2026/11/14/changelog' })).toBe('/2026/11/14/changelog');
		expect(piecesPath({ kind: 'quote', url: '/2026/11/14/changelog#:~:text=Hello' })).toBe('/2026/11/14/changelog');
		expect(piecesPath({ kind: 'book', url: '/library/1' })).toBeNull();
		expect(piecesPath({ kind: 'link', url: 'https://example.com/' })).toBeNull();
		expect(piecesPath({ kind: 'wiki', url: 'https://cag.wiki/A' }, () => '/wiki/a')).toBe('/wiki/a');
		expect(piecesPath({ kind: 'post', url: 'https://bsky.app/profile/a/post/b' })).toBeNull();
	});

	test('links a passage by its first words', () => {
		expect(passageUrl('/a', '  The quick-brown fox jumps over the lazy dog and keeps going ')).toBe('/a#:~:text=The%20quick%2Dbrown%20fox%20jumps%20over%20the%20lazy%20dog');
	});

	test('sizes quotes to their words', () => {
		expect(quoteSize('short').h).toBe(140);
		expect(quoteSize('x'.repeat(2000)).h).toBe(460);
	});

	test('sizes quotes in whole steps of the dot grid', () => {
		for (let length = 1; length < 800; length += 37) expect(quoteSize('x'.repeat(length)).h % 20).toBe(0);
	});

	test('tells pictures from the same page apart', () => {
		expect(blockKey({ url: '/a', image: '/1.jpg' })).not.toBe(blockKey({ url: '/a', image: '/2.jpg' }));
		expect(blockKey({ url: '/a' })).toBe('/a');
		expect(cleanBlock({ kind: 'quote', url: '/a#:~:text=x', title: 'A', excerpt: 'Words' })).toMatchObject({ kind: 'quote' });
	});
});

describe('table pictures', () => {
	const doc = (records: Record<string, unknown>[]) => ({ schema: {}, store: Object.fromEntries(records.map((r) => [r.id as string, r])) });
	const block = (id: string, x: number, y: number) => ({ id, typeName: 'shape', type: 'site-block', parentId: 'page:page', x, y, props: { w: 240, h: 240, kind: 'post', url: '/', title: 'A' } });

	test('lays out blocks, notes and frames where they sit, with children inside frames', () => {
		const { boxes } = tableLayout(doc([block('shape:a', 0, 0), { id: 'shape:f', typeName: 'shape', type: 'frame', x: 500, y: 0, props: { w: 400, h: 300 } }, { id: 'shape:n', typeName: 'shape', type: 'note', parentId: 'shape:f', x: 10, y: 20, props: { scale: 1 } }, { id: 'shape:d', typeName: 'shape', type: 'draw', x: 0, y: 0, props: {} }]));
		expect(boxes.map((b) => [b.id, b.x, b.y, b.w, b.h, !!b.frame])).toEqual([
			['shape:a', 0, 0, 240, 240, false],
			['shape:f', 500, 0, 400, 300, true],
			['shape:n', 510, 20, 200, 200, false]
		]);
	});

	test('joins bound arrows from the facing sides of their boxes', () => {
		const layout = tableLayout(doc([
			block('shape:a', 0, 0),
			block('shape:b', 600, 0),
			{ id: 'shape:arrow', typeName: 'shape', type: 'arrow', x: 0, y: 0, props: { start: { x: 0, y: 0 }, end: { x: 10, y: 10 } } },
			{ id: 'binding:1', typeName: 'binding', type: 'arrow', fromId: 'shape:arrow', toId: 'shape:a', props: { terminal: 'start' } },
			{ id: 'binding:2', typeName: 'binding', type: 'arrow', fromId: 'shape:arrow', toId: 'shape:b', props: { terminal: 'end' } }
		]));
		expect(layout.connectors).toHaveLength(1);
		expect(connectorPath(layout.connectors[0])).toMatch(/^M240 120C.* 600 120$/);
		// As the loading stand-in draws it, the way tldraw does: straight between the facing edges.
		expect(straightPath(layout.connectors[0])).toBe('M240 120L600 120');
	});

	test('a tight picture is framed by the table itself, for the loading stand-in', () => {
		const svg = tableWireframe(doc([block('shape:a', 0, 0), block('shape:b', 600, 400)]), { tight: true })!;
		expect(svg).toContain('viewBox="0 0 840 640"');
	});

	test('draws nothing for an empty table, and an inert SVG otherwise', () => {
		expect(tableWireframe(null)).toBeNull();
		expect(tableWireframe(doc([]))).toBeNull();
		const svg = tableWireframe(doc([block('shape:a', 0, 0)]))!;
		expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true);
		expect(svg).not.toMatch(/<text|<image|<foreignObject|<script|href/);
	});
});

describe('pieces of other sites', () => {
	test('links, Raindrop and Are.na blocks read their page; this site and other kinds do not', () => {
		expect(remotePiecesUrl({ kind: 'link', url: 'https://example.com/a#b' })).toBe('https://example.com/a');
		expect(remotePiecesUrl({ kind: 'raindrop', url: 'https://example.com/a' })).toBe('https://example.com/a');
		expect(remotePiecesUrl({ kind: 'quote', url: 'https://example.com/a#:~:text=x' })).toBe('https://example.com/a');
		expect(remotePiecesUrl({ kind: 'link', url: '/library' })).toBeNull();
		expect(remotePiecesUrl({ kind: 'link', url: 'https://caseyagollan.com/x' })).toBeNull();
		expect(remotePiecesUrl({ kind: 'book', url: 'https://example.com/a' })).toBeNull();
		expect(remotePiecesUrl({ kind: 'link', url: 'javascript:alert(1)' })).toBeNull();
	});

	test('defuddle keeps the article: its paragraphs and pictures, with whole addresses', () => {
		const html = `<html><head><title>An essay</title></head><body><nav><p>Home · About · Subscribe to the newsletter for more</p></nav><article><h1>An essay</h1>
			<p>The first paragraph of the essay is long enough to be a piece of its own on a table.</p>
			<figure><img src="/img/one.jpg" width="800" alt=""><figcaption>A caption for the picture</figcaption></figure>
			<p>A second paragraph, also long enough to stand by itself next to the first.</p></article></body></html>`;
		const pieces = piecesFromHtml(html, 'https://example.com/essay#top');
		expect(pieces.map((p) => p.kind)).toEqual(['quote', 'image', 'quote']);
		expect(pieces[0]).toMatchObject({ title: 'An essay', url: expect.stringMatching(/^https:\/\/example\.com\/essay#:~:text=The%20first/) });
		expect(pieces[1]).toMatchObject({ image: 'https://example.com/img/one.jpg', title: 'A caption for the picture' });
		expect(pieces.some((p) => p.excerpt?.includes('Subscribe'))).toBe(false);
	});
});

describe('a social post’s links as pieces', () => {
	const quote: SocialSnapshot = { version: 1, url: 'https://bsky.app/profile/quoted.example/post/3abc', platform: 'bluesky', author: { name: 'Quoted Person', handle: '@quoted.example', url: 'https://bsky.app/profile/quoted.example' }, published: '2026-11-01T12:00:00Z', fetchedAt: '2026-11-02T12:00:00Z', html: '<p>The quoted words, with <a href="https://example.org/inner">a link of their own</a>.</p>', images: [] };
	const liked: SocialSnapshot = {
		version: 1, url: 'https://bsky.app/profile/octothorp.es/post/3xyz', platform: 'bluesky', author: { name: 'Octothorpes Protocol', handle: '@octothorp.es', url: 'https://bsky.app/profile/octothorp.es' }, published: '2026-11-19T12:00:00Z', fetchedAt: '2026-11-20T12:00:00Z',
		html: '<p>beware of Brain Meth and aspire to Brain Coffee <a href="https://www.mmmx.cloud/brain-meth">www.mmmx.cloud/brain-meth</a> vs <a href="https://www.mmmx.cloud/brain-coffee">www.mmmx.cloud/brain-coffee</a> says <a href="https://bsky.app/profile/did:plc:abc">@someone.example</a> <a href="https://bsky.app/hashtag/brains">#brains</a> in <a href="https://example.com/essay">an essay</a> and <a href="https://bsky.app/profile/quoted.example/post/3abc">bsky.app/profile/quoted…</a></p>',
		preview: { url: 'https://www.mmmx.cloud/brain-meth', title: 'Brain Meth', description: 'Brain Meth is distinct from [[Brain Crack]] because it is productive.', image: `https://caseyagollan.com/media/social/${'a'.repeat(64)}.jpg` },
		images: [{ src: `https://caseyagollan.com/media/social/${'b'.repeat(64)}.jpg`, alt: 'A picture' }],
		quote
	};

	test('a liked post’s page lists the post, then its links, link card and quoted post', () => {
		const { document } = parseHTML(`<html><body><article class="h-entry post"><div class="social-card"><article class="social-post"><div class="main">
			<div class="meta"><a class="author" href="https://bsky.app/profile/octothorp.es"><strong class="name">Octothorpes Protocol</strong><span class="handle">@octothorp.es</span></a><a class="time" href="${liked.url}">10d</a></div>
			<div class="body"><div class="social-card-scope">${renderSocialSnapshotBody(liked)}</div></div></div></article></div><div class="e-content"></div></article></body></html>`);
		const pieces = piecesFrom(document as unknown as Document, '/2026/11/19/liked/', 'https://caseyagollan.com');
		expect(pieces.map((piece) => `${piece.kind} ${piece.title}`)).toEqual(['post Octothorpes Protocol', 'link Brain Meth', 'link mmmx.cloud/brain-coffee', 'link an essay', 'post Quoted Person', 'link a link of their own']);
		// The link in the words and the link card are one piece, drawn as the card.
		expect(pieces[1]).toMatchObject({ url: 'https://www.mmmx.cloud/brain-meth', meta: 'mmmx.cloud', excerpt: expect.stringMatching(/^Brain Meth is distinct/), image: `/media/social/${'a'.repeat(64)}.jpg` });
		expect(pieces[2]).toMatchObject({ url: 'https://www.mmmx.cloud/brain-coffee', image: expect.stringContaining('/api/screenshot?url=') });
		expect(pieces[4]).toMatchObject({ url: quote.url, meta: '@quoted.example', icon: '🦋', excerpt: expect.stringMatching(/^The quoted words/) });
	});

	test('one of the site’s own notes lists its links after its words', () => {
		const { document } = parseHTML(`<html><body><article class="h-entry post"><div class="social-card"><article class="social-post"><div class="main"><span class="name">Casey</span><div class="body"><div class="social-card-scope"><div class="e-content">
			<p>A note long enough to be a passage, which points at <a href="https://example.com/thing?utm_source=x">a thing worth reading</a> and <a href="/wiki/gardens">the wiki</a>.</p></div>
			<a class="social-link-preview" href="https://example.com/thing"><span class="social-link-preview-text"><span class="social-link-preview-site">example.com</span><strong>The Thing</strong></span></a></div></div></div></article></div></article></body></html>`);
		const pieces = piecesFrom(document as unknown as Document, '/2026/11/17/a/', 'https://caseyagollan.com');
		expect(pieces.map((piece) => `${piece.kind} ${piece.title}`)).toEqual(['quote /2026/11/17/a/', 'link The Thing', 'link the wiki']);
		expect(pieces[2]).toMatchObject({ url: '/wiki/gardens', icon: '🏠' });
	});

	test('a Bluesky or Mastodon post on a table is read from its network, not its page', async () => {
		expect(remotePiecesUrl({ kind: 'post', url: 'https://bsky.app/profile/octothorp.es/post/3xyz' })).toBe('https://bsky.app/profile/octothorp.es/post/3xyz');
		const asked: string[] = [];
		const read = async (url: string) => { asked.push(url); return liked; };
		const never = (async () => { throw new Error('The page should not be fetched'); }) as unknown as typeof fetch;
		const pieces = await remotePagePieces('https://bsky.app/profile/octothorp.es/post/3xyz', never, read);
		expect(asked).toEqual(['https://bsky.app/profile/octothorp.es/post/3xyz']);
		expect(pieces.map((piece) => piece.title)).toEqual(['Brain Meth', 'mmmx.cloud/brain-coffee', 'an essay', 'Quoted Person', 'a link of their own']);
		await remotePagePieces('https://mastodon.social/@someone/112233445566', never, read);
		expect(asked[1]).toBe('https://mastodon.social/@someone/112233445566');
		expect(socialPostPieces({ ...quote, html: '<p>No links here.</p>' })).toEqual([]);
	});
});

describe('a clipping’s links as pieces', () => {
	const html = `<html><head><title>Discomfort with Gold OA</title></head><body><article><h1>Discomfort with Gold OA</h1>
		<p id="one">If you are someone like me, who keeps an eye on open access, you noticed that the University of California and Elsevier <a href="https://example.edu/uc-elsevier">announced a pretty big deal</a>, though not a Big Deal<sup><a href="https://example.com/essay#fn1">1</a></sup>. It is a <a href="/glossary/transformative">transformative agreement</a>, as <a href="#later">argued below</a> and <a href="mailto:a@example.com">by mail</a>.</p>
		<p>A second paragraph with no links in it at all, long enough to be a passage of its own.</p></article></body></html>`;

	test('a page’s passages keep the links in their words, for the quotes cut from them', () => {
		const passages: Passage[] = [];
		const pieces = piecesFromHtml(html, 'https://example.com/essay', passages);
		expect(pieces.map((piece) => piece.kind)).toEqual(['quote', 'quote']);
		expect(passages).toHaveLength(1);
		// Other pages only: not the footnote mark, the place further down this page, or the mail address.
		expect(quoteLinks(pieces[0], passages)).toEqual([
			{ kind: 'link', url: 'https://example.edu/uc-elsevier', title: 'announced a pretty big deal', meta: 'example.edu', image: expect.stringContaining('/api/screenshot?url=') },
			{ kind: 'link', url: 'https://example.com/glossary/transformative', title: 'transformative agreement', meta: 'example.com', image: expect.stringContaining('/api/screenshot?url=') }
		]);
		expect(quoteLinks(pieces[1], passages)).toEqual([]);
		// Without being asked for them, a page is read as before.
		expect(piecesFromHtml(html, 'https://example.com/essay')).toEqual(pieces);
	});

	test('a clipping cut down to some of its passage keeps only the links it still shows', () => {
		const passages: Passage[] = [];
		piecesFromHtml(html, 'https://example.com/essay', passages);
		const cut = (excerpt: string) => quoteLinks({ url: 'https://example.com/essay#:~:text=other', excerpt }, passages).map((link) => link.title);
		expect(cut('you noticed that the University of California and Elsevier announced a pretty big deal, though')).toEqual(['announced a pretty big deal']);
		expect(cut('who keeps an eye on open access, you noticed')).toEqual([]);
		expect(cut('Words from some other page entirely.')).toEqual([]);
	});

	test('one of the site’s own pages lists its links as site paths', () => {
		const { document } = parseHTML(`<html><body><article><h1>Gardens</h1><div class="wiki-body"><p>A paragraph about gardens, which leans on <a href="/wiki/commons">the commons</a> and <a href="https://example.org/a">a page elsewhere</a>.</p></div></article></body></html>`);
		const passages: Passage[] = [];
		const pieces = piecesFrom(document as unknown as Document, '/wiki/gardens', 'https://caseyagollan.com', passages);
		expect(quoteLinks(pieces[0], passages).map((link) => `${link.icon ?? ''} ${link.url}`)).toEqual(['🏠 /wiki/commons', ' https://example.org/a']);
	});
});

describe('an Are.na channel’s blocks as pieces', () => {
	test('a channel’s address and a block’s are read for pieces; any other are.na page is not', () => {
		expect(arenaChannelSlug('https://www.are.na/casey-gollan/calm-analytics')).toBe('calm-analytics');
		expect(arenaChannelSlug('https://are.na/someone-else/a-channel/')).toBe('a-channel');
		expect(arenaChannelSlug('https://www.are.na/block/2247255')).toBeNull();
		expect(arenaChannelSlug('https://www.are.na/casey-gollan')).toBeNull();
		expect(arenaChannelSlug('https://example.com/casey-gollan/calm-analytics')).toBeNull();
		expect(remotePiecesUrl({ kind: 'arena', url: 'https://www.are.na/casey-gollan/calm-analytics#x' })).toBe('https://www.are.na/casey-gollan/calm-analytics');
		expect(remotePiecesUrl({ kind: 'arena', url: 'https://www.are.na/block/2247255' })).toBe('https://www.are.na/block/2247255');
		expect(remotePiecesUrl({ kind: 'arena', url: 'https://www.are.na/casey-gollan' })).toBeNull();
	});

	test('its blocks come from Are.na in the channel’s order, private ones marked, and only with the token', async () => {
		const asked: { url: string; authorization: string | null }[] = [];
		const item = (id: number, type: string, more: Record<string, unknown> = {}) => ({ id, type, title: `Block ${id}`, visibility: 'public', created_at: '2026-11-01T00:00:00Z', ...more });
		const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
			const url = String(input);
			asked.push({ url, authorization: new Headers(init?.headers).get('authorization') });
			if (/\/channels\/calm-analytics$/.test(url)) return Response.json({ id: 9, type: 'Channel', slug: 'calm-analytics', title: 'Calm Analytics', visibility: 'public', owner: { slug: 'casey-gollan' }, counts: { contents: 3 } });
			return Response.json({
				data: [
					item(1, 'Link', { source: { url: 'https://spoonbill.io', provider: { name: 'spoonbill.io' } }, image: { src: 'https://images.are.na/1.jpg' } }),
					item(2, 'Text', { content: { plain: 'Words kept in a text block.' }, visibility: 'private' }),
					item(3, 'Channel', { slug: 'inner', owner: { slug: 'casey-gollan' }, counts: { contents: 4 } })
				],
				meta: { total_count: 3, has_more_pages: false }
			});
		}) as typeof fetch;
		const pieces = await arenaChannelPieces('https://www.are.na/casey-gollan/calm-analytics', { env: { ARENA_PAT: 'token' }, fetcher });
		expect(pieces.map((piece) => `${piece.kind} ${piece.url} ${piece.meta}`)).toEqual([
			'arena https://www.are.na/block/1 Link · spoonbill.io',
			'arena https://www.are.na/block/2 Private · Text',
			'arena https://www.are.na/casey-gollan/inner Channel · 4 blocks'
		]);
		expect(pieces[0].image).toBe('https://images.are.na/1.jpg');
		expect(asked.every((one) => one.authorization === 'Bearer token')).toBe(true);
		asked.length = 0;
		await arenaChannelPieces('https://www.are.na/casey-gollan/calm-analytics', { env: {}, fetcher });
		expect(asked.length).toBeGreaterThan(0);
		expect(asked.every((one) => one.authorization === null)).toBe(true);
	});
});

describe('pulling pieces from the chat', () => {
	const quote = (excerpt: string) => ({ kind: 'quote' as const, url: `/p#${excerpt.length}`, title: 'Page', excerpt });
	const image = (n: number, title = 'Page') => ({ kind: 'image' as const, url: '/p', title, image: `/i/${n}.jpg` });

	test('a post page drawn as a social card around its words is read as the page, with its photos', () => {
		const { document } = parseHTML(`<html><body><article class="h-entry post"><span class="p-author h-card"><img class="u-photo" src="/author-avatar.webp" width="64"></span>
			<div class="media"><figure><img class="u-photo" src="https://files.caseyagollan.com/a.jpg" alt="An open book"></figure></div>
			<div class="social-card"><article class="social-post"><div class="main"><span class="name">Casey</span><div class="body"><div class="e-content">
			<p>I re-built this site on IndieWeb protocols, and it is now simple to look after.</p></div></div></div></article></div>
			<article class="social-post"><span class="name">Someone</span><div class="body">A reply somebody wrote back to the post.</div><a class="time" href="https://bsky.app/x">1d</a></article></article></body></html>`);
		const pieces = piecesFrom(document as unknown as Document, '/2026/11/17/a/', 'https://caseyagollan.com');
		expect(pieces.map((piece) => piece.kind)).toEqual(['image', 'quote', 'post']);
		expect(pieces[0]).toMatchObject({ image: 'https://files.caseyagollan.com/a.jpg', title: 'An open book' });
		expect(pieces[1].excerpt).toStartWith('I re-built this site');
		expect(pieces[2]).toMatchObject({ title: 'Someone', icon: '🦋' });
	});

	test('takes the first pictures and the most quotable passages, in the page’s order', () => {
		const pieces = [
			image(1), quote('Short.'), quote('A passage of a few sentences that stands on its own. It says something worth keeping on a table.'),
			image(2), quote('and then it goes on, https://example.com/a link-heavy line that leans on what came before it'),
			quote('“The quoted words are the best of all,” somebody said once, in a talk worth remembering.'), image(3), image(4), image(5)
		];
		const { picked, more } = pickPieces(pieces);
		expect(picked.map((piece) => piece.image ?? piece.excerpt?.slice(0, 12))).toEqual(['/i/1.jpg', 'A passage of', '/i/2.jpg', 'and then it ', '“The quoted ', '/i/3.jpg', '/i/4.jpg']);
		expect(more).toEqual({ images: 1, quotes: 1 });
		expect(quoteScore('“The quoted words are the best of all,” somebody said.')).toBeGreaterThan(quoteScore('and then, https://example.com'));
	});

	test('pictures only, quotes only, a limit, or particular words', () => {
		const pieces = [image(1, 'A kitchen at night'), image(2), quote('The night kitchen was a place to talk late about making things.'), quote('Something else entirely, long enough to count as a passage.')];
		expect(pickPieces(pieces, { quotes: false }).picked.every((piece) => piece.kind === 'image')).toBe(true);
		expect(pickPieces(pieces, { images: false }).picked.every((piece) => piece.kind === 'quote')).toBe(true);
		expect(pickPieces(pieces, { limit: 1 }).picked).toHaveLength(2);
		expect(pickPieces(pieces, { match: ['night'] }).picked.map((piece) => piece.kind)).toEqual(['image', 'quote']);
	});
});

describe('an address typed in the search box', () => {
	test('is told from words to search for', () => {
		for (const link of ['https://example.com', 'http://example.com/a?b=1', 'example.com', 'tabletop.grantcuster.com/notes', ' are.na/casey-gollan/tables '])
			expect(typedLink(link)).toBe(true);
		for (const words of ['', 'meme', 'meme generator', 'john cage', 'v2.', '.com', 'https://', 'mailto:someone@example.com', 'example.com and more'])
			expect(typedLink(words)).toBe(false);
	});
});

describe('going to a block on the table', () => {
	const spots = [
		{ id: 'a', x: 0, y: 0 },
		{ id: 'b', x: 500, y: 0 },
		{ id: 'c', x: 2000, y: 900 }
	];

	test('goes to the one nearest the middle of the view', () => {
		expect(nextPlaced(spots, undefined, { x: 450, y: 40 })?.id).toBe('b');
		expect(nextPlaced(spots, 'elsewhere', { x: 1900, y: 800 })?.id).toBe('c');
	});

	test('walks through them all when one of them is selected', () => {
		expect(nextPlaced(spots, 'a', { x: 0, y: 0 })?.id).toBe('b');
		expect(nextPlaced(spots, 'b', { x: 0, y: 0 })?.id).toBe('c');
		expect(nextPlaced(spots, 'c', { x: 0, y: 0 })?.id).toBe('a');
	});

	test('the only one is gone to again, and none is nothing', () => {
		expect(nextPlaced([spots[0]], 'a', { x: 9, y: 9 })?.id).toBe('a');
		expect(nextPlaced([], undefined, { x: 0, y: 0 })).toBeUndefined();
	});
});

describe('links under their paragraphs, and the pieces filter', () => {
	const quote = (n: number, excerpt: string): Block => ({ kind: 'quote', url: `/p#:~:text=${n}`, title: 'A page', excerpt });
	const link = (url: string, title: string): Block => ({ kind: 'link', url, title });
	const pieces = [quote(1, 'First, about kettles'), { kind: 'image', url: '/p', title: 'A picture', image: '/a.jpg' } as Block, quote(2, 'Second, about steam')];
	const passages = [{ url: '/p#:~:text=2', text: 'Second, about steam', links: [{ words: 'steam', block: link('https://example.org/steam', 'steam') }, { words: 'about', block: link('https://example.org/about', 'about') }] }];

	test('each passage is followed by the links in it', () => {
		expect(withLinks(pieces, passages).map((piece) => piece.title)).toEqual(['A page', 'A picture', 'A page', 'steam', 'about']);
		expect(withLinks(pieces, [])).toEqual(pieces);
	});

	test('the filter keeps the pieces holding every word typed, in any case', () => {
		const rows = withLinks(pieces, passages).map((block) => ({ block }));
		expect(siftPieces(rows, '  ')).toEqual(rows);
		expect(siftPieces(rows, 'KETTLES').map((row) => row.block.excerpt)).toEqual(['First, about kettles']);
		expect(siftPieces(rows, 'second steam').length).toBe(1);
		expect(siftPieces(rows, 'example.org').map((row) => row.block.title)).toEqual(['steam', 'about']);
		expect(siftPieces(rows, 'nothing here')).toEqual([]);
	});
});
