import { error, redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';

export const prerender = false;

export const load: PageServerLoad = ({ locals, url, setHeaders }) => {
	if (!locals.viewer) redirect(303, `/signin?return=${encodeURIComponent(url.pathname)}`);
	if (!locals.viewer.admin) error(404, 'Not found');
	setHeaders({ 'cache-control': 'private, no-store' });
	return { csrf: locals.viewer.csrf };
};
