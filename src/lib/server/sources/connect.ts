/**
 * Linking a source by signing in to it, so a person can only bring in accounts that are theirs.
 *
 * - Are.na and Raindrop: OAuth apps registered for sandtable.place (`ARENA_CLIENT_ID` and
 *   `ARENA_CLIENT_SECRET`, `RAINDROP_CLIENT_ID` and `RAINDROP_CLIENT_SECRET`). Their tokens are kept
 *   in the person's own copy and used to read, which also gives each person their own rate limit.
 * - Mastodon: Sandtable registers itself with each server the first time someone from it connects,
 *   asking only to read accounts and posts. The token is kept and used the same way.
 * - Bluesky: atproto OAuth with only the `atproto` scope, which proves who someone is and nothing
 *   more. The tokens are revoked at once; posts are read from Bluesky's public API.
 *
 * However they are read, only public items are ever copied (see each plugin).
 *
 * A sign-in in progress is a row in D1 (`oauth_pending`), tied to the signed-in person, good once
 * for ten minutes: a callback that comes back for anyone else, or later, is refused.
 */
import { clientAssertion, dpopProof, generateSigningKey, publicJwk, randomToken, sha256, type SigningKey } from '../social/dpop';
import { publicUrl, safePublicFetch } from '../net/public-fetch';
import type { SourceAuth, SourceId } from '../../source-links';

export type ConnectSource = Extract<SourceId, 'arena' | 'raindrop' | 'bluesky' | 'mastodon'>;
export const CONNECT_SOURCES: readonly ConnectSource[] = ['arena', 'raindrop', 'bluesky', 'mastodon'];
export const isConnectSource = (value: unknown): value is ConnectSource => CONNECT_SOURCES.includes(value as ConnectSource);

export interface ConnectEnv {
	DB?: D1Database;
	STATE?: R2Bucket;
	ARENA_CLIENT_ID?: string;
	ARENA_CLIENT_SECRET?: string;
	RAINDROP_CLIENT_ID?: string;
	RAINDROP_CLIENT_SECRET?: string;
	/**
	 * A copy without its own Are.na or Raindrop app signs people in through this one's
	 * (`broker.ts`), such as `https://sandtable.place`. Unset on sandtable.place itself.
	 */
	CONNECT_BROKER?: string;
}

/** What a finished sign-in proves: who they are there, and what is kept to read with. */
export interface Connected { account: string; auth: SourceAuth }

/** A refusal in the person's own terms. */
export class ConnectError extends Error {
	constructor(message: string) { super(message); this.name = 'ConnectError'; }
}

type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;
const PENDING_MINUTES = 10;
const USER_AGENT = 'Sandtable/1.0 (+https://sandtable.place/about/data/)';

/** Whether this source can be connected here: the app it needs is set up. */
export function connectAvailable(env: ConnectEnv | undefined, source: ConnectSource): boolean {
	if (!env?.DB) return false;
	if (source === 'arena' || source === 'raindrop') return ownApp(env, source) || !!brokerOf(env);
	return source === 'mastodon' || !!env.STATE;
}

/** Whether this copy has its own app registered with the service. */
export function ownApp(env: ConnectEnv, source: 'arena' | 'raindrop'): boolean {
	return source === 'arena' ? !!env.ARENA_CLIENT_ID && !!env.ARENA_CLIENT_SECRET : !!env.RAINDROP_CLIENT_ID && !!env.RAINDROP_CLIENT_SECRET;
}

/** The copy that signs people in for this one, when this one has no app of its own: its https origin. */
export function brokerOf(env: ConnectEnv | undefined): string | null {
	try {
		const url = new URL(env?.CONNECT_BROKER ?? '');
		return url.protocol === 'https:' || url.hostname === 'localhost' ? url.origin : null;
	} catch { return null; }
}

export const redirectUri = (origin: string, source: ConnectSource) => `${origin}/api/sources/connect/${source}/callback`;
export const blueskyClientId = (origin: string) => `${origin}/oauth/bluesky/client-metadata.json`;

/* Sign-ins in progress */

async function savePending(db: D1Database, state: string, user: string, source: ConnectSource, data: Record<string, unknown>): Promise<void> {
	const now = new Date();
	await db.prepare('DELETE FROM oauth_pending WHERE expires < ?').bind(now.toISOString()).run();
	await db.prepare('INSERT INTO oauth_pending (state_hash, user_id, source, data, expires) VALUES (?, ?, ?, ?, ?)')
		.bind(await sha256(state), user, source, JSON.stringify(data), new Date(now.getTime() + PENDING_MINUTES * 60_000).toISOString()).run();
}

/** The sign-in this state began, taken so it can't be used twice; null when it isn't this person's, or has expired. */
async function takePending<T>(db: D1Database, state: string | null, user: string, source: ConnectSource): Promise<T | null> {
	if (!state || state.length > 200) return null;
	const row = await db.prepare('DELETE FROM oauth_pending WHERE state_hash = ? RETURNING user_id, source, data, expires').bind(await sha256(state)).first<{ user_id: string; source: string; data: string; expires: string }>();
	if (!row || row.user_id !== user || row.source !== source || Date.parse(row.expires) < Date.now()) return null;
	return JSON.parse(row.data) as T;
}

async function readJson(response: Response): Promise<Record<string, unknown>> {
	try { return (await response.json()) as Record<string, unknown>; } catch { return {}; }
}
const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');

/* Are.na and Raindrop: plain OAuth 2 with a client secret */

const ARENA = { authorize: 'https://www.are.na/oauth/authorize', token: 'https://api.are.na/v3/oauth/token', me: 'https://api.are.na/v3/me' };
/**
 * Reading, and adding blocks when the person sends something from a table (`send.ts`). Are.na gives
 * `read` alone when nothing is asked; a token from before is refused when it writes, and the person
 * connects again.
 */
const ARENA_SCOPE = 'read write';
// The token address Raindrop's docs give (raindrop.io/oauth/access_token) answers a POST with a redirect, and a request with a
// secret in its body is never sent on across a redirect (`public-fetch.ts`): so the API host, as in the docs' own example, and
// `raindropToken` follows one more redirect only to another raindrop.io address.
const RAINDROP = { authorize: 'https://raindrop.io/oauth/authorize', token: 'https://api.raindrop.io/v1/oauth/access_token', me: 'https://api.raindrop.io/rest/v1/user' };

/** Asks Raindrop for tokens. A redirect is followed once, and only to another https address of raindrop.io: the secret goes nowhere else. */
async function raindropToken(body: Record<string, unknown>, fetcher: Fetcher): Promise<Response> {
	const ask = (url: string) => fetcher(url, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify(body) });
	const response = await ask(RAINDROP.token);
	const to = response.status >= 300 && response.status < 400 ? response.headers.get('location') : null;
	if (!to) return response;
	const next = new URL(to, RAINDROP.token);
	return next.protocol === 'https:' && (next.hostname === 'raindrop.io' || next.hostname.endsWith('.raindrop.io')) ? ask(next.href) : response;
}

/** New Raindrop tokens from a refresh token; Raindrop's last two weeks. */
export async function refreshRaindrop(env: ConnectEnv, auth: SourceAuth, fetcher: Fetcher = fetch): Promise<SourceAuth> {
	if (!auth.refresh) throw new ConnectError('Raindrop needs connecting again.');
	const broker = ownApp(env, 'raindrop') ? null : brokerOf(env);
	if (broker) {
		// Tokens from the broker's app are renewed with its secret, which never leaves it.
		const response = await fetcher(`${broker}/api/sources/broker/refresh`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify({ source: 'raindrop', refresh: auth.refresh }) });
		const json = await readJson(response);
		if (!response.ok || !text(json.token)) throw new ConnectError('Raindrop needs connecting again.');
		return { ...auth, token: text(json.token), refresh: text(json.refresh) || auth.refresh, expires: Number(json.expires) || Date.now() + 1_209_599_000 };
	}
	if (!env.RAINDROP_CLIENT_ID || !env.RAINDROP_CLIENT_SECRET) throw new ConnectError('Raindrop needs connecting again.');
	const response = await raindropToken({ client_id: env.RAINDROP_CLIENT_ID, client_secret: env.RAINDROP_CLIENT_SECRET, grant_type: 'refresh_token', refresh_token: auth.refresh }, fetcher);
	const json = await readJson(response);
	if (!response.ok || !text(json.access_token)) throw new ConnectError('Raindrop needs connecting again.');
	return { ...auth, token: text(json.access_token), refresh: text(json.refresh_token) || auth.refresh, expires: Date.now() + (Number(json.expires_in) || 1_209_599) * 1000 };
}

/* Mastodon: an app registered with each server, on first use */

const MASTODON_SCOPES = 'read:accounts read:statuses';

/** A server as typed: `mastodon.social`, `https://mastodon.social`, or a whole `@you@server` address. */
export function mastodonServer(value: string): string | null {
	let typed = value.trim().toLowerCase();
	const address = typed.match(/^@?[a-z0-9_.]+@([a-z0-9.-]+\.[a-z]{2,})$/);
	if (address) typed = address[1];
	try {
		const url = publicUrl(/^https?:\/\//.test(typed) ? typed.replace(/^http:/, 'https:') : `https://${typed}`);
		return url.hostname;
	} catch {
		return null;
	}
}

interface MastodonApp { clientId: string; clientSecret: string; redirectUri: string }

async function mastodonApp(env: ConnectEnv, server: string, redirect: string, fetcher: Fetcher): Promise<MastodonApp> {
	const key = `oauth/mastodon/apps/${server}.json`;
	const kept = await env.STATE?.get(key).then((object) => object?.json<MastodonApp>()).catch(() => null);
	if (kept?.clientId && kept.redirectUri === redirect) return kept;
	const response = await fetcher(`https://${server}/api/v1/apps`, {
		method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json', 'user-agent': USER_AGENT },
		body: JSON.stringify({ client_name: 'Sandtable', redirect_uris: redirect, scopes: MASTODON_SCOPES, website: new URL(redirect).origin })
	});
	const json = await readJson(response);
	if (!response.ok || !text(json.client_id) || !text(json.client_secret)) throw new ConnectError('That server didn’t answer like a Mastodon server.');
	const app = { clientId: text(json.client_id), clientSecret: text(json.client_secret), redirectUri: redirect };
	await env.STATE?.put(key, JSON.stringify(app), { httpMetadata: { contentType: 'application/json' } });
	return app;
}

/* Bluesky: atproto OAuth, only to prove who someone is */

const BLUESKY_SCOPE = 'atproto';
const ASSERTION_TYPE = 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer';
const DID = /^did:(plc:[a-z2-7]{24}|web:[a-z0-9.-]+)$/;
const HANDLE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;
const CLIENT_KEY = 'oauth/bluesky/client-key.json';

interface ServerMetadata { issuer: string; authorization_endpoint: string; token_endpoint: string; pushed_authorization_request_endpoint: string; revocation_endpoint?: string }

/** The site's signing key for Bluesky, made once; its public half is in the client metadata. */
export async function blueskyClientKey(bucket: R2Bucket): Promise<SigningKey> {
	const kept = await bucket.get(CLIENT_KEY).then((object) => object?.json<{ key: SigningKey }>()).catch(() => null);
	if (kept?.key?.privateJwk) return kept.key;
	const key = await generateSigningKey();
	const made = await bucket.put(CLIENT_KEY, JSON.stringify({ key, created: Date.now() }), { onlyIf: { etagDoesNotMatch: '*' } });
	if (made) return key;
	const winner = await bucket.get(CLIENT_KEY).then((object) => object?.json<{ key: SigningKey }>());
	if (!winner?.key) throw new ConnectError('Bluesky sign-in isn’t ready. Try again in a moment.');
	return winner.key;
}

/** The client metadata document atproto reads at the client id. */
export async function blueskyClientMetadata(origin: string, bucket: R2Bucket): Promise<Record<string, unknown>> {
	const key = await blueskyClientKey(bucket);
	return {
		client_id: blueskyClientId(origin), client_name: 'Sandtable', client_uri: origin, policy_uri: `${origin}/about/data/`,
		application_type: 'web', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'],
		redirect_uris: [redirectUri(origin, 'bluesky')], scope: BLUESKY_SCOPE,
		token_endpoint_auth_method: 'private_key_jwt', token_endpoint_auth_signing_alg: 'ES256', dpop_bound_access_tokens: true,
		jwks: { keys: [{ ...publicJwk(key.publicJwk), kid: key.kid, alg: 'ES256', use: 'sig' }] }
	};
}

async function getIdentity(fetcher: Fetcher, url: string, accept = 'application/json'): Promise<Record<string, unknown>> {
	const response = await fetcher(url, { headers: { accept } });
	if (!response.ok) throw new ConnectError('That Bluesky account couldn’t be found.');
	return readJson(response);
}

const httpsOrigin = (value: unknown): string => {
	const url = publicUrl(String(value ?? ''));
	if ((url.pathname !== '/' && url.pathname !== '') || url.search || url.hash) throw new ConnectError('That Bluesky account’s server isn’t usable.');
	return url.origin;
};

async function resolveHandle(handle: string, fetcher: Fetcher): Promise<string> {
	if (!HANDLE.test(handle)) throw new ConnectError('That doesn’t look like a Bluesky handle.');
	try {
		const dns = await getIdentity(fetcher, `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(`_atproto.${handle}`)}&type=TXT`, 'application/dns-json');
		const found = ((dns.Answer as { type: number; data: string }[] | undefined) ?? [])
			.filter((answer) => answer.type === 16).map((answer) => answer.data.replace(/^"|"$/g, '').replace(/"\s*"/g, ''))
			.filter((value) => value.startsWith('did=')).map((value) => value.slice(4));
		if (found.length === 1 && DID.test(found[0])) return found[0];
	} catch { /* try the well-known file */ }
	const response = await fetcher(`https://${handle}/.well-known/atproto-did`, { headers: { accept: 'text/plain' } }).catch(() => null);
	const did = response?.ok ? (await response.text()).trim() : '';
	if (!DID.test(did)) throw new ConnectError('That Bluesky handle couldn’t be found.');
	return did;
}

async function resolveDid(did: string, fetcher: Fetcher): Promise<{ pds: string; handle?: string }> {
	const doc = await getIdentity(fetcher, did.startsWith('did:plc:') ? `https://plc.directory/${did}` : `https://${did.slice('did:web:'.length)}/.well-known/did.json`);
	if (doc.id !== did) throw new ConnectError('That Bluesky account couldn’t be checked.');
	const services = Array.isArray(doc.service) ? (doc.service as { id?: string; type?: string; serviceEndpoint?: unknown }[]) : [];
	const pds = services.find((service) => (service.id === '#atproto_pds' || service.id === `${did}#atproto_pds`) && service.type === 'AtprotoPersonalDataServer');
	const aka = Array.isArray(doc.alsoKnownAs) ? (doc.alsoKnownAs as string[]) : [];
	const handle = aka.find((value) => typeof value === 'string' && value.startsWith('at://'))?.slice(5).toLowerCase();
	return { pds: httpsOrigin(pds?.serviceEndpoint), ...(handle ? { handle } : {}) };
}

async function authorizationServer(pds: string, fetcher: Fetcher): Promise<ServerMetadata> {
	const resource = await getIdentity(fetcher, `${pds}/.well-known/oauth-protected-resource`);
	const servers = resource.authorization_servers;
	if (!Array.isArray(servers) || servers.length !== 1) throw new ConnectError('That Bluesky account’s server doesn’t offer sign-in.');
	const issuer = httpsOrigin(servers[0]);
	const meta = await getIdentity(fetcher, `${issuer}/.well-known/oauth-authorization-server`);
	if (meta.issuer !== issuer) throw new ConnectError('That Bluesky account’s server doesn’t offer sign-in.');
	const endpoint = (name: string) => publicUrl(text(meta[name])).href;
	return {
		issuer, authorization_endpoint: endpoint('authorization_endpoint'), token_endpoint: endpoint('token_endpoint'), pushed_authorization_request_endpoint: endpoint('pushed_authorization_request_endpoint'),
		...(typeof meta.revocation_endpoint === 'string' ? { revocation_endpoint: publicUrl(meta.revocation_endpoint).href } : {})
	};
}

/** A POST to the authorization server, signed as the site and bound to the sign-in's key, retried once for a fresh nonce. */
async function serverPost(bucket: R2Bucket, clientId: string, server: ServerMetadata, url: string, params: Record<string, string>, dpopKey: SigningKey, nonce: string | undefined, fetcher: Fetcher) {
	const key = await blueskyClientKey(bucket);
	for (let attempt = 0; ; attempt++) {
		const body = new URLSearchParams({ ...params, client_id: clientId, client_assertion_type: ASSERTION_TYPE, client_assertion: await clientAssertion(key, clientId, server.issuer) });
		const response = await fetcher(url, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json', dpop: await dpopProof(dpopKey, 'POST', url, { nonce }) }, body });
		nonce = response.headers.get('dpop-nonce') ?? nonce;
		const json = await readJson(response);
		if (response.status === 400 && json.error === 'use_dpop_nonce' && attempt === 0) continue;
		return { status: response.status, json, nonce };
	}
}

/* Starting and finishing */

export const challenge = async (verifier: string) => sha256(verifier);

/** Our own app's sign-in page at Are.na or Raindrop. */
export async function appAuthorizeUrl(env: ConnectEnv, source: 'arena' | 'raindrop', redirect: string, state: string, verifier: string): Promise<string> {
	const app = source === 'arena' ? { url: ARENA.authorize, id: env.ARENA_CLIENT_ID! } : { url: RAINDROP.authorize, id: env.RAINDROP_CLIENT_ID! };
	const target = new URL(app.url);
	target.search = new URLSearchParams({ client_id: app.id, redirect_uri: redirect, response_type: 'code', state, ...(source === 'arena' ? { scope: ARENA_SCOPE, code_challenge: await challenge(verifier), code_challenge_method: 'S256' } : {}) }).toString();
	return target.href;
}

/** Where to send the person to sign in. `input` is a Bluesky handle or a Mastodon server. */
export async function startConnect(env: ConnectEnv, origin: string, user: string, source: ConnectSource, input = '', fetcher: Fetcher = safePublicFetch): Promise<string> {
	if (!env.DB || !connectAvailable(env, source)) throw new ConnectError('Linking this isn’t set up yet.');
	const state = randomToken(), verifier = randomToken(48);
	const redirect = redirectUri(origin, source);
	if ((source === 'arena' || source === 'raindrop') && !ownApp(env, source)) {
		// No app of our own: the broker signs the person in with its app and hands the result back
		// only to whoever holds `verifier`, which never leaves this copy.
		await savePending(env.DB, state, user, source, { verifier, broker: true });
		const target = new URL(`${brokerOf(env)}/api/sources/broker/${source}`);
		target.search = new URLSearchParams({ return: redirect, state, challenge: await challenge(verifier) }).toString();
		return target.href;
	}
	if (source === 'arena' || source === 'raindrop') {
		await savePending(env.DB, state, user, source, { verifier });
		return appAuthorizeUrl(env, source, redirect, state, verifier);
	}
	if (source === 'mastodon') {
		const server = mastodonServer(input);
		if (!server) throw new ConnectError('Type your Mastodon server, like mastodon.social.');
		const app = await mastodonApp(env, server, redirect, fetcher);
		await savePending(env.DB, state, user, source, { verifier, server });
		const target = new URL(`https://${server}/oauth/authorize`);
		target.search = new URLSearchParams({ response_type: 'code', client_id: app.clientId, redirect_uri: redirect, scope: MASTODON_SCOPES, state, code_challenge: await challenge(verifier), code_challenge_method: 'S256' }).toString();
		return target.href;
	}
	// Bluesky
	const handle = input.trim().replace(/^@/, '').replace(/^https?:\/\/bsky\.app\/profile\//i, '').split(/[/?#]/)[0].toLowerCase();
	const did = handle.startsWith('did:') ? handle : await resolveHandle(handle, fetcher);
	const identity = await resolveDid(did, fetcher);
	if (!handle.startsWith('did:') && identity.handle !== handle) throw new ConnectError('That Bluesky handle couldn’t be checked.');
	const server = await authorizationServer(identity.pds, fetcher);
	const dpopKey = await generateSigningKey();
	const clientId = blueskyClientId(origin);
	const pushed = await serverPost(env.STATE!, clientId, server, server.pushed_authorization_request_endpoint, {
		response_type: 'code', redirect_uri: redirect, scope: BLUESKY_SCOPE, state, code_challenge: await challenge(verifier), code_challenge_method: 'S256', login_hint: identity.handle ?? did
	}, dpopKey, undefined, fetcher);
	if ((pushed.status !== 201 && pushed.status !== 200) || typeof pushed.json.request_uri !== 'string') throw new ConnectError('Bluesky didn’t accept the sign-in. Try again in a moment.');
	await savePending(env.DB, state, user, source, { verifier, did, handle: identity.handle ?? did, server, dpopKey, nonce: pushed.nonce });
	const target = new URL(server.authorization_endpoint);
	target.search = new URLSearchParams({ client_id: clientId, request_uri: pushed.json.request_uri }).toString();
	return target.href;
}

/** Trades a code from our own Are.na or Raindrop app for tokens, and asks who they belong to. */
export async function exchangeAppCode(env: ConnectEnv, source: 'arena' | 'raindrop', code: string, redirect: string, verifier: string, fetcher: Fetcher = safePublicFetch): Promise<Connected> {
	const arena = source === 'arena';
	const body = arena
		? { grant_type: 'authorization_code', client_id: env.ARENA_CLIENT_ID, client_secret: env.ARENA_CLIENT_SECRET, code, redirect_uri: redirect, code_verifier: verifier }
		: { grant_type: 'authorization_code', client_id: env.RAINDROP_CLIENT_ID, client_secret: env.RAINDROP_CLIENT_SECRET, code, redirect_uri: redirect };
	const response = arena ? await fetcher(ARENA.token, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify(body) }) : await raindropToken(body, fetcher);
	const tokens = await readJson(response);
	const token = text(tokens.access_token);
	if (!response.ok || !token) throw new ConnectError(`${arena ? 'Are.na' : 'Raindrop'} didn’t finish the sign-in. Try again.`);
	const me = await readJson(await fetcher(arena ? ARENA.me : RAINDROP.me, { headers: { authorization: `Bearer ${token}`, accept: 'application/json', 'user-agent': USER_AGENT } }));
	if (arena) {
		const slug = text(me.slug) || text((me.user as Record<string, unknown> | undefined)?.slug);
		if (!slug) throw new ConnectError('Are.na didn’t say who you are. Try again.');
		return { account: slug.toLowerCase(), auth: { token, id: text(String(me.id ?? '')) || undefined } };
	}
	const person = (me.user ?? {}) as Record<string, unknown>;
	const id = String(person._id ?? '');
	if (!id) throw new ConnectError('Raindrop didn’t say who you are. Try again.');
	return { account: text(person.name) || text(person.fullName) || `Raindrop ${id}`, auth: { token, refresh: text(tokens.refresh_token) || undefined, expires: Date.now() + (Number(tokens.expires_in) || 1_209_599) * 1000, id } };
}

/** Checks what came back from signing in, and says who it proved them to be. */
export async function finishConnect(env: ConnectEnv, origin: string, user: string, source: ConnectSource, query: URLSearchParams, fetcher: Fetcher = safePublicFetch): Promise<Connected> {
	if (!env.DB) throw new ConnectError('Linking this isn’t set up yet.');
	const expired = 'That sign-in expired. Start again from your account page.';
	const denied = query.get('error');
	const redirect = redirectUri(origin, source);
	const code = query.get('code');

	if (source === 'arena' || source === 'raindrop') {
		const pending = await takePending<{ verifier: string; broker?: boolean }>(env.DB, query.get('state'), user, source);
		if (!pending) throw new ConnectError(expired);
		if (denied) throw new ConnectError('Access wasn’t allowed, so nothing was linked.');
		if (pending.broker) {
			const handoff = query.get('broker_code');
			const broker = brokerOf(env);
			if (!handoff || !broker) throw new ConnectError(query.get('connect_error')?.slice(0, 200) || 'Access wasn’t allowed, so nothing was linked.');
			const response = await fetcher(`${broker}/api/sources/broker/redeem`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify({ source, code: handoff, verifier: pending.verifier }) });
			const json = await readJson(response);
			const auth = json.auth as SourceAuth | undefined;
			if (!response.ok || !text(json.account) || !auth?.token) throw new ConnectError(`${source === 'arena' ? 'Are.na' : 'Raindrop'} didn’t finish the sign-in. Try again.`);
			return { account: text(json.account), auth: { token: auth.token, refresh: auth.refresh || undefined, expires: Number(auth.expires) || undefined, id: auth.id || undefined } };
		}
		if (!code) throw new ConnectError('Access wasn’t allowed, so nothing was linked.');
		return exchangeAppCode(env, source, code, redirect, pending.verifier, fetcher);
	}

	if (source === 'mastodon') {
		const pending = await takePending<{ verifier: string; server: string }>(env.DB, query.get('state'), user, source);
		if (!pending) throw new ConnectError(expired);
		if (denied || !code) throw new ConnectError('Access wasn’t allowed, so nothing was linked.');
		const app = await mastodonApp(env, pending.server, redirect, fetcher);
		const response = await fetcher(`https://${pending.server}/oauth/token`, {
			method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
			body: new URLSearchParams({ grant_type: 'authorization_code', code, client_id: app.clientId, client_secret: app.clientSecret, redirect_uri: redirect, code_verifier: pending.verifier, scope: MASTODON_SCOPES })
		});
		const token = text((await readJson(response)).access_token);
		if (!response.ok || !token) throw new ConnectError('Your Mastodon server didn’t finish the sign-in. Try again.');
		const me = await readJson(await fetcher(`https://${pending.server}/api/v1/accounts/verify_credentials`, { headers: { authorization: `Bearer ${token}`, accept: 'application/json' } }));
		const acct = text(me.username) || text(me.acct).split('@')[0];
		if (!acct || !text(String(me.id ?? ''))) throw new ConnectError('Your Mastodon server didn’t say who you are. Try again.');
		return { account: `${acct.toLowerCase()}@${pending.server}`, auth: { token, server: pending.server, id: String(me.id) } };
	}

	// Bluesky
	const pending = await takePending<{ verifier: string; did: string; handle: string; server: ServerMetadata; dpopKey: SigningKey; nonce?: string }>(env.DB, query.get('state'), user, source);
	if (!pending) throw new ConnectError(expired);
	if (query.get('iss') !== pending.server.issuer) throw new ConnectError('The sign-in came back from the wrong server.');
	if (denied || !code) throw new ConnectError('Access wasn’t allowed, so nothing was linked.');
	const clientId = blueskyClientId(origin);
	const result = await serverPost(env.STATE!, clientId, pending.server, pending.server.token_endpoint, { grant_type: 'authorization_code', code, redirect_uri: redirect, code_verifier: pending.verifier }, pending.dpopKey, pending.nonce, fetcher);
	if (result.status !== 200 || result.json.sub !== pending.did) throw new ConnectError('Bluesky signed in a different account, so nothing was linked.');
	// Only who they are was needed: the tokens are given back now.
	const refresh = text(result.json.refresh_token);
	if (refresh && pending.server.revocation_endpoint) await serverPost(env.STATE!, clientId, pending.server, pending.server.revocation_endpoint, { token: refresh, token_type_hint: 'refresh_token' }, pending.dpopKey, result.nonce, fetcher).catch(() => undefined);
	return { account: pending.handle, auth: { id: pending.did } };
}
