import type { RequestHandler } from './$types';
import { userRequest } from '$lib/server/accounts/session';
import { PRIVATE } from '$lib/server/tables-api';
import { summarizeTranscript } from '$lib/server/voice';
import { cleanSummaryRequest } from '$lib/transcript';
import { aiOf, aiOff, tableAi } from '$lib/server/ai-settings';

export const prerender = false;

const refuse = (error: string, status: number) => Response.json({ error }, { status, headers: PRIVATE });

/**
 * A transcript on a table, summarised: `{ title, lines }` answers `{ markdown, quotes }`
 * (`$lib/transcript`). It is part of voice notes, so only someone signed in may ask, and only for a
 * table (`?table=`) where they and everyone on it have voice notes on; the model is the one their
 * choice of cooperative or corporate AI names.
 */
export const POST: RequestHandler = async ({ request, platform }) => {
	const env = platform?.env;
	const viewer = await userRequest(request, env, { write: true });
	if (viewer instanceof Response) return viewer;
	const table = new URL(request.url).searchParams.get('table');
	const own = await aiOf(env?.DB, viewer.id);
	if (!table || !own.voice || !(await tableAi(env?.DB, table)).voice) return aiOff('voice', PRIVATE);
	const asked = cleanSummaryRequest(await request.json().catch(() => null));
	if (!asked) return refuse('Send the lines of a transcript to summarize.', 400);
	try {
		const answer = await summarizeTranscript(env ?? {}, asked, request.signal, { cooperative: own.cooperative });
		if (!answer) return refuse('No model is set up here to summarize transcripts.', 503);
		return Response.json(answer, { headers: PRIVATE });
	} catch (error) {
		console.error(JSON.stringify({ event: 'transcript_summary_failed', error: String((error as Error)?.message ?? error).slice(0, 200) }));
		return refuse('The model couldn’t summarize this just now.', 502);
	}
};
