import { error, redirect } from '@sveltejs/kit';
import { issuePass, previewOrigin, signinHome } from '$lib/server/accounts/preview-signin';
import type { RequestHandler } from './$types';

export const prerender = false;

/**
 * On the live site: a preview asks who this is (`?to=<preview origin>&state=…`). Signs the person
 * in here first if they aren't, then sends them back to the preview with a one-time code.
 * See src/lib/server/accounts/preview-signin.ts.
 */
export const GET: RequestHandler = async ({ url, platform, locals }) => {
	const env = platform?.env;
	if (!env?.DB || signinHome(env)) error(404, 'Not found');
	const to = previewOrigin(url.searchParams.get('to'), env);
	const state = url.searchParams.get('state') ?? '';
	if (!to || !/^[A-Za-z0-9_-]{16,64}$/.test(state)) error(400, 'That isn’t one of Sandtable’s previews.');
	if (!locals.viewer) redirect(303, `/signin?return=${encodeURIComponent(url.pathname + url.search)}`);
	const back = new URL('/auth/preview/return', to);
	back.searchParams.set('code', await issuePass(env.DB, locals.viewer.id, to));
	back.searchParams.set('state', state);
	return new Response(null, { status: 303, headers: { location: back.href, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } });
};
