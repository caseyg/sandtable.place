import { error } from '@sveltejs/kit';
import { readTable, tablesStore } from '$lib/server/tables';
import { isPublished, validId } from '$lib/tables';
import { siteLicenseKey } from '$lib/tldraw-license';
import type { PageServerLoad } from './$types';

export const prerender = false;

/** A published table, framed on another site. Drafts never show here, even to their owner. */
export const load: PageServerLoad = async ({ params, platform, setHeaders }) => {
	if (!validId(params.id)) error(404, 'No such table');
	const table = await readTable(tablesStore(platform?.env), params.id);
	setHeaders({ 'cache-control': 'public, max-age=60' });
	return { id: params.id, table: table && isPublished(table) ? table : null, tldrawKey: siteLicenseKey(platform?.env) };
};
