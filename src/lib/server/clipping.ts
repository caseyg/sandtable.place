/**
 * Clippings (`$lib/table-clipping`): a passage photographed on its page, in the page's own type,
 * cut to the shape of the words, kept in R2 without expiry. Browser Rendering opens the page at a
 * phone's width, `clipScript` finds the words and clips the page down to them, and the box it
 * leaves is what the screenshot is of.
 */
import { CLIP_LAYOUT_MARK, CLIP_MARK, CLIP_MAX_TEXT, CLIP_SCALE, CLIP_VERSION, CLIP_VIEWPORT, clipLayoutScript, clipPage, clipScript, clipWords, pngSize } from '../table-clipping';
import { shapePng, type SelectionShape } from './png-shape';
import { addressHash, FULL_MAX_HEIGHT, ScreenshotError, screenshotTarget, type ScreenshotEnvironment } from './screenshot';

/**
 * How long the page is given to go quiet before it is taken as it stands, and how long the words
 * may take to be found on it, in milliseconds.
 */
const LOAD_TIMEOUT = 5_000;
const FIND_TIMEOUT = 12_000;
/** The site's own pages are photographed where the browser can reach them: production. */
export const SITE_ORIGIN = 'https://sandtable.place';

export interface Clipping { key: string; width: number; height: number; cached: boolean }

/** A clipping's page and words as they are kept: a public address (site paths at production) and squashed words; null for anything else. */
export function clippingTarget(url: string, text: string): { page: string; text: string } | null {
	const words = text.replace(/­/g, '').replace(/\s+/g, ' ').trim().slice(0, CLIP_MAX_TEXT);
	const path = clipPage(url.trim());
	const page = screenshotTarget(/^\/(?!\/)/.test(path) ? SITE_ORIGIN + path : path);
	return page && words.length >= 2 ? { page, text: words } : null;
}

export const clippingKey = async (page: string, text: string) => `clippings/${CLIP_VERSION}/${await addressHash(`${page}\n${text}`)}.png`;

/** A clipping already kept, with its size, or null. */
export async function cachedClipping(env: ScreenshotEnvironment, page: string, text: string): Promise<Clipping | null> {
	if (!env.SCREENSHOTS) return null;
	const key = await clippingKey(page, text);
	const found = await env.SCREENSHOTS.head(key).catch(() => null);
	const width = Number(found?.customMetadata?.width), height = Number(found?.customMetadata?.height);
	return found && width > 0 && height > 0 ? { key, width, height, cached: true } : null;
}

/** What Browser Rendering is asked for: the page at a phone's width, the script that clips it, and the box the script leaves. */
export function clippingRequest(page: string, text: string, waitUntil = 'networkidle2') {
	return {
		url: page,
		viewport: { width: CLIP_VIEWPORT, height: 900, deviceScaleFactor: CLIP_SCALE },
		gotoOptions: { waitUntil, timeout: LOAD_TIMEOUT },
		bestAttempt: true,
		addScriptTag: [{ content: clipScript(text) }],
		waitForSelector: { selector: `#${CLIP_MARK}`, timeout: FIND_TIMEOUT },
		selector: `#${CLIP_MARK}`,
		screenshotOptions: { type: 'png', omitBackground: true }
	};
}

/**
 * A passage's clipping: the one already kept, or a fresh capture (`refresh` always captures).
 * Throws `ScreenshotError` when it can't: the words aren't on the page, or the page won't load.
 * The caller checks the address with `clippingTarget`.
 */
export async function clipping(env: ScreenshotEnvironment, page: string, text: string, options: ClippingOptions = {}): Promise<Clipping> {
	if (!env.SCREENSHOTS) throw new ScreenshotError('There is nowhere to keep clippings here.');
	if (!options.refresh) { const kept = await cachedClipping(env, page, text); if (kept) return kept; }
	const photographed = !options.refresh && !!(await env.SCREENSHOTS.head(`${await partKey(page, 0)}.json`).catch(() => null));
	// Passages are cut from one photograph of their page, taken once for all of them.
	const cut = cutFromPage(env, page, text, options).catch((error) => {
		console.warn(JSON.stringify({ event: 'clipping_cut_failed', detail: String(error).slice(0, 200) }));
		return null;
	});
	// The page has been photographed: the cut is all there is to wait for.
	if (photographed) return (await cut) ?? photographAlone(env, page, text, options);
	// The first passage of a page is also photographed on its own, which can be quicker than the whole
	// page, and whichever arrives first is used. The page's photograph goes on for the passages after it.
	options.waitUntil?.(cut);
	return firstOf(cut, photographAlone(env, page, text, options));
}

export interface ClippingOptions {
	refresh?: boolean;
	fetcher?: typeof fetch;
	/** Keeps work going after the answer has gone: the Worker's `waitUntil`. */
	waitUntil?: (work: Promise<unknown>) => void;
}

/** The cut, if it comes with a clipping before the passage's own photograph is ready; else that photograph, or its error. */
function firstOf(cut: Promise<Clipping | null>, alone: Promise<Clipping>): Promise<Clipping> {
	return new Promise((resolve, reject) => {
		let cutDone = false, aloneFailed = false, failure: unknown;
		cut.then((found) => {
			cutDone = true;
			if (found) resolve(found);
			else if (aloneFailed) reject(failure);
		});
		alone.then(resolve, (error) => {
			aloneFailed = true;
			failure = error;
			if (cutDone) reject(error);
		});
	});
}

/** A passage photographed on its own: its page loaded for it alone, and the words found and clipped there (`clipScript`). */
async function photographAlone(env: ScreenshotEnvironment, page: string, text: string, options: ClippingOptions): Promise<Clipping> {
	const accountId = env.CLOUDFLARE_ACCOUNT_ID, apiToken = env.CLOUDFLARE_API_TOKEN;
	if (!accountId || !apiToken) throw new ScreenshotError('Clippings aren’t set up here: this deployment has no Browser Rendering token (CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN).');
	const capture = (waitUntil: string) => (options.fetcher ?? fetch)(`https://api.cloudflare.com/client/v4/accounts/${accountId}/browser-rendering/screenshot`, {
		method: 'POST',
		headers: { Authorization: `Bearer ${apiToken}`, 'Content-Type': 'application/json' },
		body: JSON.stringify(clippingRequest(page, text, waitUntil))
	});
	let response = await capture('networkidle2');
	if (!response.ok) {
		// A page that never goes quiet is taken as it stands once it has loaded.
		console.warn(JSON.stringify({ event: 'clipping_retry', status: response.status, detail: (await response.text()).slice(0, 200) }));
		response = await capture('load');
	}
	if (!response.ok) {
		console.error('Browser Rendering API error:', response.status, (await response.text()).slice(0, 300));
		throw new ScreenshotError(response.status === 429 ? 'Too many clippings just now; try again in a minute.' : 'Those words couldn’t be found on their page.');
	}
	const image = await response.arrayBuffer();
	const size = pngSize(image);
	if (!size) throw new ScreenshotError('Those words couldn’t be found on their page.');
	return keep(env, page, text, image, size);
}

async function keep(env: ScreenshotEnvironment, page: string, text: string, image: ArrayBuffer, size: { width: number; height: number }): Promise<Clipping> {
	const key = await clippingKey(page, text);
	await env.SCREENSHOTS!.put(key, image, {
		httpMetadata: { contentType: 'image/png' },
		customMetadata: { url: page.slice(0, 1000), text: encodeURIComponent(text.slice(0, 120)), capturedAt: new Date().toISOString(), width: String(size.width), height: String(size.height) }
	});
	return { key, ...size, cached: false };
}

/** How tall one photograph of a page is, in CSS pixels: as long as `IMAGES` will read at `CLIP_SCALE`. */
export const PAGE_PART = FULL_MAX_HEIGHT / CLIP_SCALE;

/** A paragraph-like block of a page as `CLIP_LAYOUT_IN_PAGE` measured it: its folded words and its box, in CSS pixels. */
export interface LaidBlock {
	t: string; x: number; y: number; w: number; h: number; em: number;
	/** For a block of more than one line: where its first line starts and meets the next, and where its last line ends and meets the one before. */
	fl?: number; fb?: number; lr?: number; lt?: number;
}
export interface PageLayout { width: number; height: number; blocks: LaidBlock[] }

/** The measurements `CLIP_LAYOUT_IN_PAGE` left in a page's markup, or null. */
export function layoutIn(html: string): PageLayout | null {
	const found = new RegExp(`<script[^>]*id="${CLIP_LAYOUT_MARK}"[^>]*>([\\s\\S]*?)</script>`).exec(html);
	if (!found) return null;
	try {
		const layout = JSON.parse(found[1]) as PageLayout;
		return Array.isArray(layout?.blocks) && layout.width > 0 ? layout : null;
	} catch {
		return null;
	}
}

/**
 * The block a passage is, on a page as measured: one whose words are the passage's, or begin with
 * them when the passage was cut short at `CLIP_MAX_TEXT`. A passage that is part of a block, or runs
 * across several, is none: cutting out its block would show words that aren't its own.
 */
export function blockOf(layout: PageLayout, text: string): LaidBlock | null {
	const wanted = clipWords(text);
	if (wanted.length < 2) return null;
	const cutShort = text.length >= CLIP_MAX_TEXT - 20;
	return layout.blocks.find((block) => block.t === wanted) ?? (cutShort ? layout.blocks.find((block) => block.t.startsWith(wanted)) : undefined) ?? null;
}

/**
 * Where a block is cut from its part of the page, in that photograph's pixels: its text with a
 * margin of the page's own ground around it, as a selection would show it. Null when the block
 * isn't wholly in that part.
 */
export function cutOf(block: LaidBlock, layout: Pick<PageLayout, 'width'>, part: number): ({ left: number; top: number; width: number; height: number } & { shape?: SelectionShape }) | null {
	const padX = Math.round(block.em * 0.6), padY = Math.round(block.em * 0.5);
	const top = Math.max(0, block.y - padY), bottom = block.y + block.h + padY;
	const from = part * PAGE_PART;
	if (top < from || bottom > from + PAGE_PART) return null;
	const left = Math.max(0, block.x - padX), right = Math.min(Math.max(layout.width, CLIP_VIEWPORT), block.x + block.w + padX);
	if (right - left < 4 || bottom - top < 4) return null;
	const cut = { left: left * CLIP_SCALE, top: (top - from) * CLIP_SCALE, width: (right - left) * CLIP_SCALE, height: (bottom - top) * CLIP_SCALE };
	// Lines that start and end where their words do: the first from its first word, the last to its last.
	const lined = block.fl !== undefined && block.fb !== undefined && block.lr !== undefined && block.lt !== undefined;
	if (!lined) return cut;
	const shape = {
		firstLeft: Math.max(0, block.fl! - padX - left) * CLIP_SCALE,
		firstBottom: (block.fb! - top) * CLIP_SCALE,
		lastRight: Math.min(right - left, block.lr! + padX - left) * CLIP_SCALE,
		lastTop: (block.lt! - top) * CLIP_SCALE
	};
	return { ...cut, shape };
}

/** What Browser Rendering is asked for to photograph one part of a page and measure it. */
export function pagePartRequest(page: string, part: number) {
	const from = part * PAGE_PART;
	return {
		url: page,
		viewport: { width: CLIP_VIEWPORT, height: 900, deviceScaleFactor: CLIP_SCALE },
		gotoOptions: { waitUntil: 'networkidle2', timeout: LOAD_TIMEOUT },
		bestAttempt: true,
		addScriptTag: [{ content: clipLayoutScript(from, from + PAGE_PART) }],
		waitForSelector: { selector: `#${CLIP_LAYOUT_MARK}`, timeout: FIND_TIMEOUT },
		screenshotOptions: { type: 'png', captureBeyondViewport: true, clip: { x: 0, y: from, width: CLIP_VIEWPORT, height: PAGE_PART } }
	};
}

const partKey = async (page: string, part: number) => `clip-pages/${CLIP_VERSION}/${await addressHash(page)}-${part}`;

const decode = (base64: string) => {
	const text = atob(base64);
	const bytes = new Uint8Array(text.length);
	for (let at = 0; at < text.length; at++) bytes[at] = text.charCodeAt(at);
	return bytes;
};

/** Parts of pages being photographed now, so passages asked for together wait for one photograph. */
const photographing = new Map<string, Promise<PageLayout | null>>();

/**
 * One part of a page, photographed and measured, kept in R2 (`clip-pages/`): the picture, and its
 * measurements beside it. Null when the page couldn't be measured.
 */
async function pagePart(env: ScreenshotEnvironment, page: string, part: number, options: { refresh?: boolean; fetcher?: typeof fetch }): Promise<{ key: string; layout: PageLayout } | null> {
	const key = await partKey(page, part);
	if (!options.refresh) {
		const kept = await env.SCREENSHOTS!.get(`${key}.json`).catch(() => null);
		if (kept) return { key, layout: await kept.json<PageLayout>() };
	}
	let taking = photographing.get(key);
	if (!taking) {
		taking = photographPart(env, page, part, key, options).finally(() => photographing.delete(key));
		photographing.set(key, taking);
	}
	const layout = await taking;
	return layout ? { key, layout } : null;
}

async function photographPart(env: ScreenshotEnvironment, page: string, part: number, key: string, options: { fetcher?: typeof fetch }): Promise<PageLayout | null> {
	const started = Date.now();
	const response = await (options.fetcher ?? fetch)(`https://api.cloudflare.com/client/v4/accounts/${env.CLOUDFLARE_ACCOUNT_ID}/browser-rendering/snapshot`, {
		method: 'POST',
		headers: { Authorization: `Bearer ${env.CLOUDFLARE_API_TOKEN}`, 'Content-Type': 'application/json' },
		body: JSON.stringify(pagePartRequest(page, part))
	});
	if (!response.ok) throw new Error(`snapshot ${response.status}: ${(await response.text()).slice(0, 200)}`);
	const answer = (await response.json()) as { result?: { content?: string; screenshot?: string } };
	const layout = layoutIn(answer.result?.content ?? '');
	const picture = answer.result?.screenshot ? decode(answer.result.screenshot) : null;
	if (!layout || !picture || !pngSize(picture)) return null;
	await env.SCREENSHOTS!.put(`${key}.png`, picture, { httpMetadata: { contentType: 'image/png' }, customMetadata: { url: page.slice(0, 1000), capturedAt: new Date().toISOString() } });
	await env.SCREENSHOTS!.put(`${key}.json`, JSON.stringify(layout), { httpMetadata: { contentType: 'application/json' } });
	console.log(JSON.stringify({ event: 'clipping_page_photographed', part, blocks: layout.blocks.length, ms: Date.now() - started }));
	return layout;
}

/**
 * A passage cut out of a photograph of its page (`pagePart`), taken once for every passage of that
 * page: the first passage waits for the page to load, the rest only for the cut. Null when it can't
 * be cut so, and the passage is photographed on its own: there is no `IMAGES` to cut with, the
 * passage isn't a whole block of the page, or it lies across two parts.
 */
async function cutFromPage(env: ScreenshotEnvironment, page: string, text: string, options: ClippingOptions): Promise<Clipping | null> {
	if (!env.IMAGES || !env.SCREENSHOTS || !env.CLOUDFLARE_ACCOUNT_ID || !env.CLOUDFLARE_API_TOKEN) return null;
	const first = await pagePart(env, page, 0, options);
	const found = first && blockOf(first.layout, text);
	if (!first || !found) return null;
	// Which part the block is in comes from the first photograph; where exactly, from the photograph of that part.
	const part = Math.floor(Math.max(0, found.y - found.em) / PAGE_PART);
	const there = part === 0 ? first : await pagePart(env, page, part, options);
	const block = there && blockOf(there.layout, text);
	const cut = block && cutOf(block, there.layout, part);
	if (!there || !cut) return null;
	const stored = await env.SCREENSHOTS.get(`${there.key}.png`);
	if (!stored) return null;
	const { shape, ...trim } = cut;
	const rectangle = await (await env.IMAGES.input(stored.body).transform({ trim }).output({ format: 'image/png' })).response().arrayBuffer();
	const image = shape ? await shapePng(rectangle, shape) : rectangle;
	const size = pngSize(image);
	return size ? keep(env, page, text, image, size) : null;
}
