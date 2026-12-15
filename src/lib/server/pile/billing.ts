/**
 * Sandpile credits: paying for your own processing at cost, and gifting it.
 *
 * A credit is one processed request (a link read, screenshotted, summarised and embedded). A claimed
 * starter key keeps working on the account's free allowance, then on its credits: the key never
 * changes. Credits are bought through Stripe Checkout at what the work costs Sandpile plus Stripe's
 * own fee, nothing more. Until Stripe is set up (both STRIPE_* secrets), buying and paid gifts are
 * off and the page says so; the admin can still grant credits.
 */
import { randomToken } from '../social/dpop';

export interface BillingEnv {
	DB?: D1Database;
	STRIPE_SECRET_KEY?: string;
	STRIPE_WEBHOOK_SECRET?: string;
}

/**
 * What 1,000 requests cost Sandpile, in cents: page reading and screenshots on Browser Rendering
 * (~$0.10), embeddings and a short summary on Workers AI (~$0.25), storage and Worker time (~$0.05).
 */
export const CENTS_PER_THOUSAND = 40;
/** Stripe's fee on a card payment: 2.9% + 30¢. Passed on as it is. */
const STRIPE_PERCENT = 0.029, STRIPE_FIXED = 30;
export const PACKS = [2_000, 10_000, 50_000] as const;
export const MOST_REQUESTS = 1_000_000;

export interface Price { requests: number; work: number; fee: number; cents: number }

/** The price of some requests: their cost, and Stripe's fee on the whole, rounded up to the cent. */
export function priceOf(requests: number): Price {
	const work = Math.ceil((requests * CENTS_PER_THOUSAND) / 1000);
	const cents = Math.ceil((work + STRIPE_FIXED) / (1 - STRIPE_PERCENT));
	return { requests, work, fee: cents - work, cents };
}

export const billingOn = (env: BillingEnv | undefined) => !!(env?.STRIPE_SECRET_KEY && env?.STRIPE_WEBHOOK_SECRET);

export class BillingError extends Error {
	constructor(public code: 'billing_off' | 'invalid' | 'not_found' | 'stripe', message: string, public status = 400) { super(message); }
}

const now = () => new Date().toISOString();
const validRequests = (requests: unknown): requests is number => Number.isInteger(requests) && (requests as number) >= 100 && (requests as number) <= MOST_REQUESTS;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function balanceOf(db: D1Database, userId: string): Promise<number> {
	const row = await db.prepare('SELECT coalesce(sum(requests), 0) AS n FROM credits WHERE user_id = ?').bind(userId).first<{ n: number }>();
	return row?.n ?? 0;
}

export interface LedgerRow { id: string; requests: number; cents: number; kind: string; created: string; from: string | null }

export async function ledgerOf(db: D1Database, userId: string): Promise<LedgerRow[]> {
	const { results } = await db.prepare(`SELECT c.id, c.requests, c.cents, c.kind, c.created, u.name AS giver FROM credits c
		LEFT JOIN gifts g ON g.id = c.gift_id LEFT JOIN users u ON u.id = g.from_user AND c.kind = 'gift'
		WHERE c.user_id = ? ORDER BY c.created DESC LIMIT 50`).bind(userId).all<{ id: string; requests: number; cents: number; kind: string; created: string; giver: string | null }>();
	return results.map((row) => ({ id: row.id, requests: row.requests, cents: row.cents, kind: row.kind, created: row.created, from: row.giver }));
}

/** Adds credits. `checkout` makes it happen once per Stripe session, however often Stripe says so. */
export async function addCredits(db: D1Database, userId: string, given: { requests: number; cents?: number; kind: 'purchase' | 'gift' | 'returned' | 'grant'; giftId?: string; checkout?: string }): Promise<boolean> {
	const result = await db.prepare('INSERT OR IGNORE INTO credits (id, user_id, requests, cents, kind, gift_id, checkout, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
		.bind(`cr_${randomToken(9)}`, userId, given.requests, given.cents ?? 0, given.kind, given.giftId ?? null, given.checkout ?? null, now()).run();
	return (result.meta?.changes ?? 0) > 0;
}

// ——— Gifts

export interface GiftView { id: string; requests: number; cents: number; note: string | null; status: string; created: string; answered: string | null; other: string }

/** Gifts someone made: to whom, how big, and whether it was taken. Never what was done with it. */
export async function giftsGiven(db: D1Database, userId: string): Promise<GiftView[]> {
	const { results } = await db.prepare("SELECT id, requests, cents, note, status, created, answered, to_email AS other FROM gifts WHERE from_user = ? AND status != 'unpaid' ORDER BY created DESC LIMIT 50")
		.bind(userId).all<GiftView>();
	return results;
}

/** Gifts waiting for this person, by the address they sign in with. */
export async function giftsWaiting(db: D1Database, email: string): Promise<GiftView[]> {
	const { results } = await db.prepare(`SELECT g.id, g.requests, g.cents, g.note, g.status, g.created, g.answered, u.name AS other FROM gifts g JOIN users u ON u.id = g.from_user
		WHERE g.to_email = ? AND g.status = 'pending' ORDER BY g.created DESC`).bind(email.toLowerCase()).all<GiftView>();
	return results;
}

/** Starts a gift. Paid ones wait for Stripe; the admin's are free and wait for an answer at once. */
export async function startGift(db: D1Database, from: { id: string; email: string; admin: boolean }, given: { email: unknown; requests: unknown; note?: unknown; free?: boolean }): Promise<{ id: string; price: Price }> {
	const email = typeof given.email === 'string' ? given.email.trim().toLowerCase() : '';
	if (!EMAIL.test(email) || email.length > 200) throw new BillingError('invalid', 'Give the email address they sign in with.');
	if (email === from.email.toLowerCase()) throw new BillingError('invalid', 'That’s your own address. Add credits for yourself instead.');
	if (!validRequests(given.requests)) throw new BillingError('invalid', `A gift is from 100 to ${MOST_REQUESTS.toLocaleString('en-US')} requests.`);
	const note = typeof given.note === 'string' ? given.note.replace(/\s+/g, ' ').trim().slice(0, 200) || null : null;
	const free = !!given.free && from.admin;
	const price = priceOf(given.requests);
	const id = `gift_${randomToken(9)}`;
	await db.prepare('INSERT INTO gifts (id, from_user, to_email, requests, cents, note, status, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
		.bind(id, from.id, email, given.requests, free ? 0 : price.cents, note, free ? 'pending' : 'unpaid', now()).run();
	return { id, price };
}

/** Accepts or declines a gift meant for this person. A declined gift goes back to its giver as credits. */
export async function answerGift(db: D1Database, person: { id: string; email: string }, giftId: string, accept: boolean): Promise<void> {
	const gift = await db.prepare("SELECT id, from_user, requests, cents FROM gifts WHERE id = ? AND to_email = ? AND status = 'pending'").bind(giftId, person.email.toLowerCase())
		.first<{ id: string; from_user: string; requests: number; cents: number }>();
	if (!gift) throw new BillingError('not_found', 'That gift isn’t waiting for you any more.', 404);
	const changed = await db.prepare("UPDATE gifts SET status = ?, to_user = ?, answered = ? WHERE id = ? AND status = 'pending'").bind(accept ? 'accepted' : 'declined', person.id, now(), gift.id).run();
	if ((changed.meta?.changes ?? 0) === 0) return;
	if (accept) await addCredits(db, person.id, { requests: gift.requests, cents: gift.cents, kind: 'gift', giftId: gift.id });
	else if (gift.cents > 0) await addCredits(db, gift.from_user, { requests: gift.requests, cents: gift.cents, kind: 'returned', giftId: gift.id });
}

// ——— Stripe

/** A Stripe Checkout page for some requests, for the person themselves or as a gift. */
export async function checkout(env: BillingEnv, person: { id: string; email: string }, given: { requests: number; giftId?: string }, origin: string, fetcher: typeof fetch = fetch): Promise<string> {
	if (!billingOn(env)) throw new BillingError('billing_off', 'Buying credits isn’t open yet. Sandpile is invite-only for now.', 503);
	if (!validRequests(given.requests)) throw new BillingError('invalid', `Choose from 100 to ${MOST_REQUESTS.toLocaleString('en-US')} requests.`);
	const price = priceOf(given.requests);
	const label = `Sandpile: ${given.requests.toLocaleString('en-US')} requests${given.giftId ? ' (gift)' : ''}`;
	const form = new URLSearchParams({
		mode: 'payment',
		customer_email: person.email,
		client_reference_id: person.id,
		success_url: `${origin}/account/credits?paid={CHECKOUT_SESSION_ID}`,
		cancel_url: `${origin}/account/credits`,
		'line_items[0][quantity]': '1',
		'line_items[0][price_data][currency]': 'usd',
		'line_items[0][price_data][unit_amount]': String(price.cents),
		'line_items[0][price_data][product_data][name]': label,
		'line_items[0][price_data][product_data][description]': `At cost: ${money(price.work)} of processing and ${money(price.fee)} Stripe fee.`,
		'metadata[user_id]': person.id,
		'metadata[requests]': String(given.requests),
		...(given.giftId ? { 'metadata[gift_id]': given.giftId } : {})
	});
	const response = await fetcher('https://api.stripe.com/v1/checkout/sessions', {
		method: 'POST', body: form, headers: { authorization: `Bearer ${env.STRIPE_SECRET_KEY}`, 'content-type': 'application/x-www-form-urlencoded' }
	});
	const session = (await response.json().catch(() => null)) as { id?: string; url?: string } | null;
	if (!response.ok || !session?.url || !session.id) throw new BillingError('stripe', 'Stripe didn’t open a checkout. Try again in a moment.', 502);
	if (given.giftId) await env.DB!.prepare("UPDATE gifts SET checkout = ? WHERE id = ? AND from_user = ? AND status = 'unpaid'").bind(session.id, given.giftId, person.id).run();
	return session.url;
}

export const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;

/** Checks a Stripe webhook's signature (`Stripe-Signature: t=…,v1=…`) against the endpoint's secret. */
export async function verifyStripe(body: string, header: string | null, secret: string, nowSeconds = Math.floor(Date.now() / 1000)): Promise<boolean> {
	if (!header) return false;
	const parts = header.split(',').map((part) => part.split('=') as [string, string]);
	const time = parts.find(([key]) => key === 't')?.[1];
	const signatures = parts.filter(([key]) => key === 'v1').map(([, value]) => value);
	if (!time || !signatures.length || Math.abs(nowSeconds - Number(time)) > 300) return false;
	const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
	const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${time}.${body}`)));
	const expected = [...mac].map((byte) => byte.toString(16).padStart(2, '0')).join('');
	return signatures.some((signature) => signature.length === expected.length && [...signature].reduce((diff, char, i) => diff | (char.charCodeAt(0) ^ expected.charCodeAt(i)), 0) === 0);
}

/** A paid Checkout Session: credits for the buyer, or a gift now waiting for its person. */
export async function settleCheckout(db: D1Database, session: { id: string; payment_status?: string; amount_total?: number; metadata?: Record<string, string> }): Promise<'credited' | 'gift' | 'ignored'> {
	if (session.payment_status !== 'paid') return 'ignored';
	const userId = session.metadata?.user_id, requests = Number(session.metadata?.requests);
	if (!userId || !validRequests(requests)) return 'ignored';
	const giftId = session.metadata?.gift_id;
	if (giftId) {
		const result = await db.prepare("UPDATE gifts SET status = 'pending', checkout = ?, cents = ? WHERE id = ? AND from_user = ? AND status = 'unpaid'")
			.bind(session.id, session.amount_total ?? 0, giftId, userId).run();
		return (result.meta?.changes ?? 0) > 0 ? 'gift' : 'ignored';
	}
	return (await addCredits(db, userId, { requests, cents: session.amount_total ?? 0, kind: 'purchase', checkout: session.id })) ? 'credited' : 'ignored';
}
