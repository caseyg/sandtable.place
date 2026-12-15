import type { RequestHandler } from './$types';
import { PRIVATE, userRequest } from '$lib/server/accounts/session';
import { revokeApp } from '$lib/server/pile/oauth';

export const prerender = false;

/** `{ clientId }`: takes away an app's access, every token it holds for this person, at once. */
export const DELETE: RequestHandler = async ({ request, platform }) => {
	const viewer = await userRequest(request, platform?.env, { write: true });
	if (viewer instanceof Response) return viewer;
	const body = (await request.json().catch(() => null)) as { clientId?: unknown } | null;
	if (typeof body?.clientId !== 'string' || !body.clientId) return Response.json({ error: 'Say which app.' }, { status: 400, headers: PRIVATE });
	const removed = await revokeApp(platform!.env!.DB!, viewer.id, body.clientId);
	return Response.json({ removed }, { status: removed ? 200 : 404, headers: PRIVATE });
};
