import type { RequestHandler } from './$types';
import { ownerWrite, PRIVATE } from '$lib/server/tables-api';
import { inviteLink } from '$lib/server/table-pass';

export const prerender = false;

/**
 * An invitation to this table's call, for the table's owner to send to someone: a link that shows the
 * table (a draft too) and lets whoever opens it within a day join the call there, to change the
 * table with everyone on it (`edit`) or only to talk and watch. It reaches nothing else (`table-pass.ts`).
 */
export const POST: RequestHandler = async ({ params, platform, request, url }) => {
	const allowed = await ownerWrite(request, platform?.env, params.id);
	if (allowed instanceof Response) return allowed;
	const asked = (await request.json().catch(() => null)) as { edit?: unknown } | null;
	return Response.json({ url: await inviteLink(allowed.store.bucket, url.origin, params.id, asked?.edit === true) }, { headers: PRIVATE });
};
