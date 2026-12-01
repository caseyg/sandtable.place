import type { RequestHandler } from './$types';
import { PRIVATE, userRequest } from '$lib/server/accounts/session';
import { sourceBackend } from '$lib/server/sources/access';

export const prerender = false;

/**
 * Sending things from a table to the signed-in person's own places, with their own sign-ins, which
 * never leave their copy. Nobody else's places are ever reached: the copy is found by the session's id.
 *
 * `GET` answers `{ destinations: [{ source, name, places: [{ id, name }] }] }`: the Are.na channels,
 * Raindrop collections and Readwise places they can send to.
 * `POST { source, place, items: [{ url?, title?, text? }] }` sends each item there, and answers
 * `{ sent, skipped, failed, urls, reconnect?, error? }`.
 */
export const GET: RequestHandler = async ({ request, platform }) => {
	const viewer = await userRequest(request, platform?.env);
	if (viewer instanceof Response) return viewer;
	const backend = sourceBackend(platform?.env, viewer.id);
	if (!backend?.destinations) return Response.json({ destinations: [] }, { headers: PRIVATE });
	const destinations = await backend.destinations().catch(() => []);
	return Response.json({ destinations }, { headers: PRIVATE });
};

export const POST: RequestHandler = async ({ request, platform }) => {
	const viewer = await userRequest(request, platform?.env, { write: true });
	if (viewer instanceof Response) return viewer;
	const backend = sourceBackend(platform?.env, viewer.id);
	if (!backend?.send) return Response.json({ error: 'Sending isn’t set up here.' }, { status: 503, headers: PRIVATE });
	const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
	try {
		const result = await backend.send(viewer.id, { source: body?.source, place: body?.place, items: body?.items });
		return Response.json(result, { status: result.error && !result.sent ? 400 : 200, headers: PRIVATE });
	} catch (error) {
		console.error(JSON.stringify({ event: 'source_send_failed', message: String((error as Error)?.message ?? error).slice(0, 160) }));
		return Response.json({ error: 'That didn’t go through. Try again in a moment.' }, { status: 500, headers: PRIVATE });
	}
};
