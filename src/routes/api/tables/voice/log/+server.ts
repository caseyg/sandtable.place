import type { RequestHandler } from './$types';
import { userRequest } from '$lib/server/accounts/session';
import { PRIVATE } from '$lib/server/tables-api';
import { cleanVoiceLog } from '$lib/voice-notes';

export const prerender = false;

/**
 * What the browser noticed about a voice note, written to the Worker's log as `voice_client`
 * lines: when it started and through which source, each passage with its timings and what was
 * made of it, and how it ended (`docs/tables/voice-notes.md`, "Reading what happened"). Only a
 * signed-in person's browser may write here, and nothing that was said is logged.
 */
export const POST: RequestHandler = async ({ request, platform }) => {
	const viewer = await userRequest(request, platform?.env, { write: true });
	if (viewer instanceof Response) return viewer;
	const entries = cleanVoiceLog(await request.json().catch(() => null));
	for (const entry of entries) console.log(JSON.stringify({ event: 'voice_client', ...entry }));
	return new Response(null, { status: 204, headers: PRIVATE });
};
