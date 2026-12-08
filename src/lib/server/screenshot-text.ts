/**
 * The words of a whole-page screenshot, where they lie in it: every line of the page's text, as its
 * words and its box, in the capture's pixels. The table lays them, unseen, over the picture so they
 * can be selected as if the picture were the page (Live Text, in a browser's terms); what is selected
 * becomes a clipping (`$lib/table-clipping`). Read by Browser Rendering at the capture's own width
 * (`FULL_WIDTH`), kept beside the capture in R2.
 */
import { cachedFullScreenshot, FULL_MAX_HEIGHT, FULL_WIDTH, type ScreenshotEnvironment } from './screenshot';

/** One line of a page's text: its words, and its box in CSS pixels from the page's top left. */
export interface TextLine { s: string; x: number; y: number; w: number; h: number }
export interface ScreenshotText { width: number; height: number; lines: TextLine[] }

/** The id of the JSON `TEXT_IN_PAGE` leaves in the page. */
export const TEXT_MARK = 'table-screenshot-text';
/** The most lines kept: a long page's text, many times over. */
const MOST_LINES = 8000;

/**
 * Run in the page: lets its pictures and type arrive, then measures every word of its visible text
 * down to `tall` pixels and gathers the words into lines (words of one block at one height, left to
 * right). Leaves them as JSON (`#mark`). Kept as text so a bundler can't change what runs in the page.
 */
export const TEXT_IN_PAGE = String.raw`async function screenshotText(mark, tall, most) {
	const wait = (ms) => new Promise((done) => setTimeout(done, ms));
	const root = document.documentElement;
	if (!document.body) return;
	for (const img of Array.from(document.images)) if (img.loading === 'lazy') img.loading = 'eager';
	const pending = Array.from(document.images).filter((img) => !img.complete).map((img) => new Promise((done) => { img.addEventListener('load', done); img.addEventListener('error', done); }));
	await Promise.race([Promise.all([document.fonts ? document.fonts.ready : null, ...pending]), wait(1500)]);
	const origin = root.getBoundingClientRect();
	const lines = [];
	let line = null;
	const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
	const range = document.createRange();
	for (let node = walker.nextNode(); node && lines.length < most; node = walker.nextNode()) {
		const parent = node.parentElement;
		if (!parent || /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|TEXTAREA|TITLE|OPTION|SELECT)$/.test(parent.tagName) || !node.data.trim()) continue;
		if (typeof parent.checkVisibility === 'function' && !parent.checkVisibility({ checkVisibilityCSS: true, checkOpacity: true })) continue;
		const block = parent.closest('p, li, blockquote, h1, h2, h3, h4, h5, h6, figcaption, dd, dt, pre, td, th, div, section, article, header, footer, nav') || document.body;
		for (const found of node.data.matchAll(/\S+/g)) {
			range.setStart(node, found.index);
			range.setEnd(node, found.index + found[0].length);
			const box = range.getBoundingClientRect();
			if (box.width < 0.5 || box.height < 0.5) continue;
			const x = box.left - origin.left, y = box.top - origin.top;
			if (y > tall) continue;
			const same = line && line.block === block && Math.abs(line.y - y) < box.height / 2 && x >= line.x + line.w - 2;
			if (same) {
				// Words that touch (a link's end and the stop after it) are one word.
				line.s += (x - (line.x + line.w) > box.height * 0.12 ? ' ' : '') + found[0];
				line.w = Math.max(line.w, x + box.width - line.x);
				line.h = Math.max(line.h, box.height);
			} else {
				if (line) lines.push(line);
				line = { block, s: found[0], x, y, w: box.width, h: box.height };
			}
		}
	}
	if (line) lines.push(line);
	const out = document.createElement('script');
	out.type = 'application/json';
	out.id = mark;
	out.textContent = JSON.stringify({
		width: Math.max(root.scrollWidth, origin.width),
		height: Math.max(root.scrollHeight, origin.height),
		lines: lines.slice(0, most).map((one) => ({ s: one.s, x: Math.round(one.x), y: Math.round(one.y), w: Math.round(one.w), h: Math.round(one.h) }))
	}).replace(/</g, '\\u003c');
	document.body.appendChild(out);
}`;

/** What Browser Rendering is asked for: the page at the capture's width, measured by `TEXT_IN_PAGE`. */
export function screenshotTextRequest(page: string) {
	return {
		url: page,
		viewport: { width: FULL_WIDTH, height: 800 },
		gotoOptions: { waitUntil: 'networkidle2', timeout: 8_000 },
		bestAttempt: true,
		addScriptTag: [{ content: `void (${TEXT_IN_PAGE})(${JSON.stringify(TEXT_MARK)}, ${FULL_MAX_HEIGHT}, ${MOST_LINES});` }],
		waitForSelector: { selector: `#${TEXT_MARK}`, timeout: 12_000 }
	};
}

/** The lines `TEXT_IN_PAGE` left in a page's markup, or null. */
export function textIn(html: string): ScreenshotText | null {
	const found = new RegExp(`<script[^>]*id="${TEXT_MARK}"[^>]*>([\\s\\S]*?)</script>`).exec(html);
	if (!found) return null;
	try {
		const text = JSON.parse(found[1]) as ScreenshotText;
		return Array.isArray(text?.lines) && text.width > 0 ? text : null;
	} catch {
		return null;
	}
}

const textKey = (captureKey: string) => captureKey.replace(/\.jpg$/, '.text.json');

/** A page's screenshot text already kept, or null. */
export async function cachedScreenshotText(env: ScreenshotEnvironment, normalizedUrl: string): Promise<ScreenshotText | null> {
	const kept = await cachedFullScreenshot(env, normalizedUrl);
	const stored = kept && (await env.SCREENSHOTS?.get(textKey(kept.key)).catch(() => null));
	return stored ? ((await stored.json()) as ScreenshotText) : null;
}

/**
 * A page's screenshot text: the kept one, or read now and kept. Only for a page whose whole-page
 * capture is kept: the words are laid over that picture. Null when the page can't be read.
 */
export async function screenshotText(env: ScreenshotEnvironment, normalizedUrl: string, options: { fetcher?: typeof fetch } = {}): Promise<ScreenshotText | null> {
	const kept = await cachedFullScreenshot(env, normalizedUrl);
	if (!kept || !env.SCREENSHOTS) return null;
	const stored = await env.SCREENSHOTS.get(textKey(kept.key)).catch(() => null);
	if (stored) return (await stored.json()) as ScreenshotText;
	if (!env.CLOUDFLARE_ACCOUNT_ID || !env.CLOUDFLARE_API_TOKEN) return null;
	const response = await (options.fetcher ?? fetch)(`https://api.cloudflare.com/client/v4/accounts/${env.CLOUDFLARE_ACCOUNT_ID}/browser-rendering/content`, {
		method: 'POST',
		headers: { Authorization: `Bearer ${env.CLOUDFLARE_API_TOKEN}`, 'Content-Type': 'application/json' },
		body: JSON.stringify(screenshotTextRequest(normalizedUrl))
	});
	if (!response.ok) {
		console.warn(JSON.stringify({ event: 'screenshot_text_failed', status: response.status, detail: (await response.text()).slice(0, 200) }));
		return null;
	}
	const answer = (await response.json()) as { result?: string };
	const text = textIn(typeof answer.result === 'string' ? answer.result : '');
	if (!text) return null;
	await env.SCREENSHOTS.put(textKey(kept.key), JSON.stringify(text), { httpMetadata: { contentType: 'application/json' } });
	return text;
}
