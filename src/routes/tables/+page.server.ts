import { listPublishedTables, listTables, tablesStore } from '$lib/server/tables';
import { publicPerson } from '$lib/server/accounts/session';
import type { PageServerLoad } from './$types';

export const prerender = false;

/**
 * Everyone's published tables, and for someone signed in their own tables too, drafts included.
 * The page used to fetch the second list from the browser after it loaded; when that check failed
 * (a blocker, a dropped request, a page still running an older build) a signed-in person saw no
 * tables at all and no way to sign in, so the server, which already knows who is asking, sends them.
 */
export const load: PageServerLoad = async ({ platform, setHeaders, locals }) => {
	const store = tablesStore(platform?.env);
	const viewer = locals.viewer;
	if (!viewer) {
		setHeaders({ 'cache-control': 'public, max-age=60' });
		return { tables: await listPublishedTables(store), signedIn: false as const, own: null };
	}
	const [tables, mine] = await Promise.all([listPublishedTables(store), listTables(store, viewer.id, { drafts: true })]);
	return { tables, signedIn: true as const, own: { user: publicPerson(viewer), csrf: viewer.csrf, tables: mine } };
};
