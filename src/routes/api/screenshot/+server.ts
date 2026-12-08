import type { RequestHandler } from './$types';
import { cachedFullScreenshot, cachedScreenshot, captureScreenshot, screenshotSize, copyWidth, fullScreenshot, fullScreenshotCopy, ScreenshotError, screenshotTarget, type ScreenshotEnvironment } from '$lib/server/screenshot';
import { publicUrl, safePublicFetch } from '$lib/server/net/public-fetch';
import { cachedScreenshotText, screenshotText } from '$lib/server/screenshot-text';
import { viewerOf } from '$lib/server/accounts/session';
import { rateLimited } from '$lib/server/rate-limit';

const picture = (imageData: ArrayBuffer | ReadableStream, status: 'HIT' | 'MISS', type = 'image/png') =>
	new Response(imageData, {
		headers: { 'Content-Type': type, 'Cache-Control': 'public, max-age=604800', 'X-Cache-Status': status, 'X-Content-Type-Options': 'nosniff' }
	});

const failure = (error: string, status = 500) => Response.json({ error }, { status });

/**
 * A page's screenshot: `?url=` its first screen, `&full=1` the whole page top to bottom (what the
 * table's render puts on a table). Anyone is served a whole-page capture already kept; only
 * someone signed in has a new one taken, of public addresses only. `&w=` asks for a whole page's
 * lighter copy at about that width (`SCREENSHOT_COPIES`). `&full=1&size=1` answers only how big the
 * whole-page capture is, or will probably be (`screenshotSize`), so its place can be drawn near
 * that size while it is taken. `&full=1&text=1` answers the words of a kept capture and where they
 * lie in it (`screenshotText`), so they can be selected over the picture.
 */
export const GET: RequestHandler = async ({ url, platform, request }) => {
	const targetUrl = url.searchParams.get('url');
	if (!targetUrl) return failure('URL parameter required', 400);

	// Public web pages only.
	const normalizedUrl = screenshotTarget(targetUrl);
	if (!normalizedUrl) return failure('Invalid URL', 400);

	const env: ScreenshotEnvironment = platform?.env ?? {};
	if (url.searchParams.has('full') && url.searchParams.has('text')) {
		const kept = await cachedScreenshotText(env, normalizedUrl);
		if (kept) return Response.json(kept, { headers: { 'cache-control': 'public, max-age=604800' } });
		if (!(await viewerOf(request, platform?.env).catch(() => null))) return failure('That page’s words haven’t been read.', 404);
		const text = await screenshotText(env, normalizedUrl);
		return text ? Response.json(text, { headers: { 'cache-control': 'public, max-age=604800' } }) : failure('That page’s words couldn’t be read.', 404);
	}
	if (url.searchParams.has('full') && url.searchParams.has('size')) {
		const signedIn = !!(await viewerOf(request, platform?.env).catch(() => null));
		const kept = await cachedFullScreenshot(env, normalizedUrl);
		if (kept) return Response.json({ w: kept.width, h: kept.height, guessed: false });
		if (!signedIn) return failure('No screenshot of that page has been taken.', 404);
		try { publicUrl(normalizedUrl); } catch { return failure('Only public https pages can be captured.', 400); }
		const size = await screenshotSize(env, normalizedUrl, (address, init) => safePublicFetch(address, init));
		return size ? Response.json(size, { headers: { 'cache-control': 'no-store' } }) : failure('That page’s size couldn’t be guessed.', 404);
	}
	if (url.searchParams.has('full')) {
		try {
			let kept = await cachedFullScreenshot(env, normalizedUrl);
			if (!kept) {
				if (!(await viewerOf(request, platform?.env))) return failure('No screenshot of that page has been taken.', 404);
				try { publicUrl(normalizedUrl); } catch { return failure('Only public https pages can be captured.', 400); }
				kept = await fullScreenshot(env, normalizedUrl);
				// Its words are read while it is looked at, so they are ready to select by the time anyone tries.
				const reading = screenshotText(env, normalizedUrl).catch(() => null);
				(platform as { ctx?: ExecutionContext } | undefined)?.ctx?.waitUntil(reading);
			}
			// Drawn small (`&w=`), a lighter copy: the capture itself is more than a phone will hold.
			const width = copyWidth(url.searchParams.get('w'));
			if (width) {
				const sized = await fullScreenshotCopy(env, kept, width);
				if (!sized) return failure('No screenshot of that page has been taken.', 404);
				const response = picture(sized.body, kept.cached ? 'HIT' : 'MISS', 'image/jpeg');
				// Which was sent: the copy asked for, or the capture itself and why. A capture sent in a copy's place isn't kept by browsers, so the copy is asked for again.
				response.headers.set('X-Screenshot-Copy', sized.copy ? String(width) : `capture; ${(sized.why ?? '').replace(/[^\x20-\x7e]/g, '?')}`);
				if (!sized.copy) response.headers.set('Cache-Control', 'no-store');
				return response;
			}
			const stored = await env.SCREENSHOTS?.get(kept.key);
			if (!stored) return failure('No screenshot of that page has been taken.', 404);
			return picture(stored.body, kept.cached ? 'HIT' : 'MISS', 'image/jpeg');
		} catch (error) {
			if (error instanceof ScreenshotError) return failure(error.message);
			console.error('Screenshot capture error:', error);
			return failure('Screenshot capture failed');
		}
	}

	const cached = await cachedScreenshot(env, normalizedUrl);
	if (cached) return picture(cached, 'HIT');

	// A fresh capture runs a browser and stores a file: a visitor gets a limited number a minute.
	const limited = await rateLimited(platform?.env?.FETCH_RATE_LIMITER, request, 'screenshot');
	if (limited) return limited;

	try {
		return picture(await captureScreenshot(env, normalizedUrl), 'MISS');
	} catch (error) {
		if (error instanceof ScreenshotError) return failure(error.message);
		console.error('Screenshot capture error:', error);
		return failure('Screenshot capture failed');
	}
};
