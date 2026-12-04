import type { RequestHandler } from './$types';
import { userRequest } from '$lib/server/accounts/session';
import { PRIVATE } from '$lib/server/tables-api';
import { reorganizeSection } from '$lib/server/reorganize';
import { cleanReorganize } from '$lib/reorganize';
import { aiOf, aiOff, tableAi } from '$lib/server/ai-settings';

export const prerender = false;

const refuse = (error: string, status: number) => Response.json({ error }, { status, headers: PRIVATE });

/**
 * A section of a mind map set out again (`$lib/reorganize`): `{ notes, links }` answers `{ lines }`.
 * Only someone signed in may ask, since every call is paid for, and only for a table (`?table=`)
 * where they and everyone on it have reorganizing notes on; the model is the one their choice of
 * cooperative or corporate AI names.
 */
export const POST: RequestHandler = async ({ request, platform }) => {
	const env = platform?.env;
	const viewer = await userRequest(request, env, { write: true });
	if (viewer instanceof Response) return viewer;
	const table = new URL(request.url).searchParams.get('table');
	const own = await aiOf(env?.DB, viewer.id);
	if (!table || !own.reorganize || !(await tableAi(env?.DB, table)).reorganize) return aiOff('reorganize', PRIVATE);
	const asked = cleanReorganize(await request.json().catch(() => null));
	if (!asked) return refuse('Select two notes or more to reorganize.', 400);
	try {
		const answer = await reorganizeSection(env ?? {}, asked, request.signal, { cooperative: own.cooperative });
		if (!answer) return refuse('No model is set up here to reorganize notes.', 503);
		return Response.json(answer, { headers: PRIVATE });
	} catch (error) {
		console.error(JSON.stringify({ event: 'reorganize_failed', error: String((error as Error)?.message ?? error).slice(0, 200) }));
		return refuse('The model couldn’t reorganize these notes just now.', 502);
	}
};
