import type { RequestHandler } from './$types';
import { admit, noteProcessed, processLink, SITES, TryError, type Site } from '$lib/server/pile/try';
import { bearer } from '$lib/server/pile/tokens';
import { API_HEADERS } from '$lib/server/pile/v1';

export const prerender = false;

const TRY_HEADERS = { ...API_HEADERS, 'access-control-allow-methods': 'POST, OPTIONS' };

/**
 * `POST /v1/try` with `{ url }`: Sandpile processes one link the way it processes every save, with
 * no account. The first answers a starter key (`pile_…`) good for one more request within a day; send
 * it as `Authorization: Bearer`. Claiming it keeps the same key, on your account.
 */
export const POST: RequestHandler = async ({ request, platform, url }) => {
	try {
		const db = platform?.env?.DB;
		if (!db) throw new TryError('unavailable', 'Sandpile isn’t available right now.', 503);
		const body = (await request.json().catch(() => null)) as { url?: unknown; site?: unknown; user?: unknown } | null;
		if (typeof body?.url !== 'string' || body.url.length > 2000) throw new TryError('url_missing', 'Send { "url": "https://…" }.');
		const given = bearer(request);
		const admitted = await admit(db, request, given);
		const item = await processLink(platform!.env!, body.url, url.origin);
		const site = typeof body.site === 'string' && SITES.includes(body.site as Site) ? body.site : undefined;
		const user = typeof body.user === 'string' ? body.user.slice(0, 120) : undefined;
		await noteProcessed(db, admitted.keyId, item, { site, user });
		return Response.json({
			...item,
			starter_key: { ...(admitted.key ? { key: admitted.key } : {}), remaining: admitted.remaining, claimed: admitted.claimed, expires_at: admitted.expires_at },
			...(admitted.claimed ? {} : { claim_url: admitted.key ? `${url.origin}/start/claim#key=${admitted.key}` : `${url.origin}/start/claim` })
		}, { headers: TRY_HEADERS });
	} catch (error) {
		if (error instanceof TryError) return Response.json(error.body(), { status: error.status, headers: TRY_HEADERS });
		console.error(JSON.stringify({ event: 'try_failed', message: error instanceof Error ? error.message : String(error) }));
		return Response.json({ error: { type: 'api_error', code: 'unavailable', message: 'That didn’t work just now. Try again.' } }, { status: 502, headers: TRY_HEADERS });
	}
};
export const OPTIONS: RequestHandler = () => new Response(null, { status: 204, headers: TRY_HEADERS });
