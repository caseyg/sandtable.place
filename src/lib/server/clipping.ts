/**
 * Clippings (`$lib/table-clipping`): a passage photographed on its page, in the page's own type,
 * cut to the shape of the words, kept in R2 without expiry. Browser Rendering opens the page at a
 * phone's width, `clipScript` finds the words and clips the page down to them, and the box it
 * leaves is what the screenshot is of.
 */
import { CLIP_MARK, CLIP_MAX_TEXT, CLIP_SCALE, CLIP_VERSION, CLIP_VIEWPORT, clipPage, clipScript, pngSize } from '../table-clipping';
import { addressHash, ScreenshotError, screenshotTarget, type ScreenshotEnvironment } from './screenshot';

/** How long the page may take to load, and the words to be found on it, in milliseconds. */
const LOAD_TIMEOUT = 25_000;
const FIND_TIMEOUT = 12_000;
/** The site's own pages are photographed where the browser can reach them: production. */
export const SITE_ORIGIN = 'https://caseyagollan.com';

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
export async function clipping(env: ScreenshotEnvironment, page: string, text: string, options: { refresh?: boolean; fetcher?: typeof fetch } = {}): Promise<Clipping> {
	if (!env.SCREENSHOTS) throw new ScreenshotError('There is nowhere to keep clippings here.');
	if (!options.refresh) { const kept = await cachedClipping(env, page, text); if (kept) return kept; }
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
	const key = await clippingKey(page, text);
	await env.SCREENSHOTS.put(key, image, {
		httpMetadata: { contentType: 'image/png' },
		customMetadata: { url: page.slice(0, 1000), text: encodeURIComponent(text.slice(0, 120)), capturedAt: new Date().toISOString(), width: String(size.width), height: String(size.height) }
	});
	return { key, ...size, cached: false };
}
