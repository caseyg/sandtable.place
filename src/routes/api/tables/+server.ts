import type { RequestHandler } from './$types';
import { cleanName, emptyTable, MAX_TABLES, summarizeDocument, validDocument } from '$lib/tables';
import { listPublishedTables, listTables, searchTables, writeTable } from '$lib/server/tables';
import { ownerBucket, PRIVATE } from '$lib/server/tables-api';
import { editorSession } from '$lib/server/publishing/syndication-editor';

export const prerender = false;

/**
 * Everyone gets the published tables; the owner gets drafts too, and a CSRF token to change tables.
 * `?search=` finds the things on those tables that hold the words.
 */
export const GET: RequestHandler = async ({ request, platform, url }) => {
	const env = platform?.env;
	const session = await editorSession(request, env ?? {}).catch(() => null);
	const search = url.searchParams.get('search')?.trim().slice(0, 100);
	if (search !== undefined) {
		const results = search.length < 2 ? [] : await searchTables(env?.PUBLISHING_STATE, search, !!session);
		return Response.json({ results }, { headers: session ? PRIVATE : { 'cache-control': 'public, max-age=60' } });
	}
	const tables = session ? await listTables(env?.PUBLISHING_STATE) : await listPublishedTables(env?.PUBLISHING_STATE);
	return Response.json(
		{ tables, owner: !!session && !!env?.PUBLISHING_STATE, ...(session ? { csrf: session.csrf } : {}) },
		{ headers: session ? PRIVATE : { 'cache-control': 'public, max-age=60' } }
	);
};

/** Creates a table, as a draft: `{ name }`, empty, or with a canvas to start from (`document`: an old version made a table of its own). */
export const POST: RequestHandler = async ({ request, platform }) => {
	const bucket = await ownerBucket(request, platform?.env);
	if (bucket instanceof Response) return bucket;
	const body = (await request.json().catch(() => null)) as { name?: unknown; document?: unknown } | null;
	const name = cleanName(body?.name) ?? 'Untitled table';
	if ((await listTables(bucket)).length >= MAX_TABLES) return Response.json({ error: 'There are too many tables.' }, { status: 409, headers: PRIVATE });
	const table = emptyTable(name);
	if (body?.document !== undefined && body.document !== null) {
		if (!validDocument(body.document)) return Response.json({ error: 'That canvas can’t be saved.' }, { status: 400, headers: PRIVATE });
		Object.assign(table, { document: body.document }, summarizeDocument(body.document));
	}
	await writeTable(bucket, table);
	return Response.json({ table }, { status: 201, headers: PRIVATE });
};
