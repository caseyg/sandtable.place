import { error, redirect } from '@sveltejs/kit';
import { readTable, tablesStore } from '$lib/server/tables';
import { isPublished, validId } from '$lib/tables';
import { keepPass, passFor, PASS_COOKIE, PASS_COOKIE_OPTIONS, PASS_PARAM } from '$lib/server/table-pass';
import { userById } from '$lib/server/accounts/store';
import { joinTable, tableAi } from '$lib/server/ai-settings';
import type { AiChoice } from '$lib/ai-features';
import { siteLicenseKey } from '$lib/tldraw-license';
import type { PageServerLoad } from './$types';

export const prerender = false;

/** A saved table, with whose it is and what this browser may do with it. */
export const load: PageServerLoad = async ({ params, platform, url, setHeaders, request, cookies, locals }) => {
	if (!validId(params.id)) error(404, 'No such table');
	const env = platform?.env;
	const state = env?.STATE;
	// An invitation link: this browser keeps its pass, and the pass leaves the address.
	if (url.searchParams.has(PASS_PARAM)) {
		const kept = await keepPass(state, request, params.id, url.searchParams.get(PASS_PARAM));
		if (kept) cookies.set(PASS_COOKIE, kept, PASS_COOKIE_OPTIONS);
		const clean = new URL(url);
		clean.searchParams.delete(PASS_PARAM);
		redirect(303, clean.pathname + clean.search);
	}
	// Calls need the page's room; changing the table together on one needs the table's own.
	const calls = env?.CURSORS ? { sync: !!env.TABLE_SYNC } : null;
	const table = await readTable(tablesStore(env), params.id);
	if (!table) error(404, 'No such table');
	const owner = !!locals.viewer && locals.viewer.id === table.owner;
	// A pass lets this browser see the table, and change it where the pass says so; the owner needs none.
	const held = !owner ? await passFor(request, state, table.id) : null;
	// Joining a call needs signing in, so the guest's own AI choice applies (`server/call.ts`).
	const pass = held ? { edit: held.edit, call: held.call && !!locals.viewer, ...(held.call && !locals.viewer ? { callNeedsSignIn: true } : {}), ...(held.edit ? { csrf: held.csrf } : {}) } : null;
	// Someone signed in who reached it by an invitation has joined it: from now on, what AI may do here needs their yes too.
	if (held && locals.viewer) await joinTable(env?.DB, table.id, locals.viewer.id);
	// Which AI features work here: those the owner and everyone who has joined have on.
	const ai: AiChoice = await tableAi(env?.DB, table.id).catch(() => ({}));
	const person = env?.DB ? await userById(env.DB, table.owner).catch(() => null) : null;
	const by = person ? { name: person.name, handle: person.handle } : null;
	// tldraw's key, which the canvas needs on sandtable.place; it is public by design.
	const tldrawKey = siteLicenseKey(env);
	// A draft is its owner's alone: anyone else finds nothing here.
	if (!isPublished(table)) {
		if (!owner && !pass) error(404, 'No such table');
		setHeaders({ 'cache-control': 'private, no-store', 'x-robots-tag': 'noindex' });
		return { id: params.id, table, pass, calls, by, owner, ai, tldrawKey };
	}
	// Who is signed in changes the page, so it isn't shared between people.
	setHeaders({ 'cache-control': locals.viewer || pass ? 'private, no-cache' : 'no-cache' });
	return { id: params.id, table, pass, calls, by, owner, ai, tldrawKey };
};
