import { describe, expect, test } from 'bun:test';
import { memoryD1, person } from './helpers/d1';
import { ConnectError, connectAvailable, finishConnect, refreshRaindrop, startConnect } from '../src/lib/server/sources/connect';
import { finishBroker, redeemBroker, refreshForBroker, returnAddress, startBroker } from '../src/lib/server/sources/broker';

// Two copies on one in-memory database stand in for two databases: each row is told apart by who began it.
const home = 'https://sandtable.place';
const mine = 'https://pile.example.com';
const hosted = (db: D1Database) => ({ DB: db, ARENA_CLIENT_ID: 'id', ARENA_CLIENT_SECRET: 'secret', RAINDROP_CLIENT_ID: 'rid', RAINDROP_CLIENT_SECRET: 'rsecret' });
const selfHosted = (db: D1Database) => ({ DB: db, CONNECT_BROKER: home });

/** Are.na as the hosted copy sees it, and the hosted copy's broker routes as the self-hosted copy sees them. */
function network(db: D1Database, seen: string[]) {
	return async (url: string, init?: RequestInit) => {
		seen.push(url);
		if (url === 'https://api.are.na/v3/oauth/token') return Response.json({ access_token: 'arena-token' });
		if (url === 'https://api.are.na/v3/me') return Response.json({ slug: 'someone', id: 7 });
		if (url === `${home}/api/sources/broker/redeem`) {
			const body = JSON.parse(String(init?.body));
			const connected = await redeemBroker(hosted(db), body.source, body.code, body.verifier);
			return connected ? Response.json(connected) : Response.json({ error: 'no' }, { status: 400 });
		}
		return new Response('not found', { status: 404 });
	};
}

describe('signing in through another copy', () => {
	test('a copy with no apps can link Are.na and Raindrop through its broker, and not without one', () => {
		const db = memoryD1();
		expect(connectAvailable(selfHosted(db), 'arena')).toBe(true);
		expect(connectAvailable(selfHosted(db), 'raindrop')).toBe(true);
		expect(connectAvailable({ DB: db }, 'arena')).toBe(false);
		expect(connectAvailable({ DB: db, CONNECT_BROKER: 'http://evil.example' }, 'arena')).toBe(false);
	});

	test('the whole trip: start at mine, sign in at home, trade the code from mine', async () => {
		const db = memoryD1();
		await person(db, 'u1');
		const seen: string[] = [];
		const fetcher = network(db, seen);
		const toBroker = new URL(await startConnect(selfHosted(db), mine, 'u1', 'arena'));
		expect(toBroker.origin + toBroker.pathname).toBe(`${home}/api/sources/broker/arena`);
		expect(toBroker.searchParams.get('return')).toBe(`${mine}/api/sources/connect/arena/callback`);

		const toArena = new URL(await startBroker(hosted(db), home, 'arena', toBroker.searchParams));
		expect(toArena.origin).toBe('https://www.are.na');
		expect(toArena.searchParams.get('redirect_uri')).toBe(`${home}/api/sources/connect/arena/callback`);
		expect(toArena.searchParams.get('client_id')).toBe('id');

		const backHome = new URL(await finishBroker(hosted(db), home, 'arena', new URLSearchParams({ code: 'c', state: toArena.searchParams.get('state')! }), fetcher));
		expect(seen).toContain('https://api.are.na/v3/oauth/token');
		expect(backHome.origin + backHome.pathname).toBe(`${mine}/api/sources/connect/arena/callback`);
		expect(backHome.searchParams.get('state')).toBe(toBroker.searchParams.get('state'));
		// The address carries a code, never the token.
		expect(backHome.href).not.toContain('arena-token');

		const linked = await finishConnect(selfHosted(db), mine, 'u1', 'arena', backHome.searchParams, fetcher);
		expect(linked).toEqual({ account: 'someone', auth: { token: 'arena-token', id: '7' } });
		// And only once.
		expect(await redeemBroker(hosted(db), 'arena', backHome.searchParams.get('broker_code'), 'x')).toBeNull();
	});

	test('a code is worth nothing without the verifier, and a wrong guess spends it', async () => {
		const db = memoryD1();
		await person(db, 'u1');
		const toBroker = new URL(await startConnect(selfHosted(db), mine, 'u1', 'arena'));
		const toArena = new URL(await startBroker(hosted(db), home, 'arena', toBroker.searchParams));
		const back = new URL(await finishBroker(hosted(db), home, 'arena', new URLSearchParams({ code: 'c', state: toArena.searchParams.get('state')! }), network(db, [])));
		expect(await redeemBroker(hosted(db), 'arena', back.searchParams.get('broker_code'), 'a-guess')).toBeNull();
		await expect(finishConnect(selfHosted(db), mine, 'u1', 'arena', back.searchParams, network(db, []))).rejects.toBeInstanceOf(ConnectError);
	});

	test('a refused sign-in comes back refused', async () => {
		const db = memoryD1();
		await person(db, 'u1');
		const toBroker = new URL(await startConnect(selfHosted(db), mine, 'u1', 'arena'));
		const toArena = new URL(await startBroker(hosted(db), home, 'arena', toBroker.searchParams));
		const back = new URL(await finishBroker(hosted(db), home, 'arena', new URLSearchParams({ error: 'access_denied', state: toArena.searchParams.get('state')! })));
		await expect(finishConnect(selfHosted(db), mine, 'u1', 'arena', back.searchParams, network(db, []))).rejects.toBeInstanceOf(ConnectError);
	});

	test('the broker sends people back only to a copy’s own callback', async () => {
		expect(returnAddress(`${mine}/api/sources/connect/arena/callback`, 'arena')?.href).toBe(`${mine}/api/sources/connect/arena/callback`);
		expect(returnAddress('http://localhost:5173/api/sources/connect/arena/callback', 'arena')).not.toBeNull();
		expect(returnAddress('http://pile.example.com/api/sources/connect/arena/callback', 'arena')).toBeNull();
		expect(returnAddress(`${mine}/steal`, 'arena')).toBeNull();
		expect(returnAddress(`${mine}/api/sources/connect/raindrop/callback`, 'arena')).toBeNull();
		expect(returnAddress(`${mine}/api/sources/connect/arena/callback?x=1`, 'arena')).toBeNull();
		const db = memoryD1();
		const bad = new URLSearchParams({ return: 'https://evil.example/', state: 'x'.repeat(20), challenge: 'y'.repeat(43) });
		await expect(startBroker(hosted(db), home, 'arena', bad)).rejects.toBeInstanceOf(ConnectError);
		await expect(startBroker({ DB: db }, home, 'arena', new URLSearchParams({ return: `${mine}/api/sources/connect/arena/callback`, state: 'x'.repeat(20), challenge: 'y'.repeat(43) }))).rejects.toBeInstanceOf(ConnectError);
	});

	test('Raindrop tokens from the broker are renewed by the broker', async () => {
		const asked: string[] = [];
		const fetcher = async (url: string, init?: RequestInit) => {
			asked.push(url);
			expect(String(init?.body)).not.toContain('rsecret');
			return Response.json({ token: 'new', refresh: 'r2', expires: 123 });
		};
		const renewed = await refreshRaindrop({ CONNECT_BROKER: home }, { token: 'old', refresh: 'r1' }, fetcher);
		expect(asked).toEqual([`${home}/api/sources/broker/refresh`]);
		expect(renewed).toMatchObject({ token: 'new', refresh: 'r2', expires: 123 });
		expect(await refreshForBroker({}, 'r1')).toBeNull();
	});
});
