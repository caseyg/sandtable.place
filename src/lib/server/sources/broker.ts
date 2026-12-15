/**
 * Signing in to Are.na and Raindrop for other copies of Sandpile, with this copy's apps, so someone
 * running their own doesn't have to register apps of their own (docs/self-host.md).
 *
 * 1. Their copy keeps a random `verifier` and sends the person here with `return` (its own callback),
 *    its `state`, and `challenge` = sha256(verifier).
 * 2. This copy signs them in with its app, exactly as for its own people, but nobody here needs to be
 *    signed in: the sign-in is tied to the broker row, not to a person.
 * 3. It sends them back to `return` with a one-time `broker_code`, good for two minutes. The tokens are
 *    not in that address: their copy trades the code for them, server to server, with `verifier`.
 *    Someone who sees the address can do nothing with the code.
 *
 * Nothing is kept here once the code is traded. Raindrop tokens are renewed through `refresh`, since
 * that takes this copy's client secret, which never leaves it.
 */
import { appAuthorizeUrl, challenge, ConnectError, exchangeAppCode, ownApp, redirectUri, refreshRaindrop, type ConnectEnv, type Connected } from './connect';
import { randomToken, sha256 } from '../social/dpop';

export type BrokerSource = 'arena' | 'raindrop';
export const isBrokerSource = (value: unknown): value is BrokerSource => value === 'arena' || value === 'raindrop';

const START = 'start';
const HANDOFF = 'handoff';
const START_MINUTES = 10;
const HANDOFF_MINUTES = 2;

async function keep(db: D1Database, key: string, kind: string, source: BrokerSource, data: unknown, minutes: number): Promise<void> {
	const now = Date.now();
	await db.prepare('DELETE FROM broker_pending WHERE expires < ?').bind(new Date(now).toISOString()).run();
	await db.prepare('INSERT INTO broker_pending (state_hash, kind, source, data, expires) VALUES (?, ?, ?, ?, ?)')
		.bind(await sha256(key), kind, source, JSON.stringify(data), new Date(now + minutes * 60_000).toISOString()).run();
}

/** The row for this key, taken so it works once; null when it is another kind, another source, or has expired. */
async function take<T>(db: D1Database, key: string | null | undefined, kind: string, source: BrokerSource): Promise<T | null> {
	if (!key || key.length > 200) return null;
	const row = await db.prepare('DELETE FROM broker_pending WHERE state_hash = ? RETURNING kind, source, data, expires').bind(await sha256(key)).first<{ kind: string; source: string; data: string; expires: string }>();
	if (!row || row.kind !== kind || row.source !== source || Date.parse(row.expires) < Date.now()) return null;
	return JSON.parse(row.data) as T;
}

/** Whether this state is a sign-in begun here for another copy. */
export async function isBrokerState(db: D1Database, state: string | null): Promise<boolean> {
	if (!state || state.length > 200) return false;
	return !!(await db.prepare("SELECT 1 FROM broker_pending WHERE state_hash = ? AND kind = 'start'").bind(await sha256(state)).first());
}

interface BrokerPending { return: string; state: string; challenge: string; verifier: string }
interface Handoff { connected: Connected; challenge: string }

/** A callback address another copy may ask to be sent back to: its own connect callback, over https (or a local run). */
export function returnAddress(value: string | null, source: BrokerSource): URL | null {
	if (!value || value.length > 500) return null;
	try {
		const url = new URL(value);
		const local = url.protocol === 'http:' && (url.hostname === 'localhost' || url.hostname === '127.0.0.1');
		if (url.protocol !== 'https:' && !local) return null;
		if (url.username || url.password || url.search || url.hash) return null;
		return url.pathname === `/api/sources/connect/${source}/callback` ? url : null;
	} catch { return null; }
}

/** Step 1: where to send the person, at Are.na or Raindrop. */
export async function startBroker(env: ConnectEnv, origin: string, source: BrokerSource, query: URLSearchParams): Promise<string> {
	if (!env.DB || !ownApp(env, source)) throw new ConnectError('Signing in through here isn’t set up.');
	const back = returnAddress(query.get('return'), source);
	const state = query.get('state') ?? '';
	const proof = query.get('challenge') ?? '';
	if (!back || !/^[\w-]{16,200}$/.test(state) || !/^[\w-]{43}$/.test(proof)) throw new ConnectError('That sign-in link isn’t right. Start again from your account page.');
	const own = randomToken(), verifier = randomToken(48);
	await keep(env.DB, own, START, source, { return: back.href, state, challenge: proof, verifier } satisfies BrokerPending, START_MINUTES);
	return appAuthorizeUrl(env, source, redirectUri(origin, source), own, verifier);
}

/**
 * Step 2, at this copy's callback, for a state that `startBroker` began: signs in, and answers where
 * to send the person, back at their own copy with a code or with what went wrong.
 */
export async function finishBroker(env: ConnectEnv, origin: string, source: BrokerSource, query: URLSearchParams, fetcher?: (url: string, init?: RequestInit) => Promise<Response>): Promise<string> {
	const pending = await take<BrokerPending>(env.DB!, query.get('state'), START, source);
	if (!pending) throw new ConnectError('That sign-in expired. Start again from your account page.');
	const back = new URL(pending.return);
	back.searchParams.set('state', pending.state);
	const code = query.get('code');
	if (query.get('error') || !code) {
		back.searchParams.set('error', 'access_denied');
		return back.href;
	}
	try {
		const connected = await exchangeAppCode(env, source, code, redirectUri(origin, source), pending.verifier, fetcher);
		const handoff = randomToken();
		await keep(env.DB!, handoff, HANDOFF, source, { connected, challenge: pending.challenge } satisfies Handoff, HANDOFF_MINUTES);
		back.searchParams.set('broker_code', handoff);
	} catch (error) {
		back.searchParams.set('connect_error', error instanceof ConnectError ? error.message : 'That sign-in didn’t go through. Try again in a moment.');
	}
	return back.href;
}

/** Step 3: the other copy trades the code, once, with the verifier only it has. */
export async function redeemBroker(env: ConnectEnv, source: BrokerSource, code: unknown, verifier: unknown): Promise<Connected | null> {
	if (!env.DB || typeof code !== 'string' || typeof verifier !== 'string' || verifier.length > 200) return null;
	const handoff = await take<Handoff>(env.DB, code, HANDOFF, source);
	if (!handoff || (await challenge(verifier)) !== handoff.challenge) return null;
	return handoff.connected;
}

/** New Raindrop tokens for a copy that signed in through here. */
export async function refreshForBroker(env: ConnectEnv, refresh: unknown) {
	if (typeof refresh !== 'string' || !refresh || refresh.length > 500 || !ownApp(env, 'raindrop')) return null;
	try {
		const renewed = await refreshRaindrop({ ...env, CONNECT_BROKER: undefined }, { token: '', refresh });
		return { token: renewed.token, refresh: renewed.refresh, expires: renewed.expires };
	} catch { return null; }
}
