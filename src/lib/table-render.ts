/**
 * Rendering onto a table: a PDF's pages as pictures, and what a whole-page screenshot's block looks
 * like. Shared by the chat's `table_render` tool (server), the table page (browser) and replays.
 *
 * PDFs are drawn on Casey's own table page with pdf.js, because a Worker has no canvas to draw on.
 * The page asks first whether a page's picture is already kept; only pages that aren't are drawn,
 * and the PDF itself is fetched (through `/api/tables/render`, since other sites rarely let a
 * browser read their files) only when something has to be drawn.
 */
import type { Block } from './tables';
import type { TableOp } from './table-agent';

/** The largest PDF fetched to draw. */
export const MAX_PDF_BYTES = 50_000_000;
/** The highest page number kept or asked for. */
export const MAX_PDF_PAGE = 2000;
/** The most pages put on a table in one go; the rest are asked for by range. */
export const PDF_PAGES_AT_ONCE = 12;
/** A page's picture is this many pixels on its long side: text stays readable zoomed in. */
export const PAGE_SIDE = 1600;

/**
 * A page's picture is also kept this wide: the copy a table shows until a page is zoomed in on.
 * A long PDF is dozens of pictures, and at full size each is some 8 MB once a browser has opened it.
 */
export const PDF_PAGE_COPY = 640;

/** One page drawn: where its picture is served, the picture's size in pixels, and how many pages the PDF has. */
export interface RenderedPage { page: number; src: string; w: number; h: number; pages: number }

/** Where a kept page's picture is served. */
export const pdfPageSrc = (address: string, page: number) => `/api/tables/render?pdf=${encodeURIComponent(address)}&page=${page}`;
/** Where a kept whole-page screenshot is served. */
export const fullScreenshotSrc = (address: string) => `/api/screenshot?url=${encodeURIComponent(address)}&full=1`;

/**
 * A whole-page screenshot is a very long picture (a desktop page can be 1280 by 11,000 pixels, some
 * 56 MB once a browser has opened it, however small it is drawn), which is more than a phone's
 * browser will hold. So the site keeps lighter copies at these widths, and a picture is asked for
 * at the width it is drawn: the first copy on a table at arm's length, the capture itself only
 * when zoomed in on a screen that can take it.
 */
export const SCREENSHOT_COPIES = [320, 640, 960] as const;
/** The width a whole page is captured at: the capture itself, wider than any copy. */
export const SCREENSHOT_FULL = 1280;
/** The most pixels of one screenshot a touch screen (a phone, a tablet) is given. */
export const TOUCH_PIXELS = 8_000_000;

/** Whether a picture is a whole-page screenshot the site serves, which has lighter copies. */
export const isFullScreenshot = (src: string | undefined): src is string => !!src && /^\/api\/screenshot\?(?:.*&)?full=1(?:&|$)/.test(src);
/** Whether a picture is a PDF's page the site keeps, which has one lighter copy (`PDF_PAGE_COPY`). */
export const isPdfPage = (src: string | undefined): src is string => !!src && /^\/api\/tables\/render\?pdf=[^&]+&page=\d+(?:&|$)/.test(src);
/** Whether a picture has lighter copies to be shown at the size it is drawn. */
export const hasCopies = (src: string | undefined): src is string => isFullScreenshot(src) || isPdfPage(src);

/** The width of the copy of a picture to show (`hasCopies`) when it is drawn `drawn` device pixels wide: a page's one copy or the page itself, a screenshot's by `screenshotWidth`. */
export const copyWidthFor = (src: string | undefined, drawn: number, tall = 1, touch = false): number => (isPdfPage(src) ? (drawn > PDF_PAGE_COPY ? SCREENSHOT_FULL : PDF_PAGE_COPY) : screenshotWidth(drawn, tall, touch));

/**
 * The width of the copy to show: the lightest one at least `drawn` device pixels wide (the capture
 * itself past the widest copy). On a touch screen the copy is also kept under `TOUCH_PIXELS`,
 * reckoned from the picture's proportions (`tall`: its height over its width).
 */
export function screenshotWidth(drawn: number, tall = 1, touch = false): number {
	const widths = [...SCREENSHOT_COPIES, SCREENSHOT_FULL];
	let at = widths.findIndex((width) => width >= drawn);
	if (at < 0) at = widths.length - 1;
	if (touch) while (at > 0 && widths[at] * widths[at] * Math.max(tall, 0.01) > TOUCH_PIXELS) at--;
	return widths[at];
}

/** A whole-page screenshot's address at a width (`screenshotWidth`), or a PDF page's lighter copy up to its width; any other picture's is left as it is. */
export function sizedPicture(src: string | undefined, width: number = SCREENSHOT_COPIES[0]): string | undefined {
	if (!hasCopies(src)) return src;
	const plain = src.replace(/&w=\d+/g, '');
	if (isPdfPage(src)) return width > PDF_PAGE_COPY ? plain : `${plain}&w=${PDF_PAGE_COPY}`;
	return width >= SCREENSHOT_FULL ? plain : `${plain}&w=${width}`;
}

/**
 * Which pages are meant by “3”, “13-24”, “5-” or a number: at most `PDF_PAGES_AT_ONCE` from the
 * first named, the first pages when nothing (or nonsense) is given.
 */
export function pageRange(spec: unknown, most = PDF_PAGES_AT_ONCE): { from: number; count: number } {
	const match = /^\s*(?:pages?\s*)?(\d+)\s*(?:(?:-|–|—|to|\.\.)\s*(\d+)?)?\s*$/i.exec(typeof spec === 'number' ? String(spec) : typeof spec === 'string' ? spec : '');
	const from = match ? Math.min(MAX_PDF_PAGE, Math.max(1, Number(match[1]))) : 1;
	const open = !match || /(-|–|—|to|\.\.)\s*$/i.test(String(spec).trim());
	const to = match?.[2] ? Number(match[2]) : open ? from + most - 1 : from;
	return { from, count: Math.max(1, Math.min(most, to - from + 1)) };
}

/**
 * A rendered picture's block on the table: as wide as a column of reading (wider for a landscape
 * slide), and exactly as tall as its picture, so nothing is cropped. A very long page is capped.
 */
export function renderSize(picture: { w: number; h: number }, wide?: number): { w: number; h: number } {
	const w = wide ?? (picture.w > picture.h * 1.15 ? 480 : 320);
	return { w, h: Math.max(40, Math.min(8000, Math.round((w * picture.h) / Math.max(1, picture.w)))) };
}
/** A whole-page screenshot is set down wider than a PDF page: it is a desktop layout. */
export const SCREENSHOT_WIDE = 480;

/** One page of a PDF as a picture block; it opens the PDF at that page. Without a `src` yet, it is the page's place on the table until its picture is made. */
export function pdfPageBlock(address: string, title: string, page: Omit<RenderedPage, 'src' | 'w' | 'h'> & { src?: string }): Block {
	return { kind: 'image', url: `${address.split('#')[0]}#page=${page.page}`, title: `${title}, page ${page.page}`.slice(0, 300), meta: `Page ${page.page} of ${page.pages}`, ...(page.src ? { image: page.src } : {}) };
}

/** A whole page's screenshot as a picture block; it opens the page. */
export function screenshotBlock(address: string, title: string, src = fullScreenshotSrc(address)): Block {
	let host = '';
	try { host = new URL(address).host.replace(/^www\./, ''); } catch { /* a site path */ }
	return { kind: 'image', url: address, title: `Screenshot of ${title || host || address}`.slice(0, 300), meta: host ? `Whole page · ${host}` : 'Whole page', image: src };
}

/** Whether a block's page can be pictured: a page with an address, not a picture or a quote taken from one. */
export const canRender = (block: Pick<Block, 'kind' | 'url'> | undefined): block is Block => !!block && block.kind !== 'image' && block.kind !== 'quote' && /^(https:\/\/|\/)/.test(block.url);

/** One change to the table, as the chat's tools and the table page both make them. */
export type RenderRun = (op: TableOp) => Promise<Record<string, unknown>>;
/** The block a render is made from: its id and where it sits. */
export interface RenderFrom { id: string; x: number; y: number; w: number; h: number }

const clip = (value: string, limit: number) => (value.length <= limit ? value : `${value.slice(0, limit).trimEnd()}…`);
const idsOf = (value: unknown): string[] => (Array.isArray(value) ? value : []).map((one) => (typeof one === 'string' ? one : (one as { id?: unknown } | null)?.id)).filter((id): id is string => typeof id === 'string');
/** Beside its block, with room for the arrow (and a frame's edge and name). */
const beside = (block: RenderFrom | undefined, framed: boolean) => (block ? { x: block.x + block.w + (framed ? 140 : 100), y: block.y + (framed ? 40 : 0) } : undefined);

/** Sets a whole-page screenshot down beside the block it is of; answers its id on the table. */
export async function placeScreenshot(run: RenderRun, block: RenderFrom | undefined, address: string, title: string, picture: { w: number; h: number }, src?: string): Promise<string | undefined> {
	const result = await run({ op: 'add_blocks', blocks: [screenshotBlock(address, title, src)], sizes: [renderSize(picture, SCREENSHOT_WIDE)], plain: true, columns: 1, at: beside(block, false) });
	return idsOf(result.added)[0];
}

/** Sets a PDF's pages, already on the table, in a grid beside their block, several in a frame of their own; answers what an arrow from the block should point at. */
export async function placePdfPages(run: RenderRun, block: RenderFrom | undefined, title: string, ids: string[]): Promise<string | undefined> {
	const framed = ids.length > 1;
	await run({ op: 'arrange', layout: 'grid', ids, ordered: true, columns: Math.min(ids.length, 4), ...(block ? { at: beside(block, framed) } : {}) });
	return framed ? idsOf((await run({ op: 'frame', name: clip(`Pages of ${title}`, 100), ids })).added)[0] : ids[0];
}

/** What the site answers when asked to render an address for the table's Screenshot button. */
export type RenderAnswer = { kind: 'page'; address: string; title: string; src: string; w: number; h: number } | { kind: 'pdf'; address: string; title: string };

/**
 * What the table page does for a screenshot still being taken: marks a block as waiting for its
 * picture, gives it the picture once taken (fitting its height to it), or takes it away when none
 * comes.
 */
export interface RenderWaiting {
	arriving(ids: string[], on: boolean): void;
	setPicture(id: string, src: string, size: { w: number; h: number }): void;
	drop(ids: string[]): void;
	/** How big the page's picture will probably be (`askScreenshotSize`), asked while it is taken; null when that can't be told. */
	guess?(address: string): Promise<{ w: number; h: number } | null>;
	/** Draws a place at a picture's proportions before the picture is here. */
	resize?(id: string, size: { w: number; h: number }): void;
}

/** How big a page's whole-page screenshot is, or will probably be, from the site: null when it can't say. */
export async function askScreenshotSize(address: string): Promise<{ w: number; h: number } | null> {
	const response = await fetch(`/api/screenshot?url=${encodeURIComponent(address)}&full=1&size=1`, { credentials: 'same-origin' }).catch(() => null);
	const size = response?.ok ? ((await response.json().catch(() => null)) as { w?: number; h?: number } | null) : null;
	return size && Number(size.w) > 0 && Number(size.h) > 0 ? { w: Number(size.w), h: Number(size.h) } : null;
}

/** The size a screenshot's place is given before its picture is here: a desktop page a little over two screens long. */
export const SCREENSHOT_GUESS = { w: 1280, h: 1800 };

/** Which of a PDF's pages the button puts on the table. */
export type PdfPages = 'first' | 'all';
/** The most pages "all pages" puts on a table: a longer PDF's rest is asked of the chat, by range. */
export const PDF_PAGES_ALL = 96;

/** Whether an address names a PDF outright; one that doesn't may still be one (`askKind`). */
export function namesPdf(address: string | undefined): boolean {
	try { return /\.pdf$/i.test(new URL(address ?? '', 'https://sandtable.place').pathname); } catch { return false; }
}

/** Asks the site whether a block's address is a PDF or a web page, without rendering it (owner only). */
export async function askKind(address: string): Promise<'pdf' | 'page'> {
	const response = await fetch(`${renderAsk(address)}&kind`, { credentials: 'same-origin' });
	const data = (await response.json().catch(() => ({}))) as { kind?: string };
	return response.ok && data.kind === 'pdf' ? 'pdf' : 'page';
}

/** Where the table page asks for a block's page to be rendered (owner only). */
export const renderAsk = (address: string, title = '') => `/api/tables/render?shot=${encodeURIComponent(address)}${title ? `&title=${encodeURIComponent(title)}` : ''}`;

/** Asks the site to render an address; throws with what the site said when it can't. */
export async function askRender(address: string, title: string): Promise<RenderAnswer> {
	const response = await fetch(renderAsk(address, title), { credentials: 'same-origin' });
	const data = (await response.json().catch(() => ({}))) as RenderAnswer & { error?: string };
	if (!response.ok) throw new Error(data.error || 'That page couldn’t be captured.');
	return data;
}

/** Draws a PDF's pages onto the table (the page's own `add_pdf_pages`); `placed` is told the pages' blocks as soon as they stand on the table, before their pictures are made. */
export type DrawPdf = (op: Extract<TableOp, { op: 'add_pdf_pages' }>, placed?: (ids: string[]) => Promise<void>) => Promise<Record<string, unknown>>;

/**
 * The Screenshot button: a block's page as a picture beside it, joined to it by an arrow, made the
 * way the chat's `table_render` makes one. A PDF becomes its first page, or with `pages: 'all'`
 * every page (up to `PDF_PAGES_ALL`). `ask` has the site find the address and take the picture;
 * `pdf` draws a PDF's pages onto the table. The pages are set in their grid, framed and joined to
 * the block as soon as their places are known, and their pictures arrive after. Answers the ids
 * added, and how many of a PDF's pages were left off; throws with what to tell the person.
 */
export async function renderBlock(run: RenderRun, block: RenderFrom & { url: string; title?: string }, ask: (address: string, title: string) => Promise<RenderAnswer>, pdf: DrawPdf, pages: PdfPages = 'first', waiting?: RenderWaiting): Promise<{ ids: string[]; left: number }> {
	const title = block.title && block.title !== block.url ? block.title : '';
	const join = async (to: string | undefined) => {
		await run({ op: 'tidy' });
		if (to) await run({ op: 'connect', links: [{ from: block.id, to }] });
	};
	// The screenshot's place is set down and joined at once, breathing until its picture is here
	// (`RenderWaiting`), so the button answers the moment it is pressed. Not for what is plainly a PDF.
	let spot: string | undefined;
	let landed = false;
	if (waiting && !namesPdf(block.url)) {
		const shown = screenshotBlock(block.url, title);
		spot = idsOf((await run({ op: 'add_blocks', blocks: [{ ...shown, image: undefined }], sizes: [renderSize(SCREENSHOT_GUESS, SCREENSHOT_WIDE)], plain: true, columns: 1, at: beside(block, false) })).added)[0];
		if (spot) {
			waiting.arriving([spot], true);
			// While the picture is taken, its place takes the size the page will probably be.
			const place = spot;
			if (waiting.guess && waiting.resize) void waiting.guess(block.url).then((size) => { if (size && !landed) waiting.resize!(place, size); }).catch(() => {});
			await join(spot);
		}
	}
	let answer: RenderAnswer;
	try {
		answer = await ask(block.url, title);
	} catch (error) {
		landed = true;
		if (spot) waiting!.drop([spot]);
		throw error;
	}
	landed = true;
	if (spot && answer.kind === 'page') {
		waiting!.setPicture(spot, answer.src, answer);
		return { ids: [spot], left: 0 };
	}
	if (spot) waiting!.drop([spot]);
	if (answer.kind === 'pdf') {
		const name = answer.title || pdfName(answer.address);
		const most = pages === 'all' ? PDF_PAGES_ALL : 1;
		let set = false;
		const place = async (placed: string[]) => {
			if (set || !placed.length) return;
			set = true;
			await join(await placePdfPages(run, block, name, placed));
		};
		const drawn = await pdf({ op: 'add_pdf_pages', url: answer.address, title: name, block: block.id, from: 1, count: most }, place);
		const ids = idsOf(drawn.added);
		if (!ids.length) throw new Error('Those pages are on the table already.');
		await place(ids);
		return { ids, left: pages === 'all' ? Math.max(0, (Number(drawn.pages) || 0) - most) : 0 };
	}
	const id = await placeScreenshot(run, block, answer.address, answer.title, answer, answer.src);
	if (!id) throw new Error('That screenshot is on the table already.');
	await join(id);
	return { ids: [id], left: 0 };
}

/** A name for a PDF when nothing better is known: its file name, without the ending. */
export function pdfName(address: string): string {
	try {
		const url = new URL(address);
		const last = decodeURIComponent(url.pathname.split('/').filter(Boolean).pop() ?? '').replace(/\.pdf$/i, '').replace(/[_-]+/g, ' ').trim();
		return last || url.host;
	} catch {
		return 'PDF';
	}
}

/** How the table page keeps and finds pictures: the site's bucket for Casey, the page itself in the demo. */
export interface PdfStore {
	/** A page's picture if it is already kept. */
	kept(page: number): Promise<RenderedPage | null>;
	/** Every page already kept, in one asking, where the store can say; otherwise each is asked for with `kept`. */
	all?(): Promise<RenderedPage[]>;
	/** Keeps a page's picture, and its lighter copy where one was made; answers where it is served. */
	keep(page: number, picture: Blob, size: { w: number; h: number; pages: number }, copy?: Blob): Promise<string>;
	/** The long side to draw at, when not `PAGE_SIDE`. */
	side?: number;
}

/** pdf.js, as little of it as is used here; tests pass their own. */
export interface PdfReader {
	open(address: string): Promise<{
		pages: number;
		/** A page's size as it will be drawn, known without drawing it. */
		size?(page: number, side: number): Promise<{ w: number; h: number }>;
		draw(page: number, side: number): Promise<{ picture: Blob; w: number; h: number; copy?: Blob }>;
		close(): void;
	}>;
}

/** Whether a page was told to stop: the chat gave up waiting. */
export class RenderCancelled extends Error {}

/** What `pdfPages` says along the way, so pages can be shown as they are made. */
export interface PdfProgress {
	/** Once, as soon as the first page's size and the PDF's length are known: before any picture, and awaited. */
	sized?(first: { w: number; h: number }, total: number): void | Promise<void>;
	/** Each page as its picture is ready: kept ones first, then the rest as they are drawn. */
	page?(page: RenderedPage): void;
}

/** How many pages' pictures are being sent to be kept while the next is drawn. */
const KEEPING_AT_ONCE = 2;
/** How many pages are asked after at once, where a store can't list what it keeps. */
const ASKED_AT_ONCE = 12;

/**
 * The pictures of `count` pages from page `from`, kept ones reused and the rest drawn and kept.
 * `pages` is how many the PDF has; `drawn` how many had to be drawn now. `on` hears of the first
 * page's size and of each page as it is ready. Told to stop (`cancelled`), it answers with the
 * pages made so far and `stopped`.
 */
export async function pdfPages(address: string, range: { from: number; count: number }, store: PdfStore, reader: PdfReader = pdfjsReader, cancelled: () => boolean = () => false, on: PdfProgress = {}): Promise<{ pages: RenderedPage[]; total: number; drawn: number; stopped?: true }> {
	const found = new Map<number, RenderedPage>();
	const ready = (page: RenderedPage) => { found.set(page.page, page); on.page?.(page); };
	let told = false;
	const sized = async (first: { w: number; h: number }, total: number) => { if (!told) { told = true; await on.sized?.(first, total); } };
	const answer = (total: number, drawn: number, stopped = false) => ({ pages: [...found.values()].sort((a, b) => a.page - b.page), total, drawn, ...(stopped ? { stopped: true as const } : {}) });

	let listed: Promise<Map<number, RenderedPage>> | undefined;
	const kept = async (page: number) => {
		if (!store.all) return store.kept(page).catch(() => null);
		listed ??= store.all().then((pages) => new Map(pages.map((one) => [one.page, one])), () => new Map());
		return (await listed).get(page) ?? null;
	};
	/** Looks for the kept pages from `from` to `last`, a few at a time. */
	const look = async (from: number, last: number) => {
		for (let at = from; at <= last && !cancelled(); at += ASKED_AT_ONCE) {
			const pages = await Promise.all(Array.from({ length: Math.min(ASKED_AT_ONCE, last - at + 1) }, (_, index) => kept(at + index)));
			for (const page of pages) if (page) ready(page);
		}
	};

	const first = await kept(range.from);
	// A kept page knows how long its PDF is, so the rest can be looked for without opening it.
	if (first) {
		const last = Math.min(first.pages, range.from + range.count - 1);
		await sized(first, first.pages);
		ready(first);
		await look(range.from + 1, last);
		if (found.size === last - range.from + 1) return answer(first.pages, 0);
		if (cancelled()) return answer(first.pages, 0, true);
	}
	const pdf = await reader.open(address);
	try {
		if (range.from > pdf.pages) return answer(pdf.pages, 0);
		const last = Math.min(pdf.pages, range.from + range.count - 1);
		const side = store.side ?? PAGE_SIDE;
		if (!first) {
			const size = await pdf.size?.(range.from, side);
			if (size) await sized(size, pdf.pages);
			await look(range.from + 1, last);
		}
		let drawn = 0;
		const keeping: Promise<void>[] = [];
		for (let page = range.from; page <= last; page++) {
			if (found.has(page)) continue;
			if (cancelled()) { await Promise.all(keeping); return answer(pdf.pages, drawn, true); }
			const { picture, w, h, copy } = await pdf.draw(page, side);
			await sized({ w, h }, pdf.pages);
			drawn++;
			// The picture is sent to be kept while the next page is drawn.
			const sent = store.keep(page, picture, { w, h, pages: pdf.pages }, copy).then((src) => ready({ page, src, w, h, pages: pdf.pages }));
			sent.catch(() => {});
			keeping.push(sent);
			if (keeping.length >= KEEPING_AT_ONCE) await keeping.shift();
		}
		await Promise.all(keeping);
		return answer(pdf.pages, drawn);
	} finally {
		pdf.close();
	}
}

/** Where the table page gets a PDF's bytes. */
export const pdfSource = (address: string) => `/api/tables/render?pdf=${encodeURIComponent(address)}`;

/** pdf.js itself, loaded only when a PDF is to be drawn. */
export const pdfjsReader: PdfReader = {
	async open(address) {
		const [pdfjs, worker] = await Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')]);
		pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
		// The whole file in one request: the site's own route hands it over, and doesn't serve ranges.
		const task = pdfjs.getDocument({ url: pdfSource(address), withCredentials: true, disableRange: true, disableAutoFetch: true });
		let document: Awaited<typeof task.promise>;
		try { document = await task.promise; } catch (error) {
			const status = (error as { status?: number }).status;
			throw new Error((error as Error)?.name === 'PasswordException' ? 'That PDF is locked with a password.' : status === 403 ? 'Only Casey, signed in, can render a PDF here.' : (error as Error)?.name === 'InvalidPDFException' ? 'That address didn’t send a PDF.' : 'That PDF couldn’t be opened (it may be too large, or its site refused).');
		}
		return {
			pages: document.numPages,
			async size(number, side) {
				const page = await document.getPage(number);
				const plain = page.getViewport({ scale: 1 });
				const viewport = page.getViewport({ scale: side / Math.max(plain.width, plain.height) });
				return { w: Math.round(viewport.width), h: Math.round(viewport.height) };
			},
			async draw(number, side) {
				const page = await document.getPage(number);
				const plain = page.getViewport({ scale: 1 });
				const viewport = page.getViewport({ scale: side / Math.max(plain.width, plain.height) });
				const canvas = window.document.createElement('canvas');
				canvas.width = Math.round(viewport.width);
				canvas.height = Math.round(viewport.height);
				await page.render({ canvas, canvasContext: canvas.getContext('2d')!, viewport }).promise;
				page.cleanup();
				const jpeg = (from: HTMLCanvasElement, quality: number) => new Promise<Blob>((resolve, reject) => from.toBlob((made) => (made ? resolve(made) : reject(new Error('That page couldn’t be drawn.'))), 'image/jpeg', quality));
				let picture = await jpeg(canvas, 0.85);
				// A page that is all photograph: lighter, rather than too large to keep.
				if (picture.size > 1_800_000) picture = await jpeg(canvas, 0.6);
				const size = { w: canvas.width, h: canvas.height };
				// The lighter copy a table shows at arm's length, made here while the page is in hand.
				let copy: Blob | undefined;
				if (size.w > PDF_PAGE_COPY) {
					const small = window.document.createElement('canvas');
					small.width = PDF_PAGE_COPY;
					small.height = Math.max(1, Math.round((PDF_PAGE_COPY * size.h) / size.w));
					const context = small.getContext('2d')!;
					context.imageSmoothingQuality = 'high';
					context.drawImage(canvas, 0, 0, small.width, small.height);
					copy = await jpeg(small, 0.8).catch(() => undefined);
					small.width = small.height = 0;
				}
				canvas.width = canvas.height = 0;
				return { picture, ...size, copy };
			},
			close: () => void task.destroy()
		};
	}
};
