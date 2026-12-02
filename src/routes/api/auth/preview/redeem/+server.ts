import { PRIVATE } from '$lib/server/accounts/session';
import { previewOrigin, redeemPass, signinHome } from '$lib/server/accounts/preview-signin';
import type { RequestHandler } from './$types';

export const prerender = false;

/** On the live site: a preview's server trades `{ code, origin }` for who the code is for, once. */
export const POST: RequestHandler = async ({ request, platform }) => {
	const env = platform?.env;
	if (!env?.DB || signinHome(env)) return Response.json({ error: 'Not found' }, { status: 404, headers: PRIVATE });
	const body = (await request.json().catch(() => null)) as { code?: unknown; origin?: unknown } | null;
	const origin = previewOrigin(typeof body?.origin === 'string' ? body.origin : null, env);
	const code = typeof body?.code === 'string' ? body.code : '';
	const person = origin && code ? await redeemPass(env.DB, code, origin) : null;
	if (!person) return Response.json({ error: 'That code has expired or was already used.' }, { status: 400, headers: PRIVATE });
	return Response.json(person, { headers: PRIVATE });
};
