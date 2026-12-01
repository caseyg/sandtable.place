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
 *
 * Takes `{ url }` instead, for one selected thing, and answers `{ available, here: [{ source, places, open? }] }`:
 * the sources it is in, the channels or collections it is in there, and where to open it.
 */
export const POST: RequestHandler = async ({ request, platform }) => {
	const viewer = await userRequest(request, platform?.env);
	if (viewer instanceof Response) return viewer;
	const backend = sourceBackend(platform?.env, viewer.id);
	if (!backend?.whereAre) return Response.json({ available: false, found: {} }, { headers: PRIVATE });
	const body = (await request.json().catch(() => null)) as { urls?: unknown; url?: unknown } | null;
	if (typeof body?.url === 'string') {
		const here = backend.whereIs ? await backend.whereIs(body.url) : [];
		return Response.json({ available: true, here }, { headers: PRIVATE });
	}
	const urls = (Array.isArray(body?.urls) ? body.urls : []).filter((url): url is string => typeof url === 'string').slice(0, 500);
	const found = urls.length ? await backend.whereAre(urls) : {};
	return Response.json({ available: true, found }, { headers: PRIVATE });
};
