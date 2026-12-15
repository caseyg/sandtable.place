import { redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';

export const prerender = false;

/** Where "Sign in and claim my key" lands: the starter key is in the tab, and is claimed from here. */
export const load: PageServerLoad = async ({ locals, setHeaders }) => {
	if (!locals.viewer) redirect(303, '/signin?return=/start/claim');
	setHeaders({ 'cache-control': 'private, no-store' });
	return { csrf: locals.viewer.csrf, name: locals.viewer.name || locals.viewer.handle || '' };
};
