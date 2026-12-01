import type { RequestHandler } from './$types';
import { viewerOf } from '$lib/server/accounts/session';
import { publicUrl } from '$lib/server/net/public-fetch';
import { rateLimited } from '$lib/server/rate-limit';
import { unfurl } from '$lib/server/net/unfurl';

export const prerender = false;

const failure = (error: string, status: number) => Response.json({ error }, { status, headers: { 'cache-control': 'no-store' } });

/**
 * `?url=`: what a pasted link's page says it is (`PageCard`): its title, a line about it, whose
 * site and the picture it shares. For someone signed in, of public https pages only; the same
 * page's card is served from Cloudflare's cache for a day.
 */
export const GET: RequestHandler = async ({ url, request, platform }) => {
	const target = url.searchParams.get('url') ?? '';
	let page: URL;
	try {
		page = new URL(target);
		if (page.protocol === 'http:' && !page.port) page.protocol = 'https:';
		publicUrl(page.href);
	} catch {
		return failure('Only public https pages can be read.', 400);
	}
	if (!(await viewerOf(request, platform?.env))) return failure('Sign in to read pages.', 401);

	// The card is the same whoever asks: kept under the page's address alone, never with who asked.
	const cache = (globalThis as { caches?: { default?: Cache } }).caches?.default;
	const key = new Request(`https://sandtable.place/api/unfurl?url=${encodeURIComponent(page.href)}`);
	const kept = await cache?.match(key).catch(() => undefined);
	if (kept) return new Response(kept.body, { headers: { 'content-type': 'application/json', 'cache-control': 'private, max-age=86400', 'x-cache-status': 'HIT' } });

	const limited = await rateLimited(platform?.env?.FETCH_RATE_LIMITER, request, 'unfurl');
	if (limited) return limited;
	const card = await unfurl(page.href).catch(() => null);
	if (!card) return failure('That page couldn’t be read.', 404);
	const body = JSON.stringify(card);
	await cache?.put(key, new Response(body, { headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=86400' } })).catch(() => undefined);
	return new Response(body, { headers: { 'content-type': 'application/json', 'cache-control': 'private, max-age=86400', 'x-cache-status': 'MISS' } });
};
