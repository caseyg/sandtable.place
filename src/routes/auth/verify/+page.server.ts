import { redirect } from '@sveltejs/kit';
import { redeemEmailLink, SESSION_COOKIE, SESSION_DAYS, startSession } from '$lib/server/accounts/store';
import { safeReturnTo } from '$lib/return-to';
import type { Actions, PageServerLoad } from './$types';

export const prerender = false;

/**
 * The emailed link opens a page with one button, and the button signs in. Opening the link alone
 * uses nothing: mail scanners that open every link would otherwise spend it before the person can.
 */
export const load: PageServerLoad = async ({ url, setHeaders }) => {
	setHeaders({ 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' });
	return { token: (url.searchParams.get('token') ?? '').slice(0, 100) };
};

export const actions: Actions = {
	default: async ({ request, platform, url, cookies }) => {
		const db = platform?.env?.DB;
		const token = String((await request.formData()).get('token') ?? '');
		const redeemed = db ? await redeemEmailLink(db, token) : null;
		if (!db || !redeemed) redirect(303, '/signin?expired=1');
		const session = await startSession(db, redeemed.user.id);
		cookies.set(SESSION_COOKIE, session.token, { path: '/', httpOnly: true, secure: true, sameSite: 'lax', maxAge: SESSION_DAYS * 86400 });
		const isNew = Date.now() - Date.parse(redeemed.user.created) < 60_000;
		redirect(303, isNew ? '/account?welcome=1' : safeReturnTo(redeemed.returnTo, url.origin) || '/tables/');
	}
};
