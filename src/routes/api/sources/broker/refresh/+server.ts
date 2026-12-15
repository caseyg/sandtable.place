import type { RequestHandler } from './$types';
import { PRIVATE } from '$lib/server/accounts/session';
import { refreshForBroker } from '$lib/server/sources/broker';
import { rateLimited } from '$lib/server/rate-limit';

export const prerender = false;

/** `{ source: 'raindrop', refresh }`: new Raindrop tokens for a copy that signed in through here, renewed with this copy's secret. */
export const POST: RequestHandler = async ({ request, platform }) => {
	const limited = await rateLimited(platform?.env?.FETCH_RATE_LIMITER, request, 'broker');
	if (limited) return limited;
	const body = (await request.json().catch(() => null)) as { source?: unknown; refresh?: unknown } | null;
	if (body?.source !== 'raindrop') return Response.json({ error: 'Only Raindrop tokens are renewed.' }, { status: 400, headers: PRIVATE });
	const renewed = await refreshForBroker(platform?.env ?? {}, body.refresh);
	if (!renewed) return Response.json({ error: 'Raindrop needs connecting again.' }, { status: 400, headers: PRIVATE });
	return Response.json(renewed, { headers: PRIVATE });
};
