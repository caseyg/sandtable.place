import { describe, expect, test } from 'bun:test';
import { canRender, namesPdf, PDF_PAGES_ALL, pageRange, pdfName, pdfPageBlock, pdfPages, renderAsk, renderBlock, renderSize, screenshotBlock, screenshotWidth, sizedPicture, isFullScreenshot, isPdfPage, copyWidthFor, PDF_PAGE_COPY, SCREENSHOT_FULL, TOUCH_PIXELS, type RenderAnswer, type DrawPdf, type PdfReader, type PdfStore, type RenderedPage } from '../src/lib/table-render';
import { keepPdfPage, keepPdfPageCopy, keptPdfPage, keptPdfPages, pageNumber, renderAddress, renderKind, renderTarget } from '../src/lib/server/table-render';
import { copyWidth, fullScreenshotCopy, guessPageHeight, jpegSize, screenshotSize, FULL_MAX_HEIGHT, type ScreenshotEnvironment } from '../src/lib/server/screenshot';
import type { TableOp } from '../src/lib/table-agent';

const jpeg = (width: number, height: number) => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc2, 0, 17, 8, height >> 8, height & 255, width >> 8, width & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1, 0xff, 0xd9]);

describe('rendering onto a table', () => {
	test('page ranges: one page, a span, an open end, and never more than twelve at once', () => {
		expect(pageRange(undefined)).toEqual({ from: 1, count: 12 });
		expect(pageRange('3')).toEqual({ from: 3, count: 1 });
		expect(pageRange(7)).toEqual({ from: 7, count: 1 });
		expect(pageRange('13-24')).toEqual({ from: 13, count: 12 });
		expect(pageRange('pages 2 to 4')).toEqual({ from: 2, count: 3 });
		expect(pageRange('5-')).toEqual({ from: 5, count: 12 });
		expect(pageRange('1-400')).toEqual({ from: 1, count: 12 });
		expect(pageRange('all of them')).toEqual({ from: 1, count: 12 });
	});

	test('a rendered picture’s block is exactly as tall as its picture', () => {
		expect(renderSize({ w: 1236, h: 1600 })).toEqual({ w: 320, h: 414 });
		// A landscape slide is set down wider.
		expect(renderSize({ w: 1600, h: 900 })).toEqual({ w: 480, h: 270 });
		expect(renderSize({ w: 1280, h: 5400 }, 480)).toEqual({ w: 480, h: 2025 });
		// An endless page is capped.
		expect(renderSize({ w: 1280, h: 90000 }, 480).h).toBe(8000);
	});

	test('blocks: a page opens the PDF at that page; a screenshot opens its page', () => {
		const page: RenderedPage = { page: 3, src: '/api/tables/render?pdf=x&page=3', w: 1236, h: 1600, pages: 15 };
		expect(pdfPageBlock('https://example.com/a.pdf#page=9', 'A paper', page)).toEqual({ kind: 'image', url: 'https://example.com/a.pdf#page=3', title: 'A paper, page 3', meta: 'Page 3 of 15', image: page.src });
		expect(screenshotBlock('https://www.indieweb.org/Micropub', '')).toMatchObject({ kind: 'image', title: 'Screenshot of indieweb.org', meta: 'Whole page · indieweb.org', image: '/api/screenshot?url=https%3A%2F%2Fwww.indieweb.org%2FMicropub&full=1' });
		expect(pdfName('https://example.com/files/calm_tech-notes.pdf?x=1')).toBe('calm tech notes');
	});

	const reader = (pages: number, opened: string[], drew: number[]): PdfReader => ({
		open: async (address) => { opened.push(address); return { pages, draw: async (page) => { drew.push(page); return { picture: new Blob([jpeg(1236, 1600)]), w: 1236, h: 1600 }; }, close() {} }; }
	});
	const memory = (): PdfStore & { held: Map<number, RenderedPage> } => {
		const held = new Map<number, RenderedPage>();
		return { held, kept: async (page) => held.get(page) ?? null, keep: async (page, _picture, size) => { held.set(page, { page, src: `kept/${page}`, ...size }); return `kept/${page}`; } };
	};

	test('pages are drawn once: kept ones are reused, and the PDF isn’t opened when all are kept', async () => {
		const store = memory(), opened: string[] = [], drew: number[] = [];
		const first = await pdfPages('https://example.com/a.pdf', { from: 1, count: 12 }, store, reader(5, opened, drew));
		expect(first).toMatchObject({ total: 5, drawn: 5 });
		expect(first.pages.map((page) => page.page)).toEqual([1, 2, 3, 4, 5]);
		const again = await pdfPages('https://example.com/a.pdf', { from: 1, count: 12 }, store, reader(5, opened, drew));
		expect(again).toMatchObject({ total: 5, drawn: 0 });
		expect(opened).toHaveLength(1);
		// One page missing: only that one is drawn.
		store.held.delete(4);
		drew.length = 0;
		expect((await pdfPages('https://example.com/a.pdf', { from: 3, count: 3 }, store, reader(5, opened, drew))).drawn).toBe(1);
		expect(drew).toEqual([4]);
		// Past the end: nothing, but the length is known.
		expect(await pdfPages('https://example.com/a.pdf', { from: 9, count: 12 }, memory(), reader(5, opened, drew))).toEqual({ pages: [], total: 5, drawn: 0 });
	});

	test('only public https addresses, and only real page numbers', () => {
		expect(renderAddress('https://arxiv.org/pdf/1706.03762')).toBe('https://arxiv.org/pdf/1706.03762');
		for (const address of ['http://arxiv.org/a.pdf', 'https://localhost/a.pdf', 'https://127.0.0.1/a.pdf', 'https://printer.local/a.pdf', 'https://user:pw@example.com/a.pdf', 'https://example.com:8443/a.pdf', 'file:///etc/passwd', '/a.pdf', 7]) expect(renderAddress(address)).toBeNull();
		expect(pageNumber('3')).toBe(3);
		for (const page of ['0', '-1', '2.5', 'x', '99999']) expect(pageNumber(page)).toBeNull();
	});

	test('a kept page is a JPEG with its size; anything else is refused', async () => {
		const objects = new Map<string, { size: number; customMetadata?: Record<string, string> }>();
		const bucket = { head: async (key: string) => objects.get(key) ?? null, put: async (key: string, body: ArrayBuffer, options: { customMetadata?: Record<string, string> }) => { objects.set(key, { size: body.byteLength, customMetadata: options.customMetadata }); } } as unknown as R2Bucket;
		const address = 'https://example.com/a.pdf';
		expect(await keptPdfPage(bucket, address, 2)).toBeNull();
		const kept = await keepPdfPage(bucket, address, 2, jpeg(1236, 1600).buffer as ArrayBuffer, { w: 1236, h: 1600, pages: 15 });
		expect(kept).toEqual({ page: 2, src: '/api/tables/render?pdf=https%3A%2F%2Fexample.com%2Fa.pdf&page=2', w: 1236, h: 1600, pages: 15 });
		expect(await keptPdfPage(bucket, address, 2)).toEqual(kept);
		expect([...objects.keys()][0]).toMatch(/^renders\/pdf\/[0-9a-f]{32}\/2\.jpg$/);
		expect(keepPdfPage(bucket, address, 3, new TextEncoder().encode('<html>').buffer as ArrayBuffer, { w: 1, h: 1, pages: 15 })).rejects.toThrow('must be a JPEG');
		expect(keepPdfPage(bucket, address, 3, new Uint8Array(2_000_001).buffer, { w: 1, h: 1, pages: 15 })).rejects.toThrow('too large');
	});

	test('an address is a PDF by its name, or by what it sends', async () => {
		const dns = Response.json({ Status: 0, Answer: [{ type: 1, data: '93.184.216.34' }] });
		const sends = (type: string) => (async (input: RequestInfo | URL) => String(input).startsWith('https://cloudflare-dns.com/') ? dns.clone() : new Response('x', { headers: { 'content-type': type, 'content-length': '1' } })) as typeof fetch;
		const never = (async () => { throw new Error('not asked'); }) as unknown as typeof fetch;
		expect(await renderKind('https://example.com/files/Paper.PDF?download=1', never)).toBe('pdf');
		expect(await renderKind('https://arxiv.org/pdf/1706.03762', sends('application/pdf'))).toBe('pdf');
		expect(await renderKind('https://indieweb.org/Micropub', sends('text/html; charset=utf-8'))).toBe('page');
		// Unreachable or unclear: a page, which the screenshot then reports on.
		expect(await renderKind('https://example.com/thing', never)).toBe('page');
	});

	test('a JPEG’s size is read from its frame header', () => {
		expect(jpegSize(jpeg(1280, 5400))).toEqual({ width: 1280, height: 5400 });
		expect(jpegSize(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBeNull();
		expect(jpegSize(new Uint8Array([0xff, 0xd8, 0xff]))).toBeNull();
	});

	test('Screenshot is offered for a block with a page, not for a picture or a quote taken from one', () => {
		expect(canRender({ kind: 'link', url: 'https://indieweb.org/Micropub' })).toBe(true);
		expect(canRender({ kind: 'post', url: '/2026/a-post/' })).toBe(true);
		expect(canRender({ kind: 'image', url: 'https://indieweb.org/Micropub' })).toBe(false);
		expect(canRender({ kind: 'quote', url: '/wiki/calm#:~:text=x' })).toBe(false);
		expect(canRender({ kind: 'link', url: 'http://example.com/' })).toBe(false);
		expect(canRender(undefined)).toBe(false);
	});

	const link = { id: 'b1', x: 100, y: 200, w: 240, h: 120, url: 'https://indieweb.org/Micropub', title: 'Micropub' };
	const table = (ran: TableOp[]) => async (op: TableOp) => { ran.push(op); return op.op === 'add_blocks' ? { added: ['s1'] } : op.op === 'frame' ? { added: [{ id: 'f1' }] } : {}; };

	test('the Screenshot button sets the whole page beside its block and joins them', async () => {
		const ran: TableOp[] = [], asked: string[] = [];
		const ask = async (address: string, title: string): Promise<RenderAnswer> => { asked.push(renderAsk(address, title)); return { kind: 'page', address, title, src: '/api/screenshot?url=x&full=1', w: 1280, h: 5400 }; };
		expect(await renderBlock(table(ran), link, ask, async () => ({}))).toEqual({ ids: ['s1'], left: 0 });
		expect(asked).toEqual(['/api/tables/render?shot=https%3A%2F%2Findieweb.org%2FMicropub&title=Micropub']);
		expect(ran.map((op) => op.op)).toEqual(['add_blocks', 'tidy', 'connect']);
		expect(ran[0]).toMatchObject({ blocks: [{ kind: 'image', url: link.url, title: 'Screenshot of Micropub', image: '/api/screenshot?url=x&full=1' }], sizes: [{ w: 480, h: 2025 }], plain: true, at: { x: 440, y: 200 } });
		expect(ran[2]).toEqual({ op: 'connect', links: [{ from: 'b1', to: 's1' }] });
	});

	test('pressed on a table, the screenshot’s place is set down and joined before the site is asked, and takes its picture after', async () => {
		const ran: string[] = [], said: string[] = [];
		const run = async (op: TableOp) => { ran.push(op.op); if (op.op === 'add_blocks') said.push(`place ${JSON.stringify(op.blocks[0].image ?? null)} ${op.sizes?.[0]?.h}`); return op.op === 'add_blocks' ? { added: ['s1'] } : {}; };
		const waiting = { arriving: (ids: string[], on: boolean) => said.push(`${on ? 'waiting' : 'done'} ${ids}`), setPicture: (id: string, src: string, size: { w: number; h: number }) => said.push(`picture ${id} ${src} ${size.h}`), drop: (ids: string[]) => said.push(`drop ${ids}`) };
		const ask = async (address: string, title: string): Promise<RenderAnswer> => { ran.push('ask'); return { kind: 'page', address, title, src: '/api/screenshot?url=x&full=1', w: 1280, h: 5400 }; };
		expect(await renderBlock(run, link, ask, async () => ({}), 'first', waiting)).toEqual({ ids: ['s1'], left: 0 });
		expect(ran).toEqual(['add_blocks', 'tidy', 'connect', 'ask']);
		expect(said).toEqual(['place null 675', 'waiting s1', 'picture s1 /api/screenshot?url=x&full=1 5400']);
		// A capture that fails, or an address that turns out to be a PDF, takes the waiting place away again.
		said.length = 0;
		const refused = async (): Promise<RenderAnswer> => { throw new Error('That page couldn’t be captured.'); };
		expect(renderBlock(run, link, refused, async () => ({}), 'first', waiting)).rejects.toThrow('That page couldn’t be captured.');
		await new Promise((done) => setTimeout(done, 0));
		expect(said).toEqual(['place null 675', 'waiting s1', 'drop s1']);
		said.length = 0;
		await renderBlock(run, link, async (address) => ({ kind: 'pdf', address, title: '' }), async () => ({ added: [{ id: 'p1', page: 1 }], pages: 1 }), 'first', waiting);
		expect(said).toEqual(['place null 675', 'waiting s1', 'drop s1']);
		// What is plainly a PDF gets no screenshot's place at all.
		said.length = 0;
		await renderBlock(run, { ...link, url: 'https://example.com/a.pdf' }, async (address) => ({ kind: 'pdf', address, title: '' }), async () => ({ added: [{ id: 'p1', page: 1 }], pages: 1 }), 'first', waiting);
		expect(said).toEqual([]);
	});

	test('while the picture is taken, its place takes the size the page will probably be; a late guess changes nothing', async () => {
		const said: string[] = [];
		const run = async (op: TableOp) => (op.op === 'add_blocks' ? { added: ['s1'] } : {});
		let answer: (value: RenderAnswer) => void = () => {};
		const ask = () => new Promise<RenderAnswer>((done) => (answer = done));
		const base = { arriving: () => {}, setPicture: (id: string, _src: string, size: { w: number; h: number }) => said.push(`picture ${size.h}`), drop: () => {}, resize: (id: string, size: { w: number; h: number }) => said.push(`resize ${id} ${size.h}`) };
		const shot = renderBlock(run, link, ask, async () => ({}), 'first', { ...base, guess: async () => ({ w: 1280, h: 4000 }) });
		await new Promise((done) => setTimeout(done, 0));
		answer({ kind: 'page', address: link.url, title: '', src: 'x', w: 1280, h: 5400 });
		await shot;
		expect(said).toEqual(['resize s1 4000', 'picture 5400']);
		said.length = 0;
		let guessed: (size: { w: number; h: number }) => void = () => {};
		const late = renderBlock(run, link, async (address) => ({ kind: 'page', address, title: '', src: 'x', w: 1280, h: 5400 }), async () => ({}), 'first', { ...base, guess: () => new Promise((done) => (guessed = done)) });
		await late;
		guessed({ w: 1280, h: 4000 });
		await new Promise((done) => setTimeout(done, 0));
		expect(said).toEqual(['picture 5400']);
	});

	test('a page’s height is guessed from its words and pictures, within what a capture keeps', () => {
		const short = guessPageHeight('<html><head><title>x</title><script>var a = "' + 'z'.repeat(9000) + '"</script></head><body><p>Hello there.</p></body></html>');
		expect(short).toBeLessThan(920);
		const article = guessPageHeight(`<body>${'<p>' + 'word '.repeat(40) + '</p>'.repeat(1)}`.repeat(60) + '<img src=a><img src=b></body>');
		expect(article).toBeGreaterThan(3000);
		expect(article).toBeLessThan(7000);
		expect(guessPageHeight('<body>' + 'word '.repeat(100000) + '</body>')).toBe(FULL_MAX_HEIGHT);
	});

	test('a kept capture’s size is known exactly; otherwise its markup is read for a guess', async () => {
		const kept = { SCREENSHOTS: { head: async () => ({ customMetadata: { width: '1280', height: '7000' }, size: 1 }) } as unknown as R2Bucket };
		expect(await screenshotSize(kept, 'https://example.com/a', async () => { throw new Error('not asked'); })).toEqual({ w: 1280, h: 7000, guessed: false });
		const none = { SCREENSHOTS: { head: async () => null } as unknown as R2Bucket };
		const html = async () => new Response('<body>' + 'word '.repeat(2000) + '</body>', { headers: { 'content-type': 'text/html' } });
		expect(await screenshotSize(none, 'https://example.com/a', html)).toMatchObject({ w: 1280, guessed: true });
		expect(await screenshotSize(none, 'https://example.com/a', async () => new Response('{}', { headers: { 'content-type': 'application/json' } }))).toBeNull();
	});

	test('the Screenshot button on a PDF sets its pages in a frame, and passes on what the site says', async () => {
		const ran: TableOp[] = [], drew: Extract<TableOp, { op: 'add_pdf_pages' }>[] = [];
		const ask = async (address: string): Promise<RenderAnswer> => ({ kind: 'pdf', address, title: '' });
		const pdf = { ...link, url: 'https://example.com/calm_tech.pdf', title: 'https://example.com/calm_tech.pdf' };
		// A PDF of `total` pages, drawn as asked.
		const draws = (total: number): DrawPdf => async (op) => { drew.push(op); return { pages: total, added: Array.from({ length: Math.min(op.count ?? 12, total - (op.from ?? 1) + 1) }, (_, index) => ({ id: `p${(op.from ?? 1) + index}`, page: (op.from ?? 1) + index })) }; };
		// The first page alone: no frame, the arrow goes to the page.
		expect(await renderBlock(table(ran), pdf, ask, draws(30), 'first')).toEqual({ ids: ['p1'], left: 0 });
		expect(drew).toEqual([{ op: 'add_pdf_pages', url: pdf.url, title: 'calm tech', block: 'b1', from: 1, count: 1 }]);
		expect(ran.map((op) => op.op)).toEqual(['arrange', 'tidy', 'connect']);
		expect(ran[2]).toEqual({ op: 'connect', links: [{ from: 'b1', to: 'p1' }] });
		// All pages: asked for in one go, in one frame.
		ran.length = drew.length = 0;
		const all = await renderBlock(table(ran), pdf, ask, draws(30), 'all');
		expect(all.ids).toHaveLength(30);
		expect(drew.map((op) => [op.from, op.count])).toEqual([[1, PDF_PAGES_ALL]]);
		expect(ran.map((op) => op.op)).toEqual(['arrange', 'frame', 'tidy', 'connect']);
		expect(ran[1]).toMatchObject({ name: 'Pages of calm tech' });
		expect(ran[3]).toEqual({ op: 'connect', links: [{ from: 'b1', to: 'f1' }] });
		// A very long one stops at the most a table takes, and says how many are left.
		drew.length = 0;
		const long = await renderBlock(table([]), pdf, ask, draws(200), 'all');
		expect([long.ids.length, long.left]).toEqual([PDF_PAGES_ALL, 104]);
		expect(namesPdf(pdf.url)).toBe(true);
		expect(namesPdf('https://arxiv.org/pdf/1706.03762')).toBe(false);
		const refused = async (): Promise<RenderAnswer> => { throw new Error('Screenshots aren’t set up here.'); };
		expect(renderBlock(table([]), link, refused, async () => ({}))).rejects.toThrow('Screenshots aren’t set up here.');
	});

	test('a PDF’s pages are set out, framed and joined as soon as their places are known, before their pictures', async () => {
		const ran: string[] = [];
		const run = async (op: TableOp) => { ran.push(op.op); return op.op === 'frame' ? { added: [{ id: 'f1' }] } : {}; };
		const ask = async (address: string): Promise<RenderAnswer> => ({ kind: 'pdf', address, title: 'A paper' });
		const draw: DrawPdf = async (_op, placed) => {
			await placed?.(['p1', 'p2', 'p3']);
			ran.push('pictures');
			return { pages: 3, added: [{ id: 'p1', page: 1 }, { id: 'p2', page: 2 }, { id: 'p3', page: 3 }] };
		};
		expect(await renderBlock(run, { ...link, url: 'https://example.com/a.pdf' }, ask, draw, 'all')).toEqual({ ids: ['p1', 'p2', 'p3'], left: 0 });
		// Set out once, not again when the pictures are in.
		expect(ran).toEqual(['arrange', 'frame', 'tidy', 'connect', 'pictures']);
	});

	test('pages are told of as they are ready: the first page’s size before any picture, kept pages before drawn ones', async () => {
		const heard: string[] = [];
		const on = { sized: async (first: { w: number; h: number }, total: number) => { await Promise.resolve(); heard.push(`sized ${first.w}x${first.h} of ${total}`); }, page: (page: RenderedPage) => void heard.push(`page ${page.page}`) };
		const sizes: PdfReader = { open: async () => ({ pages: 4, size: async () => ({ w: 1236, h: 1600 }), draw: async (page) => { heard.push(`draw ${page}`); return { picture: new Blob([jpeg(1236, 1600)]), w: 1236, h: 1600 }; }, close() {} }) };
		const store = memory();
		store.held.set(3, { page: 3, src: 'kept/3', w: 1236, h: 1600, pages: 4 });
		const made = await pdfPages('https://example.com/a.pdf', { from: 1, count: 96 }, store, sizes, () => false, on);
		expect(made.pages.map((page) => page.page)).toEqual([1, 2, 3, 4]);
		expect(made.drawn).toBe(3);
		expect(heard.slice(0, 3)).toEqual(['sized 1236x1600 of 4', 'page 3', 'draw 1']);
		expect(heard.filter((line) => line.startsWith('page')).sort()).toEqual(['page 1', 'page 2', 'page 3', 'page 4']);
		// A reader that can't say a page's size without drawing it: the size is told once the first page is drawn.
		heard.length = 0;
		await pdfPages('https://example.com/b.pdf', { from: 1, count: 2 }, memory(), reader(2, [], []), () => false, on);
		expect(heard).toEqual(['sized 1236x1600 of 2', 'page 1', 'page 2']);
		// A kept first page knows the size and the length without the PDF being opened.
		heard.length = 0;
		const opened: string[] = [];
		await pdfPages('https://example.com/a.pdf', { from: 1, count: 96 }, store, reader(4, opened, []), () => false, on);
		expect(heard).toEqual(['sized 1236x1600 of 4', 'page 1', 'page 2', 'page 3', 'page 4']);
		expect(opened).toEqual([]);
	});

	test('a store that can list what it keeps is asked once; stopping answers with the pages made so far', async () => {
		const store = memory();
		for (const page of [1, 2]) store.held.set(page, { page, src: `kept/${page}`, w: 1236, h: 1600, pages: 30 });
		let listed = 0, asked = 0;
		const listing: PdfStore = { ...store, kept: async (page) => { asked++; return store.kept(page); }, all: async () => { listed++; return [...store.held.values()]; } };
		const drew: number[] = [];
		const made = await pdfPages('https://example.com/a.pdf', { from: 1, count: 96 }, listing, reader(30, [], drew), () => drew.length >= 3);
		expect([listed, asked]).toEqual([1, 0]);
		expect(made.stopped).toBe(true);
		expect(made.pages.map((page) => page.page)).toEqual([1, 2, 3, 4, 5]);
		expect(made.total).toBe(30);
	});

	test('a page’s lighter copy: kept beside it, shown until the page is drawn larger, and never listed as a page', async () => {
		const src = '/api/tables/render?pdf=https%3A%2F%2Fexample.com%2Fa.pdf&page=2';
		expect(isPdfPage(src)).toBe(true);
		expect(isPdfPage('/api/tables/render?picture=abc')).toBe(false);
		expect(sizedPicture(src)).toBe(`${src}&w=${PDF_PAGE_COPY}`);
		expect(sizedPicture(src, PDF_PAGE_COPY)).toBe(`${src}&w=${PDF_PAGE_COPY}`);
		expect(sizedPicture(src, SCREENSHOT_FULL)).toBe(src);
		expect(sizedPicture(`${src}&w=640`, SCREENSHOT_FULL)).toBe(src);
		// A block 320 wide on a phone's screen (two device pixels each) is the copy; zoomed in, the page itself.
		expect(copyWidthFor(src, 640)).toBe(PDF_PAGE_COPY);
		expect(copyWidthFor(src, 900)).toBe(SCREENSHOT_FULL);
		expect(copyWidthFor('/api/screenshot?url=x&full=1', 500)).toBe(640);

		const objects = new Map<string, Record<string, string> | undefined>();
		const bucket = {
			head: async (key: string) => (objects.has(key) ? { key } : null),
			put: async (key: string, _body: ArrayBuffer, options: { customMetadata?: Record<string, string> }) => void objects.set(key, options.customMetadata),
			list: async ({ prefix }: { prefix: string }) => ({ truncated: false, objects: [...objects].filter(([key]) => key.startsWith(prefix)).map(([key, customMetadata]) => ({ key, customMetadata })) })
		} as unknown as R2Bucket;
		const address = 'https://example.com/a.pdf';
		for (const page of [2, 1]) await keepPdfPage(bucket, address, page, jpeg(1236, 1600).buffer as ArrayBuffer, { w: 1236, h: 1600, pages: 15 });
		await keepPdfPageCopy(bucket, address, 2, jpeg(640, 828).buffer as ArrayBuffer);
		await keepPdfPage(bucket, 'https://example.com/other.pdf', 1, jpeg(1236, 1600).buffer as ArrayBuffer, { w: 1236, h: 1600, pages: 1 });
		expect([...objects.keys()].some((key) => /\/2\.w640\.jpg$/.test(key))).toBe(true);
		expect((await keptPdfPages(bucket, address)).map((page) => [page.page, page.w, page.pages])).toEqual([[1, 1236, 15], [2, 1236, 15]]);
		expect(keepPdfPageCopy(bucket, address, 2, new TextEncoder().encode('<html>').buffer as ArrayBuffer)).rejects.toThrow('must be a JPEG');
	});

	test('what to render: this site’s pages in full, and only public https addresses', async () => {
		expect(await renderTarget({ env: {} }, 'https://sandtable.place', '/tables/abcd1234/', 'A post')).toEqual({ address: 'https://sandtable.place/tables/abcd1234/', title: 'A post', pdf: undefined });
		expect(await renderTarget({ env: {} }, 'https://sandtable.place', 'http://localhost:8787/')).toEqual({ error: 'Only public https addresses can be rendered.' });
	});
});

describe('a whole-page screenshot is shown at the size it is drawn', () => {
	const src = '/api/screenshot?url=https%3A%2F%2Fexample.com%2F&full=1';

	test('the lightest copy wide enough is chosen, and the capture itself only past the widest copy', () => {
		expect(screenshotWidth(57 * 3)).toBe(320);
		expect(screenshotWidth(320)).toBe(320);
		expect(screenshotWidth(500)).toBe(640);
		expect(screenshotWidth(961)).toBe(SCREENSHOT_FULL);
		expect(screenshotWidth(Infinity)).toBe(SCREENSHOT_FULL);
	});

	test('a touch screen never gets more pixels than it can hold, however far it zooms', () => {
		// The page that crashed a phone: 1280 by 11,013, a block 480 by 4130.
		const tall = 4130 / 480;
		expect(screenshotWidth(1440, tall, true)).toBe(960);
		expect(960 * 960 * tall).toBeLessThan(TOUCH_PIXELS);
		expect(screenshotWidth(1440, tall, false)).toBe(SCREENSHOT_FULL);
		// A very long page still has its lightest copy.
		expect(screenshotWidth(1440, 200, true)).toBe(320);
		// A short page is light whole.
		expect(screenshotWidth(1440, 2, true)).toBe(SCREENSHOT_FULL);
	});

	test('only the site’s whole-page screenshots are sized; a block drawn without a size gets the lightest copy', () => {
		expect(isFullScreenshot(src)).toBe(true);
		expect(isFullScreenshot('/api/screenshot?url=https%3A%2F%2Fexample.com%2F')).toBe(false);
		expect(isFullScreenshot('https://example.com/a.jpg?full=1')).toBe(false);
		expect(sizedPicture(src)).toBe(`${src}&w=320`);
		expect(sizedPicture(src, 640)).toBe(`${src}&w=640`);
		expect(sizedPicture(`${src}&w=320`, 960)).toBe(`${src}&w=960`);
		expect(sizedPicture(src, SCREENSHOT_FULL)).toBe(src);
		expect(sizedPicture('https://example.com/a.jpg', 320)).toBe('https://example.com/a.jpg');
		expect(sizedPicture(undefined)).toBeUndefined();
	});

	test('`&w=` names a kept copy, or the capture itself', () => {
		expect(copyWidth('320')).toBe(320);
		expect(copyWidth('400')).toBe(640);
		expect(copyWidth('1280')).toBeNull();
		expect(copyWidth(null)).toBeNull();
		expect(copyWidth('nonsense')).toBeNull();
	});

	// A JPEG's first bytes, enough for `jpegSize`: start of image, then a frame header.
	const jpeg = (width: number, height: number) => new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, height >> 8, height & 255, width >> 8, width & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]).buffer;
	function bucket(files: Record<string, ArrayBuffer>) {
		return {
			files,
			async get(key: string) { const data = files[key]; return data ? { body: new Blob([data]).stream(), arrayBuffer: async () => data } : null; },
			async put(key: string, data: ArrayBuffer) { files[key] = data; }
		};
	}
	const kept = { key: 'screenshots/full/abc.jpg', width: 1280, height: 11013, bytes: 21, cached: true };
	const read = async (body: ReadableStream | ArrayBuffer) => jpegSize(body instanceof ArrayBuffer ? body : await new Response(body).arrayBuffer());

	test('a copy is made once and kept beside the capture', async () => {
		const made: number[] = [];
		const images = { input: () => ({ transform: ({ width }: { width: number }) => ({ output: async () => { made.push(width); return { response: () => new Response(jpeg(width, Math.round((width * 11013) / 1280))) }; } }) }) };
		const store = bucket({ [kept.key]: jpeg(1280, 11013) });
		const env = { SCREENSHOTS: store, IMAGES: images } as unknown as ScreenshotEnvironment;
		const first = await fullScreenshotCopy(env, kept, 320);
		expect(first?.copy).toBe(true);
		expect(await read(first!.body)).toEqual({ width: 320, height: 2753 });
		expect(Object.keys(store.files)).toContain('screenshots/full/abc.w320.jpg');
		const again = await fullScreenshotCopy(env, kept, 320);
		expect(await read(again!.body)).toEqual({ width: 320, height: 2753 });
		expect(made).toEqual([320]);
	});

	test('where a copy can’t be made, the capture itself is answered', async () => {
		const store = bucket({ [kept.key]: jpeg(1280, 11013) });
		const none = await fullScreenshotCopy({ SCREENSHOTS: store } as unknown as ScreenshotEnvironment, kept, 320);
		expect(none?.copy).toBe(false);
		expect(await read(none!.body)).toEqual({ width: 1280, height: 11013 });
		const refusing = { input: () => ({ transform: () => ({ output: async () => { throw new Error('too long'); } }) }) };
		const failed = await fullScreenshotCopy({ SCREENSHOTS: store, IMAGES: refusing } as unknown as ScreenshotEnvironment, kept, 640);
		expect(failed?.copy).toBe(false);
		expect(await read(failed!.body)).toEqual({ width: 1280, height: 11013 });
		expect(Object.keys(store.files)).toEqual([kept.key]);
	});
});
