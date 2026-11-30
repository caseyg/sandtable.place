import type { RequestHandler } from './$types';
import { readTable } from '$lib/server/tables';
import { ownerBucket, PRIVATE } from '$lib/server/tables-api';
import { inviteLink } from '$lib/server/table-pass';

export const prerender = false;

/**
 * An invitation to this table's call, for the owner to send to someone: a link that shows the
 * table (a draft too) and lets whoever opens it within a day join the call there, to change the
 * table with everyone on it (`edit`) or only to talk and watch. It reaches nothing else (`table-pass.ts`).
 */
export const POST: RequestHandler = async ({ params, platform, request, url }) => {
	const bucket = await ownerBucket(request, platform?.env);
	if (bucket instanceof Response) return bucket;
	if (!(await readTable(bucket, params.id))) return Response.json({ error: 'No such table.' }, { status: 404, headers: PRIVATE });
	const asked = (await request.json().catch(() => null)) as { edit?: unknown } | null;
	return Response.json({ url: await inviteLink(bucket, url.origin, params.id, asked?.edit === true) }, { headers: PRIVATE });
};
