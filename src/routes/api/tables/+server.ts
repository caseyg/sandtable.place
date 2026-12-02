import type { RequestHandler } from './$types';
import { cleanName, emptyTable, MAX_TABLES, summarizeDocument, validDocument } from '$lib/tables';
import { countTables, listPublishedTables, listTables, readTable, searchTables, tablesStore, tableWords, writeTable } from '$lib/server/tables';
import { PRIVATE, signedInWrite, viewerFor } from '$lib/server/tables-api';
import { publicPerson } from '$lib/server/accounts/session';

export const prerender = false;

/** An id a device made for a table (`newTableId`): ten letters and digits. */
const PROPOSED_ID = /^[a-z0-9]{10}$/;

/**
 * Everyone gets the tables people have published. Someone signed in also gets their own tables,
 * drafts included, who they are, and a CSRF token to change them. `?search=` finds the things on
 * their own tables that hold the words (signed out, nothing). `?words=<id>,<id>` gives what each of
 * those tables says (their own, and anyone's published), for the list of tables to search as you
 * type, with or without a connection.
 */
export const GET: RequestHandler = async ({ request, platform, url }) => {
	const env = platform?.env;
	const store = tablesStore(env);
	const viewer = await viewerFor(request, env).catch(() => null);
	const search = url.searchParams.get('search')?.trim().slice(0, 100);
	if (search !== undefined) {
		const results = !viewer || search.length < 2 ? [] : await searchTables(store, viewer.id, search, true);
		return Response.json({ results }, { headers: PRIVATE });
	}
	const asked = url.searchParams.get('words');
	if (asked !== null) return Response.json({ words: await tableWords(store, viewer?.id ?? null, asked.split(',')) }, { headers: PRIVATE });
	const published = await listPublishedTables(store);
	if (!viewer) return Response.json({ published, user: null }, { headers: { 'cache-control': 'public, max-age=60' } });
	const tables = await listTables(store, viewer.id, { drafts: true });
	return Response.json({ published, tables, user: publicPerson(viewer), csrf: viewer.csrf }, { headers: PRIVATE });
};

/** Creates one of the signed-in person's tables, as a draft: `{ name }`, empty, or with a canvas to start from (`document`). */
export const POST: RequestHandler = async ({ request, platform }) => {
	const allowed = await signedInWrite(request, platform?.env);
	if (allowed instanceof Response) return allowed;
	const { viewer, store } = allowed;
	const body = (await request.json().catch(() => null)) as { id?: unknown; name?: unknown; document?: unknown } | null;
	const name = cleanName(body?.name) ?? 'Untitled table';
	// A table made on a device first (local-first, `$lib/offline-tables`) comes with the id it was given
	// there. Sending it again (an answer lost on the way) finds the one already made.
	const id = typeof body?.id === 'string' && PROPOSED_ID.test(body.id) ? body.id : undefined;
	if (body?.id !== undefined && !id) return Response.json({ error: 'That id can’t be used.' }, { status: 400, headers: PRIVATE });
	if (id) {
		const existing = await readTable(store, id);
		if (existing) return existing.owner === viewer.id ? Response.json({ table: existing }, { status: 200, headers: PRIVATE }) : Response.json({ error: 'That id is taken.' }, { status: 409, headers: PRIVATE });
	}
	if ((await countTables(store, viewer.id)) >= MAX_TABLES) return Response.json({ error: 'You have as many tables as one person can keep. Delete one to make another.' }, { status: 409, headers: PRIVATE });
	const table = emptyTable(name, viewer.id, id);
	if (body?.document !== undefined && body.document !== null) {
		if (!validDocument(body.document)) return Response.json({ error: 'That canvas can’t be saved.' }, { status: 400, headers: PRIVATE });
		Object.assign(table, { document: body.document }, summarizeDocument(body.document));
	}
	await writeTable(store, table);
	return Response.json({ table }, { status: 201, headers: PRIVATE });
};
