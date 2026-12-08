import type { RequestHandler } from './$types';
import { cachedClipping, clipping, clippingTarget } from '$lib/server/clipping';
import { ScreenshotError, type ScreenshotEnvironment } from '$lib/server/screenshot';
import { publicUrl } from '$lib/server/net/public-fetch';
import { viewerOf } from '$lib/server/accounts/session';

export const prerender = false;

const failure = (error: string, status: number) => Response.json({ error }, { status, headers: { 'cache-control': 'no-store' } });

/**
 * A quote's clipping (`$lib/table-clipping`): `?url=` the page (a site path or a whole address)
 * and `&text=` the words. Anyone is served a clipping already kept, so a table reads the same to
 * visitors; only someone signed in has a new one taken, of public pages only. `&refresh=1`
 * (signed in) takes it again.
 */
export const GET: RequestHandler = async ({ url, platform, request }) => {
	const target = clippingTarget(url.searchParams.get('url') ?? '', url.searchParams.get('text') ?? '');
	if (!target) return failure('A clipping needs a page and words.', 400);
	const env: ScreenshotEnvironment = platform?.env ?? {};
	try {
		const refresh = url.searchParams.has('refresh');
		const signedIn = !!(await viewerOf(request, platform?.env).catch(() => null));
		let kept = refresh && signedIn ? null : await cachedClipping(env, target.page, target.text);
		if (!kept) {
			if (!signedIn) return failure('No clipping of those words has been taken.', 404);
			try { publicUrl(target.page.replace(/^http:/, 'https:')); } catch { return failure('Only public pages can be clipped.', 400); }
			kept = await clipping(env, target.page, target.text, { refresh, waitUntil: (work) => (platform as { ctx?: ExecutionContext } | undefined)?.ctx?.waitUntil(work) });
		}
		const stored = await env.SCREENSHOTS?.get(kept.key);
		if (!stored) return failure('No clipping of those words has been taken.', 404);
		return new Response(stored.body, {
			headers: { 'Content-Type': 'image/png', 'Cache-Control': refresh ? 'no-store' : 'public, max-age=604800', 'X-Cache-Status': kept.cached ? 'HIT' : 'MISS', 'X-Content-Type-Options': 'nosniff' }
		});
	} catch (error) {
		if (error instanceof ScreenshotError) return failure(error.message, 502);
		console.error('Clipping capture error:', error);
		return failure('The clipping couldn’t be taken.', 500);
	}
};
