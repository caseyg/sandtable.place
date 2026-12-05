import type { RequestHandler } from './$types';
import { userRequest } from '$lib/server/accounts/session';
import { PRIVATE } from '$lib/server/tables-api';
import { reorganizeSection, sortTrees } from '$lib/server/reorganize';
import { cleanReorganize, cleanRevise, cleanSort } from '$lib/reorganize';
import { aiOf, aiOff, tableAi } from '$lib/server/ai-settings';

export const prerender = false;

const refuse = (error: string, status: number) => Response.json({ error }, { status, headers: PRIVATE });

/**
 * A section of a mind map set out again (`$lib/reorganize`): `{ notes, links }` answers `{ lines }`;
 * for a whole table, in parts, `{ trees }` first answers `{ groups }`, the trees sorted by subject.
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
	const body = await request.json().catch(() => null);
	// Asked again: what the person said about the last answer, and that answer.
	const revise = cleanRevise(body);
	if (body && typeof body === 'object' && 'trees' in body) {
		const trees = cleanSort(body);
		if (!trees) return refuse('There are fewer than two trees to sort.', 400);
		try {
			const sorted = await sortTrees(env ?? {}, trees, request.signal, { cooperative: own.cooperative, revise });
			if (!sorted) return refuse('No model is set up here to reorganize notes.', 503);
			return Response.json(sorted, { headers: PRIVATE });
		} catch (error) {
			console.error(JSON.stringify({ event: 'reorganize_sort_failed', error: String((error as Error)?.message ?? error).slice(0, 200) }));
			return refuse('The model couldn’t sort these notes just now.', 502);
		}
	}
	const asked = cleanReorganize(body);
	if (!asked) return refuse('Select two notes or more to reorganize.', 400);
	try {
		const answer = await reorganizeSection(env ?? {}, asked, request.signal, { cooperative: own.cooperative, revise });
		if (!answer) return refuse('No model is set up here to reorganize notes.', 503);
		return Response.json(answer, { headers: PRIVATE });
	} catch (error) {
		console.error(JSON.stringify({ event: 'reorganize_failed', error: String((error as Error)?.message ?? error).slice(0, 200) }));
		return refuse('The model couldn’t reorganize these notes just now.', 502);
	}
};
