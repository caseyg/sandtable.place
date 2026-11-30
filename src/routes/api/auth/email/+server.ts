import type { RequestHandler } from './$types';
import { createEmailLink, normalEmail, userByEmail } from '$lib/server/accounts/store';
import { sendSignInLink } from '$lib/server/accounts/email';
import { PRIVATE, sameOrigin } from '$lib/server/accounts/session';
import { safeReturnTo } from '$lib/return-to';
import { rateLimited } from '$lib/server/rate-limit';

export const prerender = false;

/** `{ email, invite?, returnTo? }`: emails a one-time sign-in link. */
export const POST: RequestHandler = async ({ request, platform, url }) => {
	const env = platform?.env;
	if (!env?.DB) return Response.json({ error: 'Sign-in isn’t set up here.' }, { status: 503, headers: PRIVATE });
	if (!sameOrigin(request)) return Response.json({ error: 'Forbidden' }, { status: 403, headers: PRIVATE });
	const limited = await rateLimited(env.SIGNIN_RATE_LIMITER, request, 'signin');
	if (limited) return limited;
	const body = (await request.json().catch(() => null)) as { email?: unknown; invite?: unknown; returnTo?: unknown } | null;
	const email = normalEmail(body?.email);
	if (!email) return Response.json({ error: 'That doesn’t look like an email address.' }, { status: 400, headers: PRIVATE });
	const invite = typeof body?.invite === 'string' ? body.invite.slice(0, 40) : null;
	const returnTo = safeReturnTo(typeof body?.returnTo === 'string' ? body.returnTo : null, url.origin);
	const joining = !(await userByEmail(env.DB, email));
	const made = await createEmailLink(env.DB, email, { invite, returnTo, admin: env.ADMIN_EMAIL });
	if ('refused' in made) return Response.json({ error: 'Sandtable is invite-only for now. Ask someone on it for an invite link.', refused: made.refused }, { status: 403, headers: PRIVATE });
	const link = new URL('/auth/verify', url.origin);
	link.searchParams.set('token', made.token);
	try {
		await sendSignInLink(env, email, link.href, joining);
	} catch (e) {
		console.error(JSON.stringify({ event: 'signin_email_failed', message: e instanceof Error ? e.message : String(e) }));
		return Response.json({ error: 'The email couldn’t be sent. Try again in a moment.' }, { status: 502, headers: PRIVATE });
	}
	return Response.json({ sent: true }, { headers: PRIVATE });
};
