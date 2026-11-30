import type { RequestHandler } from './$types';
import { redeemEmailLink, startSession } from '$lib/server/accounts/store';
import { safeReturnTo } from '$lib/return-to';

export const prerender = false;

/** The emailed link: signs the person in (making their account if they're new) and sends them on. */
export const GET: RequestHandler = async ({ url, platform }) => {
	const db = platform?.env?.DB;
	const redeemed = db ? await redeemEmailLink(db, url.searchParams.get('token') ?? '') : null;
	if (!db || !redeemed) return new Response(null, { status: 303, headers: { location: '/signin?expired=1', 'cache-control': 'no-store' } });
	const { cookie } = await startSession(db, redeemed.user.id);
	const isNew = Date.now() - Date.parse(redeemed.user.created) < 60_000;
	const location = isNew ? '/account?welcome=1' : safeReturnTo(redeemed.returnTo, url.origin) || '/tables';
	return new Response(null, { status: 303, headers: { location, 'set-cookie': cookie, 'cache-control': 'no-store' } });
};
