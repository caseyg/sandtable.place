import { describe, expect, test } from 'bun:test';
import { memoryD1, person } from './helpers/d1';
import { cleanAiChoice, sharedAi } from '../src/lib/ai-features';
import { aiAllowed, joinTable, setAi, tableAi } from '../src/lib/server/ai-settings';
import { ConnectError, finishConnect, mastodonServer, startConnect } from '../src/lib/server/sources/connect';
import { linkView } from '../src/lib/source-links';

async function withTable() {
	const db = memoryD1();
	await person(db, 'owner');
	await person(db, 'guest');
	await db.prepare("INSERT INTO tables (id, owner, name, created, updated) VALUES ('t1', 'owner', 'T', '2026-11-30', '2026-11-30')").run();
	return db;
}

describe('AI is opt-in', () => {
	test('a choice keeps only what is turned on', () => {
		expect(cleanAiChoice({ voice: true, naming: 'yes', pictures: false, nonsense: true, cooperative: true })).toEqual({ voice: true, cooperative: true });
		// Cooperative is the default: only choosing corporate turns it off.
		expect(cleanAiChoice('not json')).toEqual({ cooperative: true });
		expect(cleanAiChoice({ naming: true, cooperative: false })).toEqual({ naming: true, cooperative: false });
		expect(sharedAi([{ voice: true, similar: true }, { voice: true }])).toEqual({ voice: true });
		expect(sharedAi([])).toEqual({});
	});

	test('everything is off for someone who never chose', async () => {
		const db = await withTable();
		expect(await tableAi(db, 't1')).toEqual({ cooperative: true });
		expect(await aiAllowed(db, 'owner', 'voice', 't1')).toBe(false);
	});

	test('a table has a feature only while its owner and everyone who joined have it on', async () => {
		const db = await withTable();
		await setAi(db, 'owner', { voice: true, naming: true, cooperative: true });
		expect(await tableAi(db, 't1')).toEqual({ voice: true, naming: true, cooperative: true });
		await joinTable(db, 't1', 'guest');
		expect(await tableAi(db, 't1')).toEqual({ cooperative: true });
		expect(await aiAllowed(db, 'owner', 'voice', 't1')).toBe(false);
		await setAi(db, 'guest', { voice: true });
		expect(await tableAi(db, 't1')).toEqual({ voice: true, cooperative: true });
		// The guest's own choice of provider doesn't decide the table's.
		await setAi(db, 'owner', { voice: true, cooperative: false });
		await setAi(db, 'guest', { voice: true, cooperative: true });
		expect(await tableAi(db, 't1')).toEqual({ voice: true, cooperative: false });
	});

	test('an owner never joins their own table', async () => {
		const db = await withTable();
		await joinTable(db, 't1', 'owner');
		const { results } = await db.prepare('SELECT * FROM table_members').all();
		expect(results).toHaveLength(0);
	});
});

describe('linking a source by signing in', () => {
	const env = (db: D1Database) => ({ DB: db, ARENA_CLIENT_ID: 'client', ARENA_CLIENT_SECRET: 'secret' });
	const origin = 'https://sandtable.place';

	function arena(seen: { url: string; body?: string; auth?: string }[]) {
		return async (url: string, init?: RequestInit) => {
			seen.push({ url, body: typeof init?.body === 'string' ? init.body : undefined, auth: new Headers(init?.headers).get('authorization') ?? undefined });
			if (url.endsWith('/oauth/token')) return Response.json({ access_token: 'token-1', token_type: 'Bearer' });
			if (url.endsWith('/v3/me')) return Response.json({ id: 7, slug: 'Someone' });
			return new Response('no', { status: 404 });
		};
	}

	test('Are.na: the sign-in is checked with PKCE, and proves the account', async () => {
		const db = memoryD1();
		await person(db, 'u1');
		const url = new URL(await startConnect(env(db), origin, 'u1', 'arena'));
		expect(url.origin + url.pathname).toBe('https://www.are.na/oauth/authorize');
		expect(url.searchParams.get('redirect_uri')).toBe(`${origin}/api/sources/connect/arena/callback`);
		expect(url.searchParams.get('code_challenge_method')).toBe('S256');
		// Read, and add blocks when the person sends something from a table.
		expect(url.searchParams.get('scope')).toBe('read write');
		const state = url.searchParams.get('state')!;
		const seen: { url: string; body?: string; auth?: string }[] = [];
		const connected = await finishConnect(env(db), origin, 'u1', 'arena', new URLSearchParams({ code: 'c', state }), arena(seen));
		expect(connected).toEqual({ account: 'someone', auth: { token: 'token-1', id: '7' } });
		expect(JSON.parse(seen[0].body!)).toMatchObject({ grant_type: 'authorization_code', code: 'c', client_id: 'client', code_verifier: expect.any(String) });
		expect(seen[1].auth).toBe('Bearer token-1');
	});

	test('a sign-in is good once, and only for the person who began it', async () => {
		const db = memoryD1();
		await person(db, 'u1');
		await person(db, 'u2');
		const state = new URL(await startConnect(env(db), origin, 'u1', 'arena')).searchParams.get('state')!;
		await expect(finishConnect(env(db), origin, 'u2', 'arena', new URLSearchParams({ code: 'c', state }), arena([]))).rejects.toBeInstanceOf(ConnectError);
		// Taken by the wrong person's try, so it can't be used by anyone after.
		await expect(finishConnect(env(db), origin, 'u1', 'arena', new URLSearchParams({ code: 'c', state }), arena([]))).rejects.toBeInstanceOf(ConnectError);
		await expect(finishConnect(env(db), origin, 'u1', 'arena', new URLSearchParams({ code: 'c', state: 'made-up' }), arena([]))).rejects.toBeInstanceOf(ConnectError);
	});

	test('a refused sign-in links nothing', async () => {
		const db = memoryD1();
		await person(db, 'u1');
		const state = new URL(await startConnect(env(db), origin, 'u1', 'arena')).searchParams.get('state')!;
		await expect(finishConnect(env(db), origin, 'u1', 'arena', new URLSearchParams({ error: 'access_denied', state }), arena([]))).rejects.toThrow('nothing was linked');
	});

	test('Raindrop: a token asked for at the API host, a redirect followed only within raindrop.io', async () => {
		const db = memoryD1();
		await person(db, 'u1');
		const keys = { ...env(db), RAINDROP_CLIENT_ID: 'id', RAINDROP_CLIENT_SECRET: 'secret' };
		const state = new URL(await startConnect(keys, origin, 'u1', 'raindrop')).searchParams.get('state')!;
		const posted: string[] = [];
		const fetcher = async (url: string, init?: RequestInit) => {
			if (init?.method === 'POST') {
				posted.push(url);
				expect(init.redirect).toBe('manual');
				if (url === 'https://api.raindrop.io/v1/oauth/access_token') return new Response(null, { status: 307, headers: { location: 'https://api.raindrop.io/v1/oauth/token-moved' } });
				return Response.json({ access_token: 'a', refresh_token: 'r', expires_in: 1209599 });
			}
			return Response.json({ user: { _id: 7, fullName: 'Someone' } });
		};
		const done = await finishConnect(keys, origin, 'u1', 'raindrop', new URLSearchParams({ code: 'c', state }), fetcher);
		expect(posted).toEqual(['https://api.raindrop.io/v1/oauth/access_token', 'https://api.raindrop.io/v1/oauth/token-moved']);
		expect(done).toMatchObject({ account: 'Someone', auth: { token: 'a', refresh: 'r', id: '7' } });

		// A redirect anywhere else is not followed: the secret stays put, and the sign-in fails.
		posted.length = 0;
		const state2 = new URL(await startConnect(keys, origin, 'u1', 'raindrop')).searchParams.get('state')!;
		const away = async (url: string, init?: RequestInit) => (init?.method === 'POST' ? (posted.push(url), new Response(null, { status: 302, headers: { location: 'https://evil.example/token' } })) : Response.json({}));
		await expect(finishConnect(keys, origin, 'u1', 'raindrop', new URLSearchParams({ code: 'c', state: state2 }), away)).rejects.toBeInstanceOf(ConnectError);
		expect(posted).toEqual(['https://api.raindrop.io/v1/oauth/access_token']);
	});

	test('Are.na and Raindrop need their apps set up', async () => {
		const db = memoryD1();
		await person(db, 'u1');
		await expect(startConnect({ DB: db }, origin, 'u1', 'raindrop')).rejects.toBeInstanceOf(ConnectError);
	});

	test('a Mastodon server can be typed several ways, and only public hosts are taken', () => {
		expect(mastodonServer('mastodon.social')).toBe('mastodon.social');
		expect(mastodonServer('https://Social.Coop/')).toBe('social.coop');
		expect(mastodonServer('@someone@hachyderm.io')).toBe('hachyderm.io');
		expect(mastodonServer('localhost')).toBeNull();
		expect(mastodonServer('10.0.0.1')).toBeNull();
	});

	test('the page never sees a sign-in', () => {
		const view = linkView({ source: 'arena', account: 'someone', auth: { token: 'secret' }, scope: {}, linked: '2026-11-30' });
		expect(view).toEqual({ source: 'arena', account: 'someone', scope: {}, linked: '2026-11-30', connected: true });
		expect(JSON.stringify(view)).not.toContain('secret');
	});
});

describe('reading with a sign-in still keeps only public things', () => {
	test('Raindrop: private collections are never asked for', async () => {
		const { raindrop } = await import('../src/lib/server/sources/plugins/raindrop');
		const asked: string[] = [];
		const fetcher = (async (input: RequestInfo | URL) => {
			const url = String(input);
			asked.push(url);
			if (url.endsWith('/collections')) return Response.json({ items: [{ _id: 1, title: 'Open', public: true, count: 1 }, { _id: 2, title: 'Mine only', public: false, count: 5 }] });
			if (url.endsWith('/collections/childrens')) return Response.json({ items: [] });
			if (url.includes('/raindrops/1')) return Response.json({ items: [{ _id: 10, link: 'https://example.com/a', title: 'A', collection: { $id: 1 } }, { _id: 11, link: 'https://example.com/b', title: 'Moved', collection: { $id: 2 } }] });
			return new Response('no', { status: 404 });
		}) as typeof fetch;
		const context = { env: {}, link: { source: 'raindrop' as const, account: 'someone', auth: { token: 't', expires: Date.now() + 7 * 86_400_000 }, scope: {}, linked: '' }, fetcher, now: () => new Date(), markdown: (html: string) => html };
		const step = await raindrop.sync(context, {});
		expect(step.documents.map((record) => record.document.title)).toEqual(['A']);
		expect(asked.some((url) => url.includes('/raindrops/2'))).toBe(false);
		const survey = await raindrop.survey!(context);
		expect(survey.places).toEqual([{ id: '1', name: 'Open', count: 1 }]);
	});

	test('Mastodon: posts that aren’t public are left out', async () => {
		const { mastodon } = await import('../src/lib/server/sources/plugins/mastodon');
		const status = (id: string, visibility: string) => ({ id, uri: `https://social.example/${id}`, created_at: '2026-11-01T00:00:00Z', visibility, content: `<p>post ${id}</p>`, account: { acct: 'someone' } });
		const fetcher = (async (input: RequestInfo | URL) => {
			const url = String(input);
			if (url.endsWith('/verify_credentials')) return Response.json({ id: '42' });
			if (url.includes('/accounts/42/statuses')) return Response.json([status('1', 'public'), status('2', 'private'), status('3', 'unlisted'), status('4', 'direct')]);
			return new Response('no', { status: 404 });
		}) as typeof fetch;
		const context = { env: {}, link: { source: 'mastodon' as const, account: 'someone@social.example', auth: { token: 't', server: 'social.example', id: '42' }, scope: {}, linked: '' }, fetcher, now: () => new Date(), markdown: (html: string) => html };
		// The server is a host the person named, so it goes through the public-Internet check, which asks DNS first.
		const dns = (async (input: RequestInfo | URL, init?: RequestInit) => String(input).startsWith('https://cloudflare-dns.com') ? Response.json({ Status: 0, Answer: [{ type: 1, data: '93.184.216.34' }, { type: 28, data: '2606:2800:220:1::' }] }) : fetcher(input, init)) as typeof fetch;
		const step = await mastodon.sync({ ...context, fetcher: dns }, {});
		expect(step.documents.map((record) => record.document.id)).toEqual(['1']);
	});
});

describe('joining a call', () => {
	test('a guest with an invitation joins only once signed in, and becomes a member of the table', async () => {
		const { callRole } = await import('../src/lib/server/call');
		const { inviteLink, keepPass, PASS_COOKIE } = await import('../src/lib/server/table-pass');
		const { startSession, SESSION_COOKIE } = await import('../src/lib/server/accounts/store');
		const db = memoryD1();
		await person(db, 'owner');
		await person(db, 'guest');
		await db.prepare("INSERT INTO tables (id, owner, name, created, updated) VALUES ('calm1234', 'owner', 'T', '2026-11-30', '2026-11-30')").run();
		const files: Record<string, string> = {};
		const STATE = { get: async (key: string) => (key in files ? { json: async () => JSON.parse(files[key]) } : null), put: async (key: string, value: string) => void (files[key] = value), delete: async (key: string) => void delete files[key] } as never as R2Bucket;
		const origin = 'https://sandtable.place';
		const link = await inviteLink(STATE, origin, 'calm1234', false);
		const kept = (await keepPass(STATE, new Request(origin), 'calm1234', new URL(link).searchParams.get('pass')))!;
		const notOwner = async () => false;
		const anonymous = new Request(`${origin}/x`, { headers: { cookie: `${PASS_COOKIE}=${kept}` } });
		expect(await callRole(anonymous, { STATE, DB: db }, 'calm1234', notOwner)).toBeNull();
		const { token } = await startSession(db, 'guest');
		const signedIn = new Request(`${origin}/x`, { headers: { cookie: `${PASS_COOKIE}=${kept}; ${SESSION_COOKIE}=${token}` } });
		expect(await callRole(signedIn, { STATE, DB: db }, 'calm1234', notOwner)).toBe('viewer');
		const { results } = await db.prepare('SELECT user_id FROM table_members WHERE table_id = ?').bind('calm1234').all();
		expect(results).toEqual([{ user_id: 'guest' }]);
	});
});
