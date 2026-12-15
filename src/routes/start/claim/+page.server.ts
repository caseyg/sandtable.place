import type { PageServerLoad } from './$types';

export const prerender = false;

/**
 * Claiming a starter key. Signed out, the page keeps the key on the device and asks to sign in
 * (an emailed sign-in link can open in another tab); signed in, it claims it.
 */
export const load: PageServerLoad = async ({ locals, setHeaders }) => {
	setHeaders({ 'cache-control': 'private, no-store' });
	const viewer = locals.viewer;
	return viewer ? { signedIn: true as const, csrf: viewer.csrf, name: viewer.name || viewer.handle || '', email: viewer.email } : { signedIn: false as const, csrf: '', name: '', email: '' };
};
