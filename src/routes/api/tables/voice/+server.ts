import type { RequestHandler } from './$types';
import { userRequest } from '$lib/server/accounts/session';
import { PRIVATE } from '$lib/server/tables-api';
import { refineSpeech } from '$lib/server/voice';
import { cleanRefine } from '$lib/voice-notes';
import { aiOf, aiOff, tableAi } from '$lib/server/ai-settings';

export const prerender = false;

const refuse = (error: string, status: number) => Response.json({ error }, { status, headers: PRIVATE });

/**
 * A finished voice note block, for a model to correct and place:
 * `{ text, correct, connect, before?, items? }` answers `{ text, follows? }`.
 * Only someone signed in may ask, since every call is paid for, and only for a table (`?table=`)
 * where they and everyone on it have voice notes on. (The microphone itself goes
 * to `/api/tables/voice/listen`, a WebSocket the Worker answers before SvelteKit: `worker.mjs`.)
 */
export const POST: RequestHandler = async ({ request, platform }) => {
	const env = platform?.env;
	const viewer = await userRequest(request, env, { write: true });
	if (viewer instanceof Response) return viewer;
	const table = new URL(request.url).searchParams.get('table');
	const own = await aiOf(env?.DB, viewer.id);
	if (!table || !own.voice || !(await tableAi(env?.DB, table)).voice) return aiOff('voice', PRIVATE);
	const asked = cleanRefine(await request.json().catch(() => null));
	if (!asked) return refuse('Send the words of a block, and what to do with them.', 400);
	try {
		const answer = await refineSpeech(env ?? {}, asked, request.signal, { cooperative: own.cooperative });
		if (!answer) return refuse('No model is set up here to correct or place voice notes.', 503);
		return Response.json(answer, { headers: PRIVATE });
	} catch (error) {
		console.error(JSON.stringify({ event: 'voice_refine_failed', error: String((error as Error)?.message ?? error).slice(0, 200) }));
		return refuse('The model couldn’t be asked just now.', 502);
	}
};
