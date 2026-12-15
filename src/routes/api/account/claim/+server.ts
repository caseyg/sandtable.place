import type { RequestHandler } from './$types';
import { PRIVATE, userRequest } from '$lib/server/accounts/session';
import { claimKey } from '$lib/server/pile/try';

export const prerender = false;

/** `{ key }`: links a starter key, and what it processed, to the signed-in person. */
export const POST: RequestHandler = async ({ request, platform }) => {
	const viewer = await userRequest(request, platform?.env, { write: true });
	if (viewer instanceof Response) return viewer;
	const body = (await request.json().catch(() => null)) as { key?: unknown } | null;
	if (typeof body?.key !== 'string') return Response.json({ error: 'Send the starter key.' }, { status: 400, headers: PRIVATE });
	const claimed = await claimKey(platform!.env!.DB!, viewer.id, body.key);
	if (!claimed) return Response.json({ error: 'That key isn’t known, or someone else claimed it.' }, { status: 404, headers: PRIVATE });
	return Response.json(claimed, { headers: PRIVATE });
};
