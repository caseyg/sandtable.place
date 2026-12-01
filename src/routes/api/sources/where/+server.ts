import type { RequestHandler } from './$types';
import { PRIVATE, userRequest } from '$lib/server/accounts/session';
import { sourceBackend } from '$lib/server/sources/access';

export const prerender = false;

/**
 * Which of a table's addresses are kept in any of the signed-in person's own places (their linked
 * Are.na, Raindrop, Readwise and the rest), so the table can mark what isn't yet. A `POST` because a
 * table's addresses don't fit in one; it changes nothing.
 *
 * Takes `{ urls }` (up to 500) and answers `{ available, found: { <url>: [source, …] } }`, listing only the
 * addresses found. `available` is false where the person has no copy.
 */
export const POST: RequestHandler = async ({ request, platform }) => {
	const viewer = await userRequest(request, platform?.env);
	if (viewer instanceof Response) return viewer;
	const backend = sourceBackend(platform?.env, viewer.id);
	if (!backend?.whereAre) return Response.json({ available: false, found: {} }, { headers: PRIVATE });
	const body = (await request.json().catch(() => null)) as { urls?: unknown } | null;
	const urls = (Array.isArray(body?.urls) ? body.urls : []).filter((url): url is string => typeof url === 'string').slice(0, 500);
	const found = urls.length ? await backend.whereAre(urls) : {};
	return Response.json({ available: true, found }, { headers: PRIVATE });
};
