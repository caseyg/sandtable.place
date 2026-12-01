import { redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';

export const prerender = false;

/** The page where a person looks through everything kept for them. Theirs alone: signed out, it asks them to sign in. */
export const load: PageServerLoad = async ({ locals, url, setHeaders }) => {
	if (!locals.viewer) redirect(303, `/signin?return=${encodeURIComponent(url.pathname + url.search)}`);
	setHeaders({ 'cache-control': 'private, no-store', 'referrer-policy': 'no-referrer' });
	return { source: url.searchParams.get('source')?.slice(0, 40) ?? '', item: url.searchParams.get('item')?.slice(0, 600) ?? '' };
};
