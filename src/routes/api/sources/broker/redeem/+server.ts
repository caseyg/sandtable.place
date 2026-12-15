import type { RequestHandler } from './$types';
import { PRIVATE } from '$lib/server/accounts/session';
import { isBrokerSource, redeemBroker } from '$lib/server/sources/broker';
import { rateLimited } from '$lib/server/rate-limit';

export const prerender = false;

/** `{ source, code, verifier }` from another copy's server: the sign-in its person finished here, once. */
export const POST: RequestHandler = async ({ request, platform }) => {
	const limited = await rateLimited(platform?.env?.FETCH_RATE_LIMITER, request, 'broker');
	if (limited) return limited;
	const body = (await request.json().catch(() => null)) as { source?: unknown; code?: unknown; verifier?: unknown } | null;
	if (!isBrokerSource(body?.source)) return Response.json({ error: 'No such source.' }, { status: 400, headers: PRIVATE });
	const connected = await redeemBroker(platform?.env ?? {}, body.source, body.code, body.verifier);
	if (!connected) return Response.json({ error: 'That code is used, expired or not yours.' }, { status: 400, headers: PRIVATE });
	return Response.json(connected, { headers: PRIVATE });
};
