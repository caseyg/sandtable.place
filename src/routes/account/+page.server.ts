import { redirect } from '@sveltejs/kit';
import { passkeysFor } from '$lib/server/accounts/store';
import type { PageServerLoad } from './$types';

export const prerender = false;

export const load: PageServerLoad = async ({ locals, platform, url, setHeaders }) => {
	const viewer = locals.viewer;
	if (!viewer) redirect(303, `/signin?return=${encodeURIComponent(url.pathname)}`);
	setHeaders({ 'cache-control': 'private, no-store', 'referrer-policy': 'no-referrer' });
	const passkeys = platform?.env?.DB ? (await passkeysFor(platform.env.DB, viewer.id)).map(({ id, name, created }) => ({ id, name, created })) : [];
	return {
		user: { id: viewer.id, email: viewer.email, name: viewer.name, handle: viewer.handle, admin: viewer.admin, created: viewer.created },
		csrf: viewer.csrf,
		passkeys,
		welcome: url.searchParams.has('welcome')
	};
};
