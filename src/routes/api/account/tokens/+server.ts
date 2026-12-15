import type { RequestHandler } from './$types';
import { PRIVATE, userRequest } from '$lib/server/accounts/session';
import { sourceBackend } from '$lib/server/sources/access';
import { createToken, listTokens, MAX_TOKENS, revokeToken, tokenName } from '$lib/server/pile/tokens';
import { privateSources } from '$lib/server/pile/consent';

export const prerender = false;

/** The signed-in person's tokens (never the tokens themselves), and the private sources a new one could open. */
export const GET: RequestHandler = async ({ request, platform }) => {
	const viewer = await userRequest(request, platform?.env);
	if (viewer instanceof Response) return viewer;
	const [tokens, sources] = await Promise.all([listTokens(platform!.env!.DB!, viewer.id), privateSources(sourceBackend(platform?.env, viewer.id))]);
	return Response.json({ tokens, privateSources: sources }, { headers: PRIVATE });
};

/**
 * `{ name, private }`: makes a token and answers it, once. `private: true` is the person's consent,
 * given on the page that names the sources, to let this token read private saves from exactly those.
 */
export const POST: RequestHandler = async ({ request, platform }) => {
	const viewer = await userRequest(request, platform?.env, { write: true });
	if (viewer instanceof Response) return viewer;
	const body = (await request.json().catch(() => null)) as { name?: unknown; private?: unknown } | null;
	const name = tokenName(body?.name);
	if (!name) return Response.json({ error: 'Give the token a name, so you know what uses it.' }, { status: 400, headers: PRIVATE });
	const sources = body?.private === true ? (await privateSources(sourceBackend(platform?.env, viewer.id))).map((source) => source.source) : [];
	const made = await createToken(platform!.env!.DB!, viewer.id, { name, privateSources: sources });
	if ('refused' in made) return Response.json({ error: `You can have ${MAX_TOKENS} tokens at once. Revoke one you don’t use first.` }, { status: 409, headers: PRIVATE });
	return Response.json(made, { status: 201, headers: PRIVATE });
};

/** `{ id }`: revokes one of the person's tokens at once. */
export const DELETE: RequestHandler = async ({ request, platform }) => {
	const viewer = await userRequest(request, platform?.env, { write: true });
	if (viewer instanceof Response) return viewer;
	const body = (await request.json().catch(() => null)) as { id?: unknown } | null;
	const id = typeof body?.id === 'string' ? body.id.slice(0, 40) : '';
	const done = id ? await revokeToken(platform!.env!.DB!, viewer.id, id) : false;
	if (!done) return Response.json({ error: 'There’s no such token.' }, { status: 404, headers: PRIVATE });
	return Response.json({ revoked: id }, { headers: PRIVATE });
};
