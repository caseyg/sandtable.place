import type { RequestHandler } from './$types';
import { tableHistorySegment, tableSummary, tablesStore, tableVersions } from '$lib/server/tables';
import { ownsTable, PRIVATE } from '$lib/server/tables-api';

export const prerender = false;

/**
 * A table's history, for its owner alone: the versions kept of it, oldest first, or with
 * `?segment=n` one run of them (`HistorySegment`), from which the page works out their canvases.
 */
export const GET: RequestHandler = async ({ params, platform, request, url }) => {
	const store = tablesStore(platform?.env);
	if (!(await ownsTable(request, platform?.env, await tableSummary(store, params.id)))) return Response.json({ error: 'No such table.' }, { status: 404, headers: PRIVATE });
	const seg = url.searchParams.get('segment');
	if (seg !== null) {
		const segment = await tableHistorySegment(store, params.id, Number(seg));
		return segment ? Response.json({ segment }, { headers: PRIVATE }) : Response.json({ error: 'No such version.' }, { status: 404, headers: PRIVATE });
	}
	return Response.json({ versions: await tableVersions(store, params.id) }, { headers: PRIVATE });
};
