import type { RequestHandler } from './$types';
import { readTable, tablesStore } from '$lib/server/tables';
import { ownsTable, PRIVATE } from '$lib/server/tables-api';
import { callRole, iceServers } from '$lib/server/call';

export const prerender = false;

/**
 * What a browser needs to join this table's call: who it would be on it, and the network servers
 * to connect through. For the table's owner and for a guest holding an invitation; anyone else is told
 * there is nothing here.
 */
export const GET: RequestHandler = async ({ params, platform, request }) => {
	const env = platform?.env;
	const table = env?.CURSORS ? await readTable(tablesStore(env), params.id) : null;
	const role = table ? await callRole(request, env!, params.id, () => ownsTable(request, env, table)) : null;
	if (!role) return Response.json({ error: 'No call here.' }, { status: 404, headers: PRIVATE });
	return Response.json({ role, iceServers: await iceServers(env ?? {}) }, { headers: PRIVATE });
};
