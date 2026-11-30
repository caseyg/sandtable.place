import type { RequestHandler } from './$types';
import { PRIVATE, userRequest } from '$lib/server/accounts/session';
import { CLEAR_SESSION, deleteUser } from '$lib/server/accounts/store';
import { sourceBackend } from '$lib/server/sources/access';
import { setIndexing } from '$lib/server/sources/indexing';
import { deleteTable, listTables, tablesStore } from '$lib/server/tables';

export const prerender = false;

/**
 * Deletes data now, for the signed-in person. `{ what: 'sources' }` deletes their whole copy (every
 * link, token, document, vector and kept picture) and keeps their account and tables;
 * `{ what: 'account', confirm: <their email> }` deletes all of that, every table they made, and the
 * account itself. Nothing is kept afterwards, and no copy is held back.
 */
export const POST: RequestHandler = async ({ request, platform }) => {
	const viewer = await userRequest(request, platform?.env, { write: true });
	if (viewer instanceof Response) return viewer;
	const env = platform?.env;
	const body = (await request.json().catch(() => null)) as { what?: unknown; confirm?: unknown } | null;
	if (body?.what !== 'sources' && body?.what !== 'account') return Response.json({ error: 'Say what to delete.' }, { status: 400, headers: PRIVATE });
	if (body.what === 'account' && (typeof body.confirm !== 'string' || body.confirm.trim().toLowerCase() !== viewer.email)) return Response.json({ error: 'Type your email address to confirm.' }, { status: 400, headers: PRIVATE });
	const backend = sourceBackend(env, viewer.id);
	const removed = backend?.deleteEverything ? await backend.deleteEverything(viewer.id) : { objects: 0 };
	await setIndexing(env?.DB, viewer.id, false);
	if (body.what === 'sources') {
		console.log(JSON.stringify({ event: 'sources_deleted', objects: removed.objects }));
		return Response.json({ deleted: 'sources' }, { headers: PRIVATE });
	}
	const store = tablesStore(env);
	if (store) for (const table of await listTables(store, viewer.id, { drafts: true })) await deleteTable(store, table.id);
	if (env?.DB) await deleteUser(env.DB, viewer.id);
	console.log(JSON.stringify({ event: 'account_deleted', objects: removed.objects }));
	return Response.json({ deleted: 'account' }, { headers: { ...PRIVATE, 'set-cookie': CLEAR_SESSION } });
};
