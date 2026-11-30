import { listPublishedTables, tablesStore } from '$lib/server/tables';
import type { PageServerLoad } from './$types';

export const prerender = false;

/** Everyone's published tables; the page adds the signed-in person's own once it knows who they are. */
export const load: PageServerLoad = async ({ platform, setHeaders, locals }) => {
	if (!locals.viewer) setHeaders({ 'cache-control': 'public, max-age=60' });
	return { tables: await listPublishedTables(tablesStore(platform?.env)), signedIn: !!locals.viewer };
};
