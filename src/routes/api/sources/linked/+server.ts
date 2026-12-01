import type { RequestHandler } from './$types';
import { PRIVATE, userRequest } from '$lib/server/accounts/session';
import { sourceBackend } from '$lib/server/sources/access';
import { LINKED_OTHERS_MAX } from '$lib/page-links';

export const prerender = false;

const none = { to: [], from: [] };

/**
 * Which of the pages on a table one page links to, and which link to it, from the links kept with
 * each page's text in the signed-in person's own copy: what live mode joins a new save to with arrows.
 * A `POST` because a table's addresses don't fit in one.
 *
 * Takes `{ url, others }` (up to 300 addresses) and answers `{ to, from }`, each a list of the
 * addresses in `others` it found. Pages that aren't in the person's copy are known only by what links to them.
 */
export const POST: RequestHandler = async ({ request, platform }) => {
	const viewer = await userRequest(request, platform?.env);
	if (viewer instanceof Response) return viewer;
	const backend = sourceBackend(platform?.env, viewer.id);
	if (!backend?.linkedPages) return Response.json(none, { headers: PRIVATE });
	const body = (await request.json().catch(() => null)) as { url?: unknown; others?: unknown } | null;
	const url = typeof body?.url === 'string' ? body.url.trim() : '';
	const others = (Array.isArray(body?.others) ? body.others : []).filter((other): other is string => typeof other === 'string' && other.length <= 2000).slice(0, LINKED_OTHERS_MAX);
	if (!/^https?:\/\//i.test(url) || url.length > 2000 || !others.length) return Response.json(none, { headers: PRIVATE });
	const found = await backend.linkedPages(url, others).catch(() => none);
	return Response.json(found, { headers: PRIVATE });
};
