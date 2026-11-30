import type { RequestHandler } from './$types';
import { PRIVATE, signedInWrite } from '$lib/server/tables-api';
import { namer, nameUntitled } from '$lib/server/table-names';
import { aiOf } from '$lib/server/ai-settings';

export const prerender = false;

/**
 * Names the untitled tables from before tables named themselves, a few with each call: answers
 * `{ named: [{ id, name }], left }` (the signed-in person's own tables only), and the person's browser asks again until none are left.
 */
export const POST: RequestHandler = async ({ request, platform }) => {
	const allowed = await signedInWrite(request, platform?.env);
	if (allowed instanceof Response) return allowed;
	const ai = await aiOf(platform?.env?.DB, allowed.viewer.id);
	if (!ai.naming) return Response.json({ named: [], left: 0, off: true }, { headers: PRIVATE });
	const ask = namer(platform?.env ?? {}, { cooperative: ai.cooperative });
	if (!ask) return Response.json({ error: 'No model is set up here to name tables.' }, { status: 503, headers: PRIVATE });
	return Response.json(await nameUntitled(allowed.store, allowed.viewer.id, ask), { headers: PRIVATE });
};
