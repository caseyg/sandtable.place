import { describe, expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { memoryD1, person } from './helpers/d1';
import {
	OAuthError, approve, checkAuthorize, deny, docsClient, exchangeCode, listApps, redirectMatches, refresh, registerClient, resolveClient,
	resourceMetadata, revokeApp, revokeByToken, serverMetadata, validRedirect, type AuthorizeRequest
} from '../src/lib/server/pile/oauth';
import { createToken, listTokens, tokenGrant } from '../src/lib/server/pile/tokens';
import { sha256 } from '../src/lib/server/social/dpop';
import { forbiddenForm } from '../src/lib/server/form-origin';

const ORIGIN = 'https://pile.sandtable.place';
const verifier = 'v'.repeat(43);

async function pkce() {
	return { verifier, challenge: await sha256(verifier) };
}

async function registered(db: D1Database) {
	return registerClient(db, { client_name: 'Claude', redirect_uris: ['https://claude.ai/api/mcp/auth_callback'] });
}

async function asked(db: D1Database, extra: Record<string, string> = {}) {
	const client = await registered(db);
	const { challenge } = await pkce();
	const params = new URLSearchParams({ response_type: 'code', client_id: client.client_id, redirect_uri: 'https://claude.ai/api/mcp/auth_callback', code_challenge: challenge, code_challenge_method: 'S256', state: 'xyz', ...extra });
	return { client, params, checked: await checkAuthorize(db, params, ORIGIN) };
}

const okOf = (checked: Awaited<ReturnType<typeof checkAuthorize>>): AuthorizeRequest => {
	if (!('ok' in checked)) throw new Error(JSON.stringify(checked));
	return checked.ok;
};

const codeOf = (href: string) => new URL(href).searchParams.get('code')!;

describe('redirects', () => {
	test('https, loopback http and app schemes only', () => {
		expect(validRedirect('https://app.example/cb')).toBe(true);
		expect(validRedirect('http://127.0.0.1:3000/cb')).toBe(true);
		expect(validRedirect('com.example.app:/oauth')).toBe(true);
		expect(validRedirect('http://app.example/cb')).toBe(false);
		expect(validRedirect('javascript:alert(1)')).toBe(false);
		expect(validRedirect('https://app.example/cb#frag')).toBe(false);
		expect(validRedirect('https://user:pw@app.example/cb')).toBe(false);
	});

	test('loopback ports may change, nothing else may', () => {
		expect(redirectMatches(['http://127.0.0.1/cb'], 'http://127.0.0.1:51234/cb')).toBe(true);
		expect(redirectMatches(['http://127.0.0.1/cb'], 'http://127.0.0.1:51234/other')).toBe(false);
		expect(redirectMatches(['https://app.example/cb'], 'https://app.example/cb2')).toBe(false);
	});
});

describe('clients', () => {
	test('registration keeps a public client and refuses bad metadata', async () => {
		const db = memoryD1();
		const client = await registered(db);
		expect(client.client_id).toMatch(/^cli_/);
		expect(client.token_endpoint_auth_method).toBe('none');
		expect((await resolveClient(db, client.client_id, ORIGIN))?.name).toBe('Claude');
		await expect(registerClient(db, { redirect_uris: ['http://evil.example/cb'] })).rejects.toBeInstanceOf(OAuthError);
		await expect(registerClient(db, { redirect_uris: ['https://a.example/cb'], token_endpoint_auth_method: 'client_secret_basic' })).rejects.toBeInstanceOf(OAuthError);
		expect((await registerClient(db, { redirect_uris: ['https://a.example/cb'] })).client_name).toBe('a.example');
	});

	test('a client metadata URL is read, and must name itself', async () => {
		const db = memoryD1();
		const id = 'https://app.example/client.json';
		const good = async () => Response.json({ client_id: id, client_name: 'Reader app', redirect_uris: ['https://app.example/cb'] });
		expect(await resolveClient(db, id, ORIGIN, good)).toMatchObject({ id, name: 'Reader app', redirectUris: ['https://app.example/cb'] });
		const liar = async () => Response.json({ client_id: 'https://other.example/x', redirect_uris: ['https://app.example/cb'] });
		expect(await resolveClient(db, id, ORIGIN, liar)).toBeNull();
		expect(await resolveClient(db, 'http://app.example/client.json', ORIGIN, good)).toBeNull();
		expect(await resolveClient(db, 'cli_nobody', ORIGIN)).toBeNull();
	});

	test('the docs page is its own first-party client, and nothing else on this origin is', async () => {
		const db = memoryD1();
		expect(await resolveClient(db, `${ORIGIN}/docs/client.json`, ORIGIN)).toEqual(docsClient(ORIGIN));
		expect(await resolveClient(db, `${ORIGIN}/account/`, ORIGIN)).toBeNull();
	});
});

describe('authorize', () => {
	test('an unknown app or a strange redirect is shown, never followed', async () => {
		const db = memoryD1();
		expect('show' in await checkAuthorize(db, new URLSearchParams({ client_id: 'cli_nobody' }), ORIGIN)).toBe(true);
		const { params } = await asked(db);
		params.set('redirect_uri', 'https://evil.example/cb');
		expect('show' in await checkAuthorize(db, params, ORIGIN)).toBe(true);
	});

	test('other mistakes go back to the app as OAuth errors, with state and iss', async () => {
		const db = memoryD1();
		const { checked } = await asked(db, { code_challenge_method: 'plain' });
		if (!('back' in checked)) throw new Error('expected back');
		const back = new URL(checked.back);
		expect(back.searchParams.get('error')).toBe('invalid_request');
		expect(back.searchParams.get('state')).toBe('xyz');
		expect(back.searchParams.get('iss')).toBe(ORIGIN);
		const scoped = (await asked(db, { scope: 'write' })).checked;
		expect('back' in scoped && new URL(scoped.back).searchParams.get('error')).toBe('invalid_scope');
		const resource = (await asked(db, { resource: 'https://elsewhere.example/mcp' })).checked;
		expect('back' in resource && new URL(resource.back).searchParams.get('error')).toBe('invalid_target');
		expect('ok' in (await asked(db, { resource: `${ORIGIN}/mcp`, scope: 'read' })).checked).toBe(true);
	});

	test('saying no goes back with access_denied', async () => {
		const db = memoryD1();
		const request = okOf((await asked(db)).checked);
		expect(new URL(deny(request, ORIGIN)).searchParams.get('error')).toBe('access_denied');
	});
});

describe('tokens for apps', () => {
	test('code for tokens, once, with the right verifier; the token reads as its grant', async () => {
		const db = memoryD1();
		const user = await person(db);
		const { client, checked } = await asked(db);
		const request = okOf(checked);
		const back = await approve(db, request, user, ['readwise'], ORIGIN);
		expect(new URL(back).searchParams.get('state')).toBe('xyz');
		const code = codeOf(back);

		await expect(exchangeCode(db, { code, code_verifier: 'w'.repeat(43), client_id: client.client_id })).rejects.toMatchObject({ code: 'invalid_grant' });
		// A wrong verifier used the code up: an attacker who stole it gets one guess, and so does the app.
		const again = codeOf(await approve(db, request, user, ['readwise'], ORIGIN));
		await expect(exchangeCode(db, { code: again, code_verifier: verifier, client_id: 'cli_other' })).rejects.toMatchObject({ code: 'invalid_grant' });

		const third = codeOf(await approve(db, request, user, ['readwise'], ORIGIN));
		const tokens = await exchangeCode(db, { code: third, code_verifier: verifier, client_id: client.client_id, redirect_uri: request.redirectUri });
		expect(tokens).toMatchObject({ token_type: 'Bearer', expires_in: 3600, scope: 'read' });
		expect(await tokenGrant(db, tokens.access_token)).toMatchObject({ userId: user, privateSources: ['readwise'] });
		await expect(exchangeCode(db, { code: third, code_verifier: verifier, client_id: client.client_id })).rejects.toMatchObject({ code: 'invalid_grant' });
	});

	test('refresh replaces the pair; the old pair stops working', async () => {
		const db = memoryD1();
		const user = await person(db);
		const { client, checked } = await asked(db);
		const first = await exchangeCode(db, { code: codeOf(await approve(db, okOf(checked), user, [], ORIGIN)), code_verifier: verifier, client_id: client.client_id });
		const second = await refresh(db, { refresh_token: first.refresh_token, client_id: client.client_id });
		expect(second.access_token).not.toBe(first.access_token);
		expect(await tokenGrant(db, first.access_token)).toBeNull();
		expect(await tokenGrant(db, second.access_token)).toMatchObject({ userId: user, privateSources: [] });
		await expect(refresh(db, { refresh_token: first.refresh_token })).rejects.toMatchObject({ code: 'invalid_grant' });
		await expect(refresh(db, { refresh_token: second.refresh_token, client_id: 'cli_other' })).rejects.toMatchObject({ code: 'invalid_grant' });
	});

	test('an expired access token finds nobody', async () => {
		const db = memoryD1();
		const user = await person(db);
		const { client, checked } = await asked(db);
		const tokens = await exchangeCode(db, { code: codeOf(await approve(db, okOf(checked), user, [], ORIGIN)), code_verifier: verifier, client_id: client.client_id });
		await db.prepare('UPDATE api_tokens SET expires = ?').bind('2000-01-01T00:00:00.000Z').run();
		expect(await tokenGrant(db, tokens.access_token)).toBeNull();
	});

	test('apps are listed apart from personal tokens, and can be removed or sign out', async () => {
		const db = memoryD1();
		const user = await person(db);
		await createToken(db, user, { name: 'My script' });
		const { client, checked } = await asked(db);
		const tokens = await exchangeCode(db, { code: codeOf(await approve(db, okOf(checked), user, ['uploads'], ORIGIN)), code_verifier: verifier, client_id: client.client_id });
		expect((await listTokens(db, user)).map((token) => token.name)).toEqual(['My script']);
		expect(await listApps(db, user)).toMatchObject([{ clientId: client.client_id, name: 'Claude', privateSources: ['uploads'] }]);
		expect(await revokeApp(db, 'someone-else', client.client_id)).toBe(false);
		expect(await revokeApp(db, user, client.client_id)).toBe(true);
		expect(await tokenGrant(db, tokens.access_token)).toBeNull();
		expect(await listApps(db, user)).toEqual([]);

		const more = await exchangeCode(db, { code: codeOf(await approve(db, okOf(checked), user, [], ORIGIN)), code_verifier: verifier, client_id: client.client_id });
		await revokeByToken(db, more.refresh_token);
		expect(await tokenGrant(db, more.access_token)).toBeNull();
		expect((await listTokens(db, user)).length).toBe(1);
	});
});

describe('discovery and routes', () => {
	test('metadata names every endpoint, and every endpoint has a route', () => {
		const meta = serverMetadata(ORIGIN);
		expect(meta.code_challenge_methods_supported).toEqual(['S256']);
		const routes = join(import.meta.dir, '..', 'src', 'routes');
		for (const endpoint of [meta.authorization_endpoint, meta.token_endpoint, meta.registration_endpoint, meta.revocation_endpoint]) {
			const path = new URL(endpoint).pathname;
			expect(existsSync(join(routes, path, '+server.ts')) || existsSync(join(routes, path, '+page.server.ts'))).toBe(true);
		}
		expect(resourceMetadata(ORIGIN, '/mcp')).toMatchObject({ resource: `${ORIGIN}/mcp`, authorization_servers: [ORIGIN] });
		expect(existsSync(join(routes, '.well-known', 'oauth-authorization-server', '+server.ts'))).toBe(true);
		expect(existsSync(join(routes, '.well-known', 'oauth-protected-resource', '[...path]', '+server.ts'))).toBe(true);
	});

	test('apps may post forms to the token and revocation endpoints from anywhere, and nowhere else', () => {
		const post = new Request(`${ORIGIN}/oauth/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', origin: 'https://claude.ai' } });
		expect(forbiddenForm(post, '/oauth/token')).toBe(false);
		expect(forbiddenForm(post, '/oauth/revoke')).toBe(false);
		expect(forbiddenForm(post, '/oauth/authorize')).toBe(true);
	});
});
