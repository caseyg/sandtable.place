/**
 * What the chat's `table_render` keeps and checks on the server: the pictures of a PDF's pages
 * (drawn by pdf.js on Casey's table page, since a Worker has no canvas to draw on, and kept in R2
 * so a page is drawn once), and whether an address is a PDF or a web page.
 */
import { addressHash } from './screenshot';
import { publicUrl, safePublicStream } from './net/public-fetch';
import { arenaFile, type SavesDeps } from './saves';
import { MAX_PDF_BYTES, MAX_PDF_PAGE, PDF_PAGE_COPY, pdfPageSrc, type RenderedPage } from '../table-render';

export { MAX_PDF_BYTES };
/** The most one page's picture may weigh. */
export const MAX_PAGE_BYTES = 2_000_000;

export const pdfPageKey = async (address: string, page: number) => `renders/pdf/${await addressHash(address)}/${page}.jpg`;
/** Where a page's lighter copy (`PDF_PAGE_COPY` wide) is kept, beside the page. */
export const pdfPageCopyKey = async (address: string, page: number) => `renders/pdf/${await addressHash(address)}/${page}.w${PDF_PAGE_COPY}.jpg`;

/** A public https address as it is kept, or null: the only kind fetched or captured for a table. */
export function renderAddress(value: unknown): string | null {
	if (typeof value !== 'string' || value.length > 2000) return null;
	try { return publicUrl(value.trim()).href; } catch { return null; }
}

export const pageNumber = (value: unknown): number | null => {
	const page = Number(value);
	return Number.isInteger(page) && page >= 1 && page <= MAX_PDF_PAGE ? page : null;
};

/** A page's picture already kept: where it is served, its size, and how many pages its PDF has. */
export async function keptPdfPage(bucket: R2Bucket | undefined, address: string, page: number): Promise<RenderedPage | null> {
	const found = await bucket?.head(await pdfPageKey(address, page)).catch(() => null);
	return found ? metaOf(page, address, found.customMetadata) : null;
}

const metaOf = (page: number, address: string, meta: Record<string, string> | undefined): RenderedPage | null => {
	const w = Number(meta?.width), h = Number(meta?.height), pages = Number(meta?.pages);
	return w > 0 && h > 0 ? { page, src: pdfPageSrc(address, page), w, h, pages: pages > 0 ? pages : page } : null;
};

/** Every page of a PDF already kept, in one asking: a table setting down a long PDF needn't ask after each. */
export async function keptPdfPages(bucket: R2Bucket | undefined, address: string): Promise<RenderedPage[]> {
	if (!bucket) return [];
	const prefix = `renders/pdf/${await addressHash(address)}/`;
	const pages: RenderedPage[] = [];
	let cursor: string | undefined;
	do {
		const listed = await bucket.list({ prefix, cursor, include: ['customMetadata'] } as R2ListOptions);
		for (const object of listed.objects) {
			// A page's lighter copy (`3.w640.jpg`) is not a page.
			const number = /^(\d+)\.jpg$/.exec(object.key.slice(prefix.length));
			const page = number && metaOf(Number(number[1]), address, object.customMetadata);
			if (page) pages.push(page);
		}
		cursor = listed.truncated ? listed.cursor : undefined;
	} while (cursor);
	return pages.sort((a, b) => a.page - b.page);
}

const isJpeg = (bytes: Uint8Array) => bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;

/** Keeps a page's lighter copy, drawn with the page. The bytes must be a JPEG, and lighter than a page may be. */
export async function keepPdfPageCopy(bucket: R2Bucket, address: string, page: number, image: ArrayBuffer): Promise<void> {
	const bytes = new Uint8Array(image);
	if (bytes.length > MAX_PAGE_BYTES) throw new RangeError('That picture is too large.');
	if (!isJpeg(bytes)) throw new TypeError('A page’s picture must be a JPEG.');
	// The first drawing of a page stands: pages are shared by address, so nobody's later upload replaces what others' tables show.
	const key = await pdfPageCopyKey(address, page);
	if (await bucket.head(key)) return;
	await bucket.put(key, image, { httpMetadata: { contentType: 'image/jpeg' }, customMetadata: { url: address.slice(0, 1000), width: String(PDF_PAGE_COPY) } });
}

/** Keeps one page's picture. The bytes must be a JPEG no larger than `MAX_PAGE_BYTES`. */
export async function keepPdfPage(bucket: R2Bucket, address: string, page: number, image: ArrayBuffer, size: { w: number; h: number; pages: number }): Promise<RenderedPage> {
	const bytes = new Uint8Array(image);
	if (bytes.length > MAX_PAGE_BYTES) throw new RangeError('That picture is too large.');
	if (!isJpeg(bytes)) throw new TypeError('A page’s picture must be a JPEG.');
	// As above: the first drawing of a page stands.
	const key = await pdfPageKey(address, page);
	const had = await bucket.head(key);
	if (had) return { page, src: pdfPageSrc(address, page), w: Number(had.customMetadata?.width) || size.w, h: Number(had.customMetadata?.height) || size.h, pages: Number(had.customMetadata?.pages) || size.pages };
	await bucket.put(key, image, {
		httpMetadata: { contentType: 'image/jpeg' },
		customMetadata: { url: address.slice(0, 1000), width: String(size.w), height: String(size.h), pages: String(size.pages), renderedAt: new Date().toISOString() }
	});
	return { page, src: pdfPageSrc(address, page), ...size };
}

const PDF_NAME = /\.pdf$/i;

/**
 * Whether an address serves a PDF or a web page. A name ending `.pdf` settles it; otherwise the
 * address is asked what it sends (arXiv's `/pdf/1706.03762` has no ending). Anything unclear is a page.
 */
export async function renderKind(address: string, fetcher: typeof fetch = fetch): Promise<'pdf' | 'page'> {
	let url: URL;
	try { url = new URL(address); } catch { return 'page'; }
	if (PDF_NAME.test(url.pathname)) return 'pdf';
	try {
		const response = await safePublicStream(address, { headers: { accept: 'text/html,application/pdf;q=0.9,*/*;q=0.5', range: 'bytes=0-1023' }, signal: AbortSignal.timeout(8000) }, fetcher, MAX_PDF_BYTES);
		const type = (response.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
		await response.body?.cancel().catch(() => {});
		return type === 'application/pdf' ? 'pdf' : 'page';
	} catch {
		return 'page';
	}
}

const ARENA_BLOCK = /^https?:\/\/(www\.)?are\.na\/block\/\d+/i;

/**
 * The address to render for a block's address or one given: this site's pages in full, an Are.na
 * block's own file or the link it saved. `pdf` is set when that is already known. Shared by the
 * chat's `table_render` and the table's Screenshot button.
 */
export async function renderTarget(saves: SavesDeps, origin: string, given: string, title?: string): Promise<{ address: string; title?: string; pdf?: boolean } | { error: string }> {
	let address = given.trim();
	let name = title;
	let pdf: boolean | undefined;
	if (address.startsWith('/')) address = new URL(address, origin).href;
	if (ARENA_BLOCK.test(address)) {
		const file = await arenaFile(saves, address).catch(() => null);
		if (file?.file) { address = file.file; pdf = /pdf/i.test(file.type ?? '') || /\.pdf($|\?)/i.test(file.file); if (!pdf) return { error: `That Are.na block is a file of type ${file.type ?? 'unknown'}, which can’t be rendered: only PDFs and web pages can.` }; }
		else if (file?.source) address = file.source;
		name ??= file?.title;
	}
	const safe = renderAddress(address);
	if (!safe) return { error: 'Only public https addresses can be rendered.' };
	return { address: safe, title: name, pdf };
}
