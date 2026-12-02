import { error, redirect } from '@sveltejs/kit';
import { randomToken } from '$lib/server/social/dpop';
import { signinHome, STATE_COOKIE } from '$lib/server/accounts/preview-signin';
import { safeReturnTo } from '$lib/return-to';
import type { RequestHandler } from './$types';

export const prerender = false;

/** On a preview: off to the live site to say who this is. See src/lib/server/accounts/preview-signin.ts. */
export const GET: RequestHandler = async ({ url, platform, cookies, locals }) => {
	const home = signinHome(platform?.env);
	if (!home) error(404, 'Not found');
	const returnTo = safeReturnTo(url.searchParams.get('return'), url.origin) || '/tables/';
	if (locals.viewer) redirect(303, returnTo);
	const state = randomToken(24);
	cookies.set(STATE_COOKIE, `${state}~${returnTo}`, { path: '/', httpOnly: true, secure: true, sameSite: 'lax', maxAge: 600 });
	const there = new URL('/auth/preview', home);
	there.searchParams.set('to', url.origin);
	there.searchParams.set('state', state);
	redirect(303, there.href);
};
