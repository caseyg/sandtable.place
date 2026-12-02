import { redirect } from '@sveltejs/kit';
import { adoptPerson, askHome, signinHome, STATE_COOKIE } from '$lib/server/accounts/preview-signin';
import { SESSION_COOKIE, SESSION_DAYS, startSession } from '$lib/server/accounts/store';
import { safeReturnTo } from '$lib/return-to';
import type { RequestHandler } from './$types';

export const prerender = false;

/** On a preview: back from the live site with a one-time code. See src/lib/server/accounts/preview-signin.ts. */
export const GET: RequestHandler = async ({ url, platform, cookies }) => {
	const env = platform?.env;
	const home = signinHome(env);
	const kept = cookies.get(STATE_COOKIE) ?? '';
	const cut = kept.indexOf('~');
	const state = cut > 0 ? kept.slice(0, cut) : '';
	const returnTo = kept.slice(cut + 1);
	cookies.delete(STATE_COOKIE, { path: '/', secure: true });
	const code = url.searchParams.get('code') ?? '';
	if (!env?.DB || !home || !code) redirect(303, '/signin?preview=failed');
	if (!state || state !== url.searchParams.get('state')) {
		// The cookie set before leaving didn't come back: some in-app browsers drop it.
		console.error(JSON.stringify({ event: 'preview_signin_state', kept: !!state }));
		redirect(303, '/signin?preview=cookie');
	}
	const person = await askHome(home, code, url.origin, env.HOME ? (input, init) => env.HOME!.fetch(new Request(input, init)) : (input, init) => fetch(input, init));
	if (!person) redirect(303, '/signin?preview=failed');
	const user = await adoptPerson(env.DB, person);
	const session = await startSession(env.DB, user.id);
	cookies.set(SESSION_COOKIE, session.token, { path: '/', httpOnly: true, secure: true, sameSite: 'lax', maxAge: SESSION_DAYS * 86400 });
	redirect(303, safeReturnTo(returnTo, url.origin) || '/tables/');
};
