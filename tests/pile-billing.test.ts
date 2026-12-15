import { describe, expect, test } from 'bun:test';
import { memoryD1, person } from './helpers/d1';
import { addCredits, answerGift, balanceOf, billingOn, checkout, giftsGiven, giftsWaiting, priceOf, settleCheckout, startGift, verifyStripe } from '../src/lib/server/pile/billing';
import { admit, claimKey, CLAIMED_ALLOWANCE, KEY_USES } from '../src/lib/server/pile/try';

const visitor = () => new Request('https://pile.sandtable.place/v1/try', { headers: { 'cf-connecting-ip': `203.0.113.${Math.floor(Math.random() * 250)}` } });

async function sign(body: string, secret: string, time: number) {
	const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
	const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${time}.${body}`)));
	return `t=${time},v1=${[...mac].map((byte) => byte.toString(16).padStart(2, '0')).join('')}`;
}

describe('prices', () => {
	test('at cost: the work plus Stripe’s fee, rounded up', () => {
		const price = priceOf(10_000);
		expect(price.work).toBe(400);
		expect(price.cents).toBe(Math.ceil((400 + 30) / 0.971));
		expect(price.fee).toBe(price.cents - price.work);
	});
});

describe('credits on the same key', () => {
	test('a claimed key runs past its allowance on credits, then asks for more', async () => {
		const db = memoryD1();
		const user = await person(db);
		const first = await admit(db, visitor(), null);
		await claimKey(db, user, first.key!);
		for (let i = 1; i < KEY_USES + CLAIMED_ALLOWANCE; i++) await admit(db, visitor(), first.key);
		await expect(admit(db, visitor(), first.key)).rejects.toMatchObject({ code: 'credits_needed' });
		await addCredits(db, user, { requests: 2, kind: 'grant' });
		const after = await admit(db, visitor(), first.key);
		expect(after.remaining).toBe(1);
		await admit(db, visitor(), first.key);
		await expect(admit(db, visitor(), first.key)).rejects.toMatchObject({ code: 'credits_needed' });
	});
});

describe('stripe', () => {
	test('off until both secrets are set', async () => {
		expect(billingOn({})).toBe(false);
		expect(billingOn({ STRIPE_SECRET_KEY: 'sk', STRIPE_WEBHOOK_SECRET: 'wh' })).toBe(true);
		await expect(checkout({ DB: memoryD1() }, { id: 'u', email: 'a@b.c' }, { requests: 2000 }, 'https://x')).rejects.toMatchObject({ code: 'billing_off' });
	});

	test('signatures are checked, and a paid session credits once', async () => {
		const body = '{"type":"checkout.session.completed"}';
		const now = 1_800_000_000;
		expect(await verifyStripe(body, await sign(body, 'whsec', now), 'whsec', now)).toBe(true);
		expect(await verifyStripe(body, await sign(body, 'other', now), 'whsec', now)).toBe(false);
		expect(await verifyStripe(body, await sign(body, 'whsec', now - 600), 'whsec', now)).toBe(false);
		const db = memoryD1();
		const user = await person(db);
		const session = { id: 'cs_1', payment_status: 'paid', amount_total: 443, metadata: { user_id: user, requests: '10000' } };
		expect(await settleCheckout(db, session)).toBe('credited');
		expect(await settleCheckout(db, session)).toBe('ignored');
		expect(await balanceOf(db, user)).toBe(10_000);
	});

	test('checkout sends the price to Stripe', async () => {
		let sent: URLSearchParams | null = null;
		const fake = (async (_url: string, init: RequestInit) => { sent = init.body as URLSearchParams; return Response.json({ id: 'cs_2', url: 'https://checkout.stripe.com/x' }); }) as unknown as typeof fetch;
		const to = await checkout({ DB: memoryD1(), STRIPE_SECRET_KEY: 'sk', STRIPE_WEBHOOK_SECRET: 'wh' }, { id: 'u1', email: 'a@b.c' }, { requests: 2000 }, 'https://pile.sandtable.place', fake);
		expect(to).toBe('https://checkout.stripe.com/x');
		expect(sent!.get('line_items[0][price_data][unit_amount]')).toBe(String(priceOf(2000).cents));
		expect(sent!.get('metadata[requests]')).toBe('2000');
	});
});

describe('gifts', () => {
	test('a paid gift waits for its person; declining sends it back; the giver sees only status', async () => {
		const db = memoryD1();
		const giver = await person(db, 'giver');
		const friend = await person(db, 'friend');
		const gift = await startGift(db, { id: giver, email: 'giver@example.com', admin: false }, { email: 'Friend@Example.com', requests: 2000, note: 'for your links' });
		expect(await giftsWaiting(db, 'friend@example.com')).toEqual([]);
		await settleCheckout(db, { id: 'cs_g', payment_status: 'paid', amount_total: 114, metadata: { user_id: giver, requests: '2000', gift_id: gift.id } });
		expect((await giftsWaiting(db, 'friend@example.com')).map((one) => one.requests)).toEqual([2000]);
		await answerGift(db, { id: friend, email: 'friend@example.com' }, gift.id, false);
		expect(await balanceOf(db, friend)).toBe(0);
		expect(await balanceOf(db, giver)).toBe(2000);
		expect((await giftsGiven(db, giver))[0]).toMatchObject({ status: 'declined', other: 'friend@example.com' });
		await expect(answerGift(db, { id: friend, email: 'friend@example.com' }, gift.id, true)).rejects.toMatchObject({ code: 'not_found' });
	});

	test('the admin can give free; others can’t, and not to themselves', async () => {
		const db = memoryD1();
		const admin = await person(db, 'admin');
		const friend = await person(db, 'friend');
		const free = await startGift(db, { id: admin, email: 'admin@example.com', admin: true }, { email: 'friend@example.com', requests: 500, free: true });
		await answerGift(db, { id: friend, email: 'friend@example.com' }, free.id, true);
		expect(await balanceOf(db, friend)).toBe(500);
		await expect(startGift(db, { id: friend, email: 'friend@example.com', admin: false }, { email: 'friend@example.com', requests: 500 })).rejects.toMatchObject({ code: 'invalid' });
		const notFree = await startGift(db, { id: friend, email: 'friend@example.com', admin: false }, { email: 'admin@example.com', requests: 500, free: true });
		expect(await giftsWaiting(db, 'admin@example.com')).toEqual([]);
		expect(notFree.id).toMatch(/^gift_/);
	});
});
