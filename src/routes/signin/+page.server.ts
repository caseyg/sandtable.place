import { redirect } from '@sveltejs/kit';
import { safeReturnTo } from '$lib/return-to';
import type { PageServerLoad } from './$types';

export const prerender = false;

export const load: PageServerLoad = async ({ url, locals, setHeaders }) => {
	const returnTo = safeReturnTo(url.searchParams.get('return'), url.origin);
	if (locals.viewer) redirect(303, returnTo || '/tables/');
	setHeaders({ 'cache-control': 'no-store' });
	return { invite: url.searchParams.get('invite')?.slice(0, 40) ?? null, returnTo, expired: url.searchParams.has('expired') };
};
