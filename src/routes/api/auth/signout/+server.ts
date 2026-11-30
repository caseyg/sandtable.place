import type { RequestHandler } from './$types';
import { CLEAR_SESSION, endSession, readCookie, SESSION_COOKIE } from '$lib/server/accounts/store';
import { PRIVATE, sameOrigin } from '$lib/server/accounts/session';

export const prerender = false;

export const POST: RequestHandler = async ({ request, platform }) => {
	if (!sameOrigin(request)) return Response.json({ error: 'Forbidden' }, { status: 403, headers: PRIVATE });
	if (platform?.env?.DB) await endSession(platform.env.DB, readCookie(request, SESSION_COOKIE));
	return Response.json({ signedOut: true }, { headers: { ...PRIVATE, 'set-cookie': CLEAR_SESSION } });
};
