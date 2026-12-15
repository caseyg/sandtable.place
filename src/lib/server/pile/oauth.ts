/**
 * "Sign in with Sandpile": an OAuth 2.1 authorization server, so apps and MCP clients (Claude and
 * others) get read access to someone's saves with that person's yes, instead of a pasted token.
 *
 * - Public clients only, PKCE (S256) always, no client secrets.
 * - An app names itself either by registering (RFC 7591, `POST /oauth/register`, kept in
 *   `oauth_clients`) or by a URL that serves its metadata (a client ID metadata document, read
 *   when it asks).
 * - What an app gets is a row in `api_tokens` like a personal token, with the app's `client_id`,
 *   an hour's life and a refresh token that is replaced each time it is used. So `/v1` and `/mcp`
 *   check app tokens and personal tokens the same way (`tokenGrant`).
 * - Privacy is the same as for personal tokens: public saves only, unless the person ticked the
 *   named private sources on the consent screen.
 */
import { randomToken, sha256 } from '../social/dpop';
import { safePublicFetch, type PublicFetcher } from '../net/public-fetch';
import { TOKEN_PREFIX, decodeSources, encodeSources, type GrantSources } from './tokens';

/** An access token's life. Apps renew it with their refresh token. */
export const ACCESS_SECONDS = 3600;
/** How long an app that stays away can still renew without asking the person again. */
export const REFRESH_DAYS = 90;
const CODE_MINUTES = 10;
const REFRESH_PREFIX = 'pilr_';
const CODE_PREFIX = 'pilc_';
/** Path of the docs playground's own client metadata: the docs sign in like any other app. */
export const DOCS_CLIENT_PATH = '/docs/client.json';
export const OAUTH_SCOPES = ['read', 'save'] as const;

export class OAuthError extends Error {
	constructor(public code: string, message: string, public status = 400) { super(message); }
	body() { return { error: this.code, error_description: this.message }; }
}

export interface Client {
	id: string;
	name: string;
	redirectUris: string[];
	/** The app's own home page, when it said; shown on the consent screen. */
	clientUri?: string;
	/** Sandpile's own docs page. */
	firstParty?: boolean;
}

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

/** Whether an app may be sent back to this address: https, a loopback http address, or an app's own scheme. */
export function validRedirect(value: unknown): value is string {
	if (typeof value !== 'string' || value.length > 2000 || /[\s\u0000-\u001f\u007f]/.test(value)) return false;
	try {
		const url = new URL(value);
		if (url.username || url.password || url.hash) return false;
		if (url.protocol === 'https:') return true;
		if (url.protocol === 'http:') return LOOPBACK.has(url.hostname);
		if (['javascript:', 'data:', 'vbscript:', 'file:', 'blob:', 'about:', 'ftp:', 'ws:', 'wss:'].includes(url.protocol)) return false;
		// A native app's own scheme, as `com.example.app:/callback`.
		return value.slice(value.indexOf(':') + 1).startsWith('/');
	} catch {
		return false;
	}
}

/** Whether a redirect the app sends now matches one it registered. Loopback ports may differ (RFC 8252). */
export function redirectMatches(registered: string[], given: string): boolean {
	if (registered.includes(given)) return true;
	try {
		const url = new URL(given);
		if (url.protocol !== 'http:' || !LOOPBACK.has(url.hostname)) return false;
		return registered.some((one) => {
			try {
				const known = new URL(one);
				return known.protocol === 'http:' && known.hostname === url.hostname && known.pathname === url.pathname && known.search === url.search;
			} catch { return false; }
		});
	} catch {
		return false;
	}
}

const cleanName = (value: unknown, fallback: string) => {
	const name = typeof value === 'string' ? value.replace(/[\s\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 80) : '';
	return name || fallback;
};

const httpsUrl = (value: unknown): string | undefined => {
	if (typeof value !== 'string') return undefined;
	try { const url = new URL(value); return url.protocol === 'https:' ? url.href : undefined; } catch { return undefined; }
};

/** Registers an app (RFC 7591). Answers its metadata as the spec says, with the new `client_id`. */
export async function registerClient(db: D1Database, metadata: Record<string, unknown>) {
	const uris = metadata.redirect_uris;
	if (!Array.isArray(uris) || !uris.length || uris.length > 10 || !uris.every(validRedirect)) {
		throw new OAuthError('invalid_redirect_uri', 'Give one to ten redirect_uris: https, a loopback http address, or your app’s own scheme.');
	}
	const method = metadata.token_endpoint_auth_method;
	if (method !== undefined && method !== 'none') throw new OAuthError('invalid_client_metadata', 'Sandpile only takes public clients: token_endpoint_auth_method "none", with PKCE.');
	const id = `cli_${randomToken(12)}`;
	const redirectUris = [...new Set(uris as string[])];
	const host = (() => { try { return new URL(redirectUris[0]).host || 'an app'; } catch { return 'an app'; } })();
	const name = cleanName(metadata.client_name, host);
	const clientUri = httpsUrl(metadata.client_uri);
	const created = new Date().toISOString();
	await db.prepare('INSERT INTO oauth_clients (id, name, redirect_uris, client_uri, created) VALUES (?, ?, ?, ?, ?)')
		.bind(id, name, JSON.stringify(redirectUris), clientUri ?? null, created).run();
	return {
		client_id: id,
		client_id_issued_at: Math.floor(Date.parse(created) / 1000),
		client_name: name,
		redirect_uris: redirectUris,
		...(clientUri ? { client_uri: clientUri } : {}),
		token_endpoint_auth_method: 'none',
		grant_types: ['authorization_code', 'refresh_token'],
		response_types: ['code'],
		scope: OAUTH_SCOPES.join(' ')
	};
}

/** The docs page as an app: it signs in to its own site's API. */
export function docsClient(origin: string): Client {
	return { id: `${origin}${DOCS_CLIENT_PATH}`, name: 'Sandpile docs', redirectUris: [`${origin}/docs`], firstParty: true };
}

/**
 * The app a `client_id` names, or null for one Sandpile can't vouch for. A registered one comes
 * from D1; a URL is read for its client metadata, which must name itself and its redirects.
 */
export async function resolveClient(db: D1Database, clientId: unknown, origin: string, fetcher: PublicFetcher = safePublicFetch): Promise<Client | null> {
	if (typeof clientId !== 'string' || !clientId || clientId.length > 2000) return null;
	if (clientId.startsWith('cli_')) {
		const row = await db.prepare('SELECT id, name, redirect_uris, client_uri FROM oauth_clients WHERE id = ?').bind(clientId).first<{ id: string; name: string; redirect_uris: string; client_uri: string | null }>();
		if (!row) return null;
		let redirectUris: string[] = [];
		try { redirectUris = JSON.parse(row.redirect_uris); } catch { /* none */ }
		return { id: row.id, name: row.name, redirectUris, clientUri: row.client_uri ?? undefined };
	}
	let url: URL;
	try { url = new URL(clientId); } catch { return null; }
	if (url.protocol !== 'https:' && !(url.protocol === 'http:' && url.origin === origin)) return null;
	if (url.username || url.password || url.hash || url.pathname === '/') return null;
	if (url.origin === origin) return url.pathname === DOCS_CLIENT_PATH && !url.search ? docsClient(origin) : null;
	try {
		const response = await fetcher(url.href, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(5000) });
		if (!response.ok) return null;
		const text = await response.text();
		if (text.length > 64 * 1024) return null;
		const data = JSON.parse(text) as Record<string, unknown>;
		if (data.client_id !== clientId || !Array.isArray(data.redirect_uris) || !data.redirect_uris.every(validRedirect)) return null;
		return { id: clientId, name: cleanName(data.client_name, url.host), redirectUris: data.redirect_uris as string[], clientUri: httpsUrl(data.client_uri) };
	} catch {
		return null;
	}
}

/** What an app asked for at `/oauth/authorize`, checked. */
export interface AuthorizeRequest {
	client: Client;
	redirectUri: string;
	state: string | null;
	codeChallenge: string;
	scope: string;
}

/**
 * Checks an authorization request. A bad client or redirect is shown to the person (`OAuthError`
 * with `redirect: false`), never sent on, so Sandpile can't be used to bounce people to a stranger.
 * Anything else wrong is sent back to the app as an error on its redirect.
 */
export async function checkAuthorize(db: D1Database, params: URLSearchParams, origin: string, fetcher?: PublicFetcher):
	Promise<{ ok: AuthorizeRequest } | { show: string } | { back: string }> {
	const client = await resolveClient(db, params.get('client_id'), origin, fetcher);
	if (!client) return { show: 'Sandpile doesn’t know this app. Ask it to register, or to name itself with a client metadata URL.' };
	const redirectUri = params.get('redirect_uri') ?? (client.redirectUris.length === 1 ? client.redirectUris[0] : '');
	if (!validRedirect(redirectUri) || !redirectMatches(client.redirectUris, redirectUri)) return { show: 'This app asked to send you somewhere it didn’t register, so Sandpile stopped here.' };
	const state = params.get('state');
	const back = (error: string, description: string) => {
		const target = new URL(redirectUri);
		target.searchParams.set('error', error);
		target.searchParams.set('error_description', description);
		if (state !== null) target.searchParams.set('state', state);
		target.searchParams.set('iss', origin);
		return { back: target.href };
	};
	if (params.get('response_type') !== 'code') return back('unsupported_response_type', 'Only response_type=code.');
	const challenge = params.get('code_challenge') ?? '';
	if (params.get('code_challenge_method') !== 'S256' || !/^[A-Za-z0-9_-]{43}$/.test(challenge)) return back('invalid_request', 'PKCE is required: code_challenge with code_challenge_method=S256.');
	const asked = (params.get('scope') ?? '').split(/\s+/).filter(Boolean);
	if (asked.some((scope) => !(OAUTH_SCOPES as readonly string[]).includes(scope))) return back('invalid_scope', 'Sandpile’s scopes are read and save.');
	if (state !== null && state.length > 1000) return back('invalid_request', 'state is too long.');
	const resource = params.get('resource');
	if (resource && ![origin, `${origin}/`, `${origin}/mcp`, `${origin}/v1`].includes(resource)) return back('invalid_target', 'resource must be this Sandpile’s /mcp or /v1.');
	return { ok: { client, redirectUri, state, codeChallenge: challenge, scope: asked.includes('save') ? 'read save' : 'read' } };
}

/** After the person said yes: the address to send them back to, with a one-use code. */
export async function approve(db: D1Database, request: AuthorizeRequest, userId: string, granted: string[] | GrantSources, origin: string): Promise<string> {
	const code = `${CODE_PREFIX}${randomToken(32)}`;
	await db.prepare('INSERT INTO oauth_codes (code_hash, client_id, client_name, user_id, redirect_uri, code_challenge, private_sources, expires) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
		.bind(await sha256(code), request.client.id, request.client.name, userId, request.redirectUri, request.codeChallenge, encodeSources(granted), new Date(Date.now() + CODE_MINUTES * 60_000).toISOString()).run();
	const target = new URL(request.redirectUri);
	target.searchParams.set('code', code);
	if (request.state !== null) target.searchParams.set('state', request.state);
	target.searchParams.set('iss', origin);
	return target.href;
}

/** After the person said no. */
export function deny(request: AuthorizeRequest, origin: string): string {
	const target = new URL(request.redirectUri);
	target.searchParams.set('error', 'access_denied');
	target.searchParams.set('error_description', 'The person said no.');
	if (request.state !== null) target.searchParams.set('state', request.state);
	target.searchParams.set('iss', origin);
	return target.href;
}

export interface TokenResponse {
	access_token: string;
	token_type: 'Bearer';
	expires_in: number;
	refresh_token: string;
	scope: string;
}

async function issue(db: D1Database, given: { userId: string; clientId: string; name: string; privateSources: string | null }): Promise<TokenResponse> {
	const access = `${TOKEN_PREFIX}${randomToken(32)}`;
	const refresh = `${REFRESH_PREFIX}${randomToken(32)}`;
	const now = Date.now();
	const scopes = decodeSources(given.privateSources).save ? ['read', 'save'] : ['read'];
	await db.prepare('INSERT INTO api_tokens (id, user_id, token_hash, name, hint, scopes, private_sources, created, client_id, expires, refresh_hash, refresh_expires) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
		.bind(`tok_${randomToken(9)}`, given.userId, await sha256(access), given.name, access.slice(-4), JSON.stringify(scopes), given.privateSources,
			new Date(now).toISOString(), given.clientId, new Date(now + ACCESS_SECONDS * 1000).toISOString(), await sha256(refresh), new Date(now + REFRESH_DAYS * 86_400_000).toISOString()).run();
	return { access_token: access, token_type: 'Bearer', expires_in: ACCESS_SECONDS, refresh_token: refresh, scope: scopes.join(' ') };
}

async function verifierMatches(verifier: string, challenge: string): Promise<boolean> {
	if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) return false;
	return (await sha256(verifier)) === challenge;
}

/** `grant_type=authorization_code`: a code and its PKCE verifier for tokens. Each code works once. */
export async function exchangeCode(db: D1Database, form: { code?: string | null; code_verifier?: string | null; client_id?: string | null; redirect_uri?: string | null }): Promise<TokenResponse> {
	if (!form.code?.startsWith(CODE_PREFIX) || !form.code_verifier || !form.client_id) throw new OAuthError('invalid_request', 'Send code, code_verifier and client_id.');
	const hash = await sha256(form.code);
	const row = await db.prepare('DELETE FROM oauth_codes WHERE code_hash = ? RETURNING *').bind(hash).first<{ client_id: string; client_name: string; user_id: string; redirect_uri: string; code_challenge: string; private_sources: string | null; expires: string }>();
	if (!row || row.expires < new Date().toISOString() || row.client_id !== form.client_id || (form.redirect_uri ?? row.redirect_uri) !== row.redirect_uri || !(await verifierMatches(form.code_verifier, row.code_challenge))) {
		throw new OAuthError('invalid_grant', 'That code is unknown, used, expired, or not this app’s.');
	}
	return issue(db, { userId: row.user_id, clientId: row.client_id, name: row.client_name, privateSources: row.private_sources });
}

/** `grant_type=refresh_token`: a fresh pair. The old pair stops working, so a copied refresh token dies on next use. */
export async function refresh(db: D1Database, form: { refresh_token?: string | null; client_id?: string | null }): Promise<TokenResponse> {
	const token = form.refresh_token;
	if (!token?.startsWith(REFRESH_PREFIX)) throw new OAuthError('invalid_request', 'Send refresh_token.');
	const row = await db.prepare('DELETE FROM api_tokens WHERE refresh_hash = ? AND revoked IS NULL RETURNING user_id, client_id, name, private_sources, refresh_expires').bind(await sha256(token))
		.first<{ user_id: string; client_id: string; name: string; private_sources: string | null; refresh_expires: string }>();
	if (!row || row.refresh_expires < new Date().toISOString() || (form.client_id && form.client_id !== row.client_id)) throw new OAuthError('invalid_grant', 'That refresh token is unknown, used or expired. Sign in again.');
	return issue(db, { userId: row.user_id, clientId: row.client_id, name: row.name, privateSources: row.private_sources });
}

/** RFC 7009: forgets an access or refresh token. Always answers as if it worked. */
export async function revokeByToken(db: D1Database, token: string | null | undefined): Promise<void> {
	if (!token || token.length > 200) return;
	const hash = await sha256(token);
	await db.prepare('DELETE FROM api_tokens WHERE client_id IS NOT NULL AND (token_hash = ? OR refresh_hash = ?)').bind(hash, hash).run();
}

/** An app someone allowed, as they see it on the developers page. */
export interface AppView {
	clientId: string;
	name: string;
	privateSources: string[];
	/** Null when every source's public saves are open. */
	publicSources: string[] | null;
	/** It may save into its own collection. */
	canSave: boolean;
	allowed: string;
	lastUsed: string | null;
}

/** The apps a person has let in and that can still renew. */
export async function listApps(db: D1Database, userId: string): Promise<AppView[]> {
	const { results } = await db.prepare(`SELECT client_id, name, private_sources, min(created) AS allowed, max(last_used) AS last_used FROM api_tokens
		WHERE user_id = ? AND client_id IS NOT NULL AND revoked IS NULL AND refresh_expires > ? GROUP BY client_id ORDER BY allowed DESC`)
		.bind(userId, new Date().toISOString()).all<{ client_id: string; name: string; private_sources: string | null; allowed: string; last_used: string | null }>();
	return results.map((row) => {
		const sources = decodeSources(row.private_sources);
		return { clientId: row.client_id, name: row.name, privateSources: sources.private, publicSources: sources.public, canSave: !!sources.save, allowed: row.allowed, lastUsed: row.last_used };
	});
}

/** Takes an app's access away: every token it holds for this person. */
export async function revokeApp(db: D1Database, userId: string, clientId: string): Promise<boolean> {
	const result = await db.prepare('DELETE FROM api_tokens WHERE user_id = ? AND client_id = ?').bind(userId, clientId).run();
	return (result.meta?.changes ?? 0) > 0;
}

/** RFC 8414 metadata for this Sandpile's authorization server. */
export function serverMetadata(origin: string) {
	return {
		issuer: origin,
		authorization_endpoint: `${origin}/oauth/authorize`,
		token_endpoint: `${origin}/oauth/token`,
		registration_endpoint: `${origin}/oauth/register`,
		revocation_endpoint: `${origin}/oauth/revoke`,
		response_types_supported: ['code'],
		grant_types_supported: ['authorization_code', 'refresh_token'],
		code_challenge_methods_supported: ['S256'],
		token_endpoint_auth_methods_supported: ['none'],
		revocation_endpoint_auth_methods_supported: ['none'],
		scopes_supported: [...OAUTH_SCOPES],
		client_id_metadata_document_supported: true,
		authorization_response_iss_parameter_supported: true,
		service_documentation: `${origin}/docs/`
	};
}

/** RFC 9728 metadata for a protected resource: `/mcp` or `/v1`. */
export function resourceMetadata(origin: string, path: '/mcp' | '/v1') {
	return {
		resource: `${origin}${path}`,
		authorization_servers: [origin],
		scopes_supported: [...OAUTH_SCOPES],
		bearer_methods_supported: ['header'],
		resource_name: 'Sandpile',
		resource_documentation: `${origin}/docs/`
	};
}
