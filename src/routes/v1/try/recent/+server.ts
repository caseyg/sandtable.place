import type { RequestHandler } from './$types';
import { estimateAll, recentPublic, SITES, TryError, type Site } from '$lib/server/pile/try';
import { API_HEADERS } from '$lib/server/pile/v1';
import { rateLimited } from '$lib/server/rate-limit';

export const prerender = false;

/**
 * `GET /v1/try/recent?site=bluesky&user=name`: someone's newest public saves on a site, to pick one
 * to try Sandpile on, and how many they have there in all. Needs no key: it only reads what anyone
 * can see, and costs nothing but the site's own answer.
 */
export const GET: RequestHandler = async ({ url, request, platform }) => {
	try {
		const slow = await rateLimited(platform?.env?.FETCH_RATE_LIMITER, request, 'try-recent');
		if (slow) throw new TryError('rate_limited', 'Too many lookups from here. Try again in a minute.', 429);
		const site = url.searchParams.get('site') as Site;
		if (!SITES.includes(site)) throw new TryError('site_invalid', `site is one of ${SITES.join(', ')}.`);
		const found = await recentPublic(site, url.searchParams.get('user') ?? '');
		return Response.json({ object: 'list', ...found, estimate_all: estimateAll(found.total) }, { headers: API_HEADERS });
	} catch (error) {
		if (error instanceof TryError) return Response.json(error.body(), { status: error.status, headers: API_HEADERS });
		console.error(JSON.stringify({ event: 'try_recent_failed', message: error instanceof Error ? error.message : String(error) }));
		return Response.json({ error: { type: 'api_error', code: 'unavailable', message: 'That didn’t work just now. Try again.' } }, { status: 502, headers: API_HEADERS });
	}
};
export const OPTIONS: RequestHandler = () => new Response(null, { status: 204, headers: API_HEADERS });
