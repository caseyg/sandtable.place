import { redirect } from '@sveltejs/kit';
import { safeReturnTo } from '$lib/return-to';
import { signinHome } from '$lib/server/accounts/preview-signin';
import type { PageServerLoad } from './$types';

export const prerender = false;

export const load: PageServerLoad = async ({ url, locals, setHeaders, platform }) => {
	const returnTo = safeReturnTo(url.searchParams.get('return'), url.origin);
	if (locals.viewer) redirect(303, returnTo || '/tables/');
	setHeaders({ 'cache-control': 'no-store' });
	return { invite: url.searchParams.get('invite')?.slice(0, 40) ?? null, returnTo, expired: url.searchParams.has('expired'),
		/** Why signing in through the live site didn't work, if it didn't. */
		previewProblem: url.searchParams.get('preview'),
		/** On a preview: the live site whose account signs you in here too. */
		home: signinHome(platform?.env) };
};
