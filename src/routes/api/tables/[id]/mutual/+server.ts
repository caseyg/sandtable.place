import type { RequestHandler } from './$types';
import { getServerByName } from 'partyserver';
import { viewerOf } from '$lib/server/accounts/session';
import { PRIVATE } from '$lib/server/tables-api';
import { sourceBackend } from '$lib/server/sources/access';
import { callCompany, mutualSaves, type CallSeatPerson } from '$lib/server/mutual';
import { callTable } from '$lib/call';

export const prerender = false;

/**
 * Mutual, in the Add drawer: what the signed-in person and whoever else is on this table's call with
 * them have both saved (`$lib/server/mutual`). Only someone signed in and on the call now is answered;
 * anyone else gets 401 or nothing. Answers `{ people, items: [{ block, with }] }`: the asker's own
 * saves that the others keep publicly too, and who each is shared with, by the name they gave the call.
 */
export const GET: RequestHandler = async ({ params, platform, request }) => {
	const env = platform?.env;
	const viewer = await viewerOf(request, env);
	if (!viewer) return Response.json({ error: 'Sign in to see what you’ve both saved.' }, { status: 401, headers: PRIVATE });
	const room = `/tables/${params.id}`;
	if (!callTable(room) || !env?.CURSORS) return Response.json({ people: [], items: [] }, { headers: PRIVATE });
	let seated: CallSeatPerson[] = [];
	try {
		// The room's name is the page's address as the call's socket gives it (`callRoom`).
		const stub = await getServerByName(env.CURSORS as never, encodeURIComponent(room));
		const answer = await (stub as unknown as { fetch: (request: Request) => Promise<Response> }).fetch(new Request('https://room/people'));
		seated = answer.ok ? (((await answer.json()) as { people?: CallSeatPerson[] }).people ?? []) : [];
	} catch (error) {
		console.error(JSON.stringify({ event: 'mutual_room_failed', message: String(error) }));
	}
	const others = callCompany(seated, viewer.id);
	const mine = sourceBackend(env, viewer.id);
	if (!others.length || !mine) return Response.json({ people: others.map((other) => other.name), items: [] }, { headers: PRIVATE });
	const items = await mutualSaves(mine, others.map((other) => ({ name: other.name, backend: sourceBackend(env, other.user) }))).catch((error) => {
		console.error(JSON.stringify({ event: 'mutual_failed', message: String(error) }));
		return [];
	});
	return Response.json({ people: others.map((other) => other.name), items }, { headers: PRIVATE });
};
