import type { RequestHandler } from './$types';
import { PRIVATE, userRequest } from '$lib/server/accounts/session';
import { aiSettings, setAi } from '$lib/server/ai-settings';
import { sourceBackend } from '$lib/server/sources/access';
import { cleanAiChoice } from '$lib/ai-features';

export const prerender = false;

/** The signed-in person's AI choice: `{ choice, chosen }`. */
export const GET: RequestHandler = async ({ request, platform }) => {
	const viewer = await userRequest(request, platform?.env);
	if (viewer instanceof Response) return viewer;
	return Response.json(await aiSettings(platform?.env?.DB, viewer.id), { headers: PRIVATE });
};

/**
 * `{ choice: { voice?, naming?, similar?, pictures? } }` sets which AI features are on, and answers
 * the choice as kept. Anything not `true` is off. It is kept in the account (for tables) and beside
 * the person's copy of their sources (for finding similar things and reading pictures).
 */
export const POST: RequestHandler = async ({ request, platform }) => {
	const env = platform?.env;
	const viewer = await userRequest(request, env, { write: true });
	if (viewer instanceof Response) return viewer;
	if (!env?.DB) return Response.json({ error: 'Accounts aren’t set up here.' }, { status: 503, headers: PRIVATE });
	const body = (await request.json().catch(() => null)) as { choice?: unknown } | null;
	const choice = await setAi(env.DB, viewer.id, cleanAiChoice(body?.choice));
	// The copy keeps its own note of it; one that hasn't been made yet is told when it is (`link`).
	await sourceBackend(env, viewer.id)?.setAi?.(viewer.id, choice).catch((error) => {
		console.error(JSON.stringify({ event: 'ai_choice_copy_failed', message: String((error as Error)?.message ?? error).slice(0, 160) }));
	});
	return Response.json({ choice, chosen: new Date().toISOString() }, { headers: PRIVATE });
};
