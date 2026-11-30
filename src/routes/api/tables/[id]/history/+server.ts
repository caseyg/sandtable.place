import type { RequestHandler } from './$types';
import { tableHistorySegment, tableVersions } from '$lib/server/tables';
import { isOwner, PRIVATE } from '$lib/server/tables-api';

export const prerender = false;

/**
 * A table's history, for its owner alone: the versions kept of it, oldest first, or with
 * `?segment=n` one run of them (`HistorySegment`), from which the page works out their canvases.
 */
export const GET: RequestHandler = async ({ params, platform, request, url }) => {
	if (!(await isOwner(request, platform?.env))) return Response.json({ error: 'No such table.' }, { status: 404, headers: PRIVATE });
	const bucket = platform?.env?.PUBLISHING_STATE;
	const seg = url.searchParams.get('segment');
	if (seg !== null) {
		const segment = await tableHistorySegment(bucket, params.id, Number(seg));
		return segment ? Response.json({ segment }, { headers: PRIVATE }) : Response.json({ error: 'No such version.' }, { status: 404, headers: PRIVATE });
	}
	return Response.json({ versions: await tableVersions(bucket, params.id) }, { headers: PRIVATE });
};
