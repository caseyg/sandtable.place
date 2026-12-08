/** Screenshots of cited pages, captured with Browser Rendering and kept in R2 without expiry. */
import { publicUrl } from './net/public-fetch';
import { SCREENSHOT_COPIES } from '../table-render';
/** A web address as typed, if it is one: http or https, with no sign-in in it. */
export function httpUrl(value: unknown): string | null {
	if (typeof value !== 'string' || value.length > 2048) return null;
	try {
		const url = new URL(value.trim());
		if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
		if (url.username || url.password) return null;
		return url.href;
	} catch {
		return null;
	}
}

export interface ScreenshotEnvironment {
	SCREENSHOTS?: R2Bucket;
	/** Makes a whole-page screenshot's lighter copies; without it the capture itself is served. */
	IMAGES?: ImagesBinding;
	CLOUDFLARE_ACCOUNT_ID?: string;
	CLOUDFLARE_API_TOKEN?: string;
}

/** The old key: a 32-bit hash, which two addresses can share. Only read now, and only when the stored address matches. */
function legacyHash(url: string): string {
	let hash = 0;
	for (let i = 0; i < url.length; i++) {
		hash = ((hash << 5) - hash) + url.charCodeAt(i);
		hash = hash & hash;
	}
	return Math.abs(hash).toString(36);
}
const legacyKey = (normalizedUrl: string) => `screenshots/${legacyHash(normalizedUrl)}.png`;

/** Where an address's screenshot is kept: named by its SHA-256, so no other address can take its place. */
export async function screenshotKey(normalizedUrl: string): Promise<string> {
	const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(normalizedUrl)));
	return `screenshots/v2/${Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('')}.png`;
}

/**
 * The address as it may be screenshotted: a public web page. Anything else (other schemes,
 * addresses with sign-ins, bare IPs, local names) is refused before the browser is asked.
 */
export function screenshotTarget(value: string): string | null {
	const address = httpUrl(value);
	if (!address) return null;
	try {
		// The same hostname rules as every other fetch the site makes for someone; http pages are allowed.
		publicUrl(address.replace(/^http:/, 'https:'));
		return address;
	} catch {
		return null;
	}
}

export async function cachedScreenshot(env: ScreenshotEnvironment, normalizedUrl: string): Promise<ArrayBuffer | null> {
	if (!env.SCREENSHOTS) return null;
	try {
		const cached = await env.SCREENSHOTS.get(await screenshotKey(normalizedUrl));
		if (cached) return await cached.arrayBuffer();
		const old = await env.SCREENSHOTS.get(legacyKey(normalizedUrl));
		if (!old) return null;
		if (old.customMetadata?.url !== normalizedUrl) { await old.body.cancel(); return null; }
		return await old.arrayBuffer();
	} catch (e) {
		console.error('R2 read error:', e);
		return null;
	}
}

export class ScreenshotError extends Error {}

/** How long a page's first screen is given to settle before it is taken as it stands, in milliseconds. */
export const FIRST_SCREEN_SETTLE = 4_000;

/** Captures a fresh screenshot and stores it; throws `ScreenshotError` when it can't. */
export async function captureScreenshot(env: ScreenshotEnvironment, normalizedUrl: string): Promise<ArrayBuffer> {
	const accountId = env.CLOUDFLARE_ACCOUNT_ID;
	const apiToken = env.CLOUDFLARE_API_TOKEN;
	if (!accountId || !apiToken) throw new ScreenshotError('Browser Rendering API not configured');
	const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${accountId}/browser-rendering/screenshot`, {
		method: 'POST',
		headers: { Authorization: `Bearer ${apiToken}`, 'Content-Type': 'application/json' },
		body: JSON.stringify({
			url: normalizedUrl,
			viewport: { width: 1280, height: 800 },
			screenshotOptions: { type: 'png', clip: { x: 0, y: 0, width: 1280, height: 800 } },
			// The first screen is up long before a page with ads and trackers goes quiet: give it a few
			// seconds to settle, then take it as it stands (`bestAttempt`) instead of failing at 15.
			gotoOptions: { waitUntil: 'networkidle2', timeout: FIRST_SCREEN_SETTLE },
			bestAttempt: true
		})
	});
	if (!response.ok) {
		console.error('Browser Rendering API error:', response.status, await response.text());
		throw new ScreenshotError('Failed to capture screenshot');
	}
	const imageData = await response.arrayBuffer();
	if (env.SCREENSHOTS) {
		try {
			await env.SCREENSHOTS.put(await screenshotKey(normalizedUrl), imageData, {
				httpMetadata: { contentType: 'image/png' },
				customMetadata: { url: normalizedUrl, capturedAt: new Date().toISOString() }
			});
		} catch (e) {
			console.error('R2 write error:', e);
		}
	}
	return imageData;
}

/** Makes sure a screenshot is cached, capturing one if needed. Never throws. */
export async function warmScreenshot(env: ScreenshotEnvironment, url: string): Promise<boolean> {
	try {
		const normalizedUrl = screenshotTarget(url);
		if (!normalizedUrl) return false;
		if (await cachedScreenshot(env, normalizedUrl)) return true;
		await captureScreenshot(env, normalizedUrl);
		return true;
	} catch {
		return false;
	}
}

// ---------------------------------------------------------------- whole pages

/** The widest a page is drawn, in CSS pixels: a desktop layout. */
export const FULL_WIDTH = 1280;
/** The longest a kept capture is, in pixels: the most `IMAGES` will read, so every capture can have lighter copies. */
export const FULL_MAX_HEIGHT = 12_000;
/**
 * How long a whole page is given to settle before it is taken as it stands, in milliseconds. A news or
 * magazine page never goes quiet: waiting for it to took 20 to 60 seconds, for a picture no different.
 */
export const FULL_SETTLE = 8_000;

export interface FullScreenshot { key: string; width: number; height: number; bytes: number; cached: boolean }

const hex = (bytes: ArrayBuffer) => [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
/** A short, stable name for an address: the start of its SHA-256. */
export async function addressHash(address: string): Promise<string> {
	return hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(address))).slice(0, 32);
}

export const fullScreenshotKey = async (normalizedUrl: string) => `screenshots/full/${await addressHash(normalizedUrl)}.jpg`;

/** A JPEG's width and height, from its frame header; null for anything else. */
export function jpegSize(data: ArrayBuffer | Uint8Array): { width: number; height: number } | null {
	const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
	if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
	let at = 2;
	while (at + 9 < bytes.length) {
		if (bytes[at] !== 0xff) return null;
		const marker = bytes[at + 1];
		if (marker === 0xff) { at++; continue; }
		// Start-of-frame markers carry the size; C4, C8 and CC are tables, not frames.
		if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return { height: (bytes[at + 5] << 8) | bytes[at + 6], width: (bytes[at + 7] << 8) | bytes[at + 8] };
		if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) { at += 2; continue; }
		at += 2 + ((bytes[at + 2] << 8) | bytes[at + 3]);
	}
	return null;
}

/** A whole-page screenshot already kept, with its size, or null. */
export async function cachedFullScreenshot(env: ScreenshotEnvironment, normalizedUrl: string): Promise<FullScreenshot | null> {
	if (!env.SCREENSHOTS) return null;
	const key = await fullScreenshotKey(normalizedUrl);
	const found = await env.SCREENSHOTS.head(key).catch(() => null);
	const width = Number(found?.customMetadata?.width), height = Number(found?.customMetadata?.height);
	return found && width > 0 && height > 0 ? { key, width, height, bytes: found.size, cached: true } : null;
}

/**
 * A screenshot of a whole page, top to bottom, as a JPEG kept in R2: the one already there, or a
 * fresh capture (`refresh` always captures). The page is given until its network goes quiet, or
 * `FULL_SETTLE` if that comes first, and is then taken as it stands.
 * Throws `ScreenshotError` when it can't. The caller checks the address is a public one.
 */
export async function fullScreenshot(env: ScreenshotEnvironment, normalizedUrl: string, options: { refresh?: boolean; fetcher?: typeof fetch } = {}): Promise<FullScreenshot> {
	if (!env.SCREENSHOTS) throw new ScreenshotError('There is nowhere to keep screenshots here.');
	if (!options.refresh) { const kept = await cachedFullScreenshot(env, normalizedUrl); if (kept) return kept; }
	const accountId = env.CLOUDFLARE_ACCOUNT_ID, apiToken = env.CLOUDFLARE_API_TOKEN;
	if (!accountId || !apiToken) throw new ScreenshotError('Screenshots aren’t set up here: this deployment has no Browser Rendering token (CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN).');
	const capture = (waitUntil: string, shot: Record<string, unknown> = { fullPage: true }) => (options.fetcher ?? fetch)(`https://api.cloudflare.com/client/v4/accounts/${accountId}/browser-rendering/screenshot`, {
		method: 'POST',
		headers: { Authorization: `Bearer ${apiToken}`, 'Content-Type': 'application/json' },
		body: JSON.stringify({
			url: normalizedUrl,
			viewport: { width: FULL_WIDTH, height: 800 },
			screenshotOptions: { type: 'jpeg', quality: 80, ...shot },
			gotoOptions: { waitUntil, timeout: FULL_SETTLE },
			bestAttempt: true
		})
	});
	let response = await capture('networkidle2');
	if (!response.ok) {
		console.warn(JSON.stringify({ event: 'full_screenshot_retry', status: response.status, detail: (await response.text()).slice(0, 200) }));
		response = await capture('domcontentloaded');
	}
	if (!response.ok) {
		console.error('Browser Rendering API error:', response.status, (await response.text()).slice(0, 300));
		throw new ScreenshotError(response.status === 429 ? 'Too many screenshots just now; try again in a minute.' : 'That page couldn’t be captured.');
	}
	let image = await response.arrayBuffer();
	let size = jpegSize(image);
	if (!size) throw new ScreenshotError('That page couldn’t be captured.');
	// A page longer than lighter copies can be made of is taken again from its top to that length;
	// if that can't be done, the long capture stands.
	if (size.height > FULL_MAX_HEIGHT) {
		const top = await capture('domcontentloaded', { clip: { x: 0, y: 0, width: size.width, height: FULL_MAX_HEIGHT } }).catch(() => null);
		const cut = top?.ok ? await top.arrayBuffer() : null;
		const cutSize = cut && jpegSize(cut);
		if (cut && cutSize && cutSize.height <= FULL_MAX_HEIGHT) { image = cut; size = cutSize; }
	}
	const key = await fullScreenshotKey(normalizedUrl);
	// Copies of an earlier capture are of a page that has since changed.
	await env.SCREENSHOTS.delete(SCREENSHOT_COPIES.map((width) => copyKey(key, width))).catch(() => {});
	await env.SCREENSHOTS.put(key, image, {
		httpMetadata: { contentType: 'image/jpeg' },
		customMetadata: { url: normalizedUrl.slice(0, 1000), capturedAt: new Date().toISOString(), width: String(size.width), height: String(size.height) }
	});
	return { key, ...size, bytes: image.byteLength, cached: false };
}

/**
 * How tall a page probably is at `FULL_WIDTH`, from its markup alone, before a browser has drawn it:
 * its words as lines of a reading column, its pictures, and a header and footer around them. Only a
 * guess, so the screenshot's place on a table starts near the size its picture will be; never more
 * than a capture is kept at (`FULL_MAX_HEIGHT`).
 */
export function guessPageHeight(html: string): number {
	const body = html.replace(/<head[\s\S]*?<\/head>/i, '').replace(/<(script|style|noscript|svg|template)\b[\s\S]*?<\/\1>/gi, ' ');
	const words = body.replace(/<[^>]+>/g, ' ').replace(/&[#\w]+;/g, ' ').replace(/\s+/g, ' ').trim().length;
	const pictures = Math.min(40, (body.match(/<(img|picture|video|iframe)\b/gi) ?? []).length);
	// About 80 characters to a 30-pixel line in a page's reading column; a picture takes about 400.
	const guess = 900 + (words / 80) * 30 + pictures * 400;
	return Math.round(Math.max(800, Math.min(FULL_MAX_HEIGHT, guess)));
}

/** A page's whole-page screenshot size: the kept capture's, or a guess from its markup (`guessPageHeight`); null when neither can be had. */
export async function screenshotSize(env: ScreenshotEnvironment, normalizedUrl: string, fetcher: (url: string, init?: RequestInit) => Promise<Response>): Promise<{ w: number; h: number; guessed: boolean } | null> {
	const kept = await cachedFullScreenshot(env, normalizedUrl);
	if (kept) return { w: kept.width, h: kept.height, guessed: false };
	const response = await fetcher(normalizedUrl, { headers: { accept: 'text/html' }, signal: AbortSignal.timeout(3000) }).catch(() => null);
	if (!response?.ok || !/html/i.test(response.headers.get('content-type') ?? '')) return null;
	const html = await response.text().catch(() => '');
	return html ? { w: FULL_WIDTH, h: guessPageHeight(html), guessed: true } : null;
}

const copyKey = (key: string, width: number) => `${key.replace(/\.jpg$/, '')}.w${width}.jpg`;

/** The copy width asked for by `&w=`: the narrowest kept copy at least that wide, or null for the capture itself. */
export function copyWidth(asked: string | null): number | null {
	const wanted = Number(asked);
	if (!asked || !Number.isFinite(wanted) || wanted <= 0) return null;
	return SCREENSHOT_COPIES.find((width) => width >= wanted) ?? null;
}

/**
 * A kept whole-page screenshot at a lighter width (one of `SCREENSHOT_COPIES`), for drawing it
 * small: a phone can't hold the capture itself. A copy is made once, by `IMAGES`, and kept beside
 * the capture. Where it can't be made (no `IMAGES`, or a capture too long for it), the capture
 * itself is answered, and `copy` says which was.
 */
export async function fullScreenshotCopy(env: ScreenshotEnvironment, kept: FullScreenshot, width: number): Promise<{ body: ReadableStream | ArrayBuffer; copy: boolean; why?: string } | null> {
	if (!env.SCREENSHOTS) return null;
	const key = copyKey(kept.key, width);
	const copy = width < kept.width ? await env.SCREENSHOTS.get(key).catch(() => null) : null;
	if (copy) return { body: copy.body, copy: true };
	const stored = await env.SCREENSHOTS.get(kept.key);
	if (!stored) return null;
	if (!env.IMAGES || width >= kept.width) return { body: stored.body, copy: false, why: env.IMAGES ? 'no narrower' : 'no IMAGES' };
	const capture = await stored.arrayBuffer();
	try {
		const made = await (await env.IMAGES.input(new Blob([capture]).stream()).transform({ width }).output({ format: 'image/jpeg', quality: 80 })).response().arrayBuffer();
		if (!jpegSize(made)) throw new Error('not a JPEG');
		await env.SCREENSHOTS.put(key, made, { httpMetadata: { contentType: 'image/jpeg' }, customMetadata: { of: kept.key, width: String(width) } });
		return { body: made, copy: true };
	} catch (error) {
		console.warn(JSON.stringify({ event: 'full_screenshot_copy_failed', width, height: kept.height, detail: String(error).slice(0, 200) }));
		return { body: capture, copy: false, why: String(error).slice(0, 200) };
	}
}
