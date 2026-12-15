import { fail, redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { BillingError, CENTS_PER_THOUSAND, PACKS, answerGift, balanceOf, billingOn, checkout, giftsGiven, giftsWaiting, ledgerOf, priceOf, startGift } from '$lib/server/pile/billing';
import { CLAIMED_ALLOWANCE, KEY_USES } from '$lib/server/pile/try';
import { sameOrigin } from '$lib/server/form-origin';

export const prerender = false;

/** Sandpile credits: what's left, buying more at cost, and gifts to and from friends. Theirs alone. */
export const load: PageServerLoad = async ({ locals, platform, url, setHeaders }) => {
	const viewer = locals.viewer;
	if (!viewer) redirect(303, `/signin?return=${encodeURIComponent(url.pathname)}`);
	setHeaders({ 'cache-control': 'private, no-store', 'referrer-policy': 'no-referrer' });
	const db = platform?.env?.DB;
	const keys = db
		? (await db.prepare('SELECT t.uses, a.hint FROM try_keys t JOIN api_tokens a ON a.token_hash = t.key_hash AND a.revoked IS NULL WHERE t.claimed_by = ?').bind(viewer.id).all<{ uses: number; hint: string }>()).results
		: [];
	const [balance, ledger, given, waiting] = db
		? await Promise.all([balanceOf(db, viewer.id), ledgerOf(db, viewer.id), giftsGiven(db, viewer.id), giftsWaiting(db, viewer.email)])
		: [0, [], [], []];
	const used = keys.reduce((sum, key) => sum + key.uses, 0);
	const allowance = keys.length ? KEY_USES + CLAIMED_ALLOWANCE : 0;
	return {
		csrf: viewer.csrf, admin: viewer.admin, billing: billingOn(platform?.env), paid: url.searchParams.has('paid'),
		keys: keys.map((key) => key.hint), used, allowance, balance, left: Math.max(0, allowance + balance - used),
		packs: PACKS.map(priceOf), perThousand: CENTS_PER_THOUSAND, ledger, given, waiting
	};
};

async function checked(request: Request, viewer: App.Locals['viewer']) {
	if (!viewer) return { problem: fail(401, { problem: 'Sign in again, then try once more.' }) };
	const form = await request.formData();
	if (!sameOrigin(request) || form.get('csrf') !== viewer.csrf) return { problem: fail(403, { problem: 'That didn’t come from this page. Try again.' }) };
	return { form, viewer };
}

const failed = (error: unknown) => (error instanceof BillingError ? fail(error.status, { problem: error.message }) : Promise.reject(error));

export const actions: Actions = {
	buy: async ({ request, locals, platform, url }) => {
		const { form, viewer, problem } = await checked(request, locals.viewer);
		if (problem) return problem;
		let to: string;
		try { to = await checkout(platform!.env!, viewer!, { requests: Number(form!.get('requests')) }, url.origin); } catch (error) { return failed(error); }
		redirect(303, to);
	},
	gift: async ({ request, locals, platform, url }) => {
		const { form, viewer, problem } = await checked(request, locals.viewer);
		if (problem) return problem;
		const env = platform!.env!;
		const free = form!.get('free') === 'yes' && viewer!.admin;
		let to: string | null = null;
		try {
			const gift = await startGift(env.DB!, viewer!, { email: form!.get('email'), requests: Number(form!.get('requests')), note: form!.get('note'), free });
			if (!free) to = await checkout(env, viewer!, { requests: Number(form!.get('requests')), giftId: gift.id }, url.origin);
		} catch (error) { return failed(error); }
		if (to) redirect(303, to);
		return { gifted: true };
	},
	answer: async ({ request, locals, platform }) => {
		const { form, viewer, problem } = await checked(request, locals.viewer);
		if (problem) return problem;
		try { await answerGift(platform!.env!.DB!, viewer!, String(form!.get('gift')), form!.get('answer') === 'accept'); } catch (error) { return failed(error); }
		return { answered: form!.get('answer') === 'accept' ? 'accepted' : 'declined' };
	}
};
