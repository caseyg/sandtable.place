import type { RequestHandler } from './$types';
import { cleanName, isPublished, summarizeDocument, toSummary, validDocument, type Table } from '$lib/tables';
import { deleteTable, readTable, tablesStore, writeTable, writeTableDocument } from '$lib/server/tables';
import { ownerWrite, ownsTable, PRIVATE } from '$lib/server/tables-api';
import { passFor, passMayEdit } from '$lib/server/table-pass';

export const prerender = false;

/** A table; a draft only for its owner or a browser holding a pass to it, and anyone else is told there's no such table. */
export const GET: RequestHandler = async ({ params, platform, request }) => {
	const table = await readTable(tablesStore(platform?.env), params.id);
	const draft = !!table && !isPublished(table);
	if (!table || (draft && !(await ownsTable(request, platform?.env, table)) && !(await passFor(request, platform?.env?.STATE, table.id)))) return Response.json({ error: 'No such table.' }, { status: 404, headers: PRIVATE });
	return Response.json({ table }, { headers: draft ? PRIVATE : { 'cache-control': 'no-cache' } });
};

/**
 * Saves a rename (`name`), a canvas (`document`), publishing or unpublishing (`published`), or
 * any of them together. A canvas saved over another leaves the old one in the table's history now
 * and then; `keep` leaves it there whatever the time (an old version brought back).
 */
export const PUT: RequestHandler = async ({ params, request, platform }) => {
	const env = platform?.env;
	const store = tablesStore(env);
	// A browser holding an editing pass saves that one table, and can't publish it.
	const onPass = !!store && (await passMayEdit(request, store.bucket, params.id));
	let table: Table | null;
	if (onPass) {
		table = await readTable(store, params.id);
	} else {
		const allowed = await ownerWrite(request, env, params.id);
		if (allowed instanceof Response) return allowed;
		table = allowed.table;
	}
	if (!store || !table) return Response.json({ error: 'No such table.' }, { status: 404, headers: PRIVATE });

	const body = (await request.json().catch(() => null)) as { name?: unknown; document?: unknown; published?: unknown; keep?: unknown } | null;
	if (onPass && body?.published !== undefined) return Response.json({ error: 'Only the table’s owner can publish or unpublish it.' }, { status: 403, headers: PRIVATE });
	const next: Table = { ...table };
	if (body?.name !== undefined) {
		const name = cleanName(body.name);
		if (!name) return Response.json({ error: 'A table needs a name.' }, { status: 400, headers: PRIVATE });
		next.name = name;
	}
	if (body?.published !== undefined) {
		if (typeof body.published !== 'boolean') return Response.json({ error: 'Published is yes or no.' }, { status: 400, headers: PRIVATE });
		next.published = body.published;
	}
	if (body?.document !== undefined) {
		if (!validDocument(body.document)) return Response.json({ error: 'That canvas can’t be saved.' }, { status: 400, headers: PRIVATE });
		next.document = body.document;
		Object.assign(next, summarizeDocument(body.document));
	}
	next.updated = new Date().toISOString();
	if (body?.document !== undefined) await writeTableDocument(store, next, table, { keep: body.keep === true });
	else await writeTable(store, next);
	return Response.json({ table: toSummary(next) }, { headers: PRIVATE });
};

/** Deletes the table, its canvas and its history, for its owner. */
export const DELETE: RequestHandler = async ({ params, request, platform }) => {
	const allowed = await ownerWrite(request, platform?.env, params.id);
	if (allowed instanceof Response) return allowed;
	await deleteTable(allowed.store, params.id);
	return Response.json({ deleted: true }, { headers: PRIVATE });
};
