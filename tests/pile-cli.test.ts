import { describe, expect, test } from 'bun:test';
import * as cli from '../cli/pile.mjs';

// The tool is plain JavaScript; its functions are used here as untyped.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const { client, configPath, hostOf, ITEM_COLUMNS, loopback, parseArgs, pkce, queryString, run, table } = cli as any;
import { createHash } from 'node:crypto';

const list = (data: unknown[]) => ({ object: 'list', data, has_more: false, next_cursor: null, total: data.length });
const item = { id: 'itm_YXJlbmE6MQ', object: 'item', source: 'arena', title: 'Kettle', url: 'https://a.example', saved_at: '2026-12-01T12:00:00Z', private: false, tags: ['tea'], collections: ['Kitchen'] };

describe('pile command line', () => {
	test('arguments: words, flags with values, booleans and --name=value', () => {
		expect(parseArgs(['search', 'calm', 'tech', '--meaning', '--limit', '5', '--source=arena', '-o', 'x.zip'])).toEqual({ command: 'search', words: ['calm', 'tech'], flags: { meaning: true, limit: '5', source: 'arena', o: 'x.zip' } });
		expect(parseArgs(['items', '--json']).flags.json).toBe(true);
	});

	test('host and config path', () => {
		expect(hostOf({}, {}, {})).toBe('https://pile.sandtable.place');
		expect(hostOf({ host: 'http://localhost:8787/' }, {}, {})).toBe('http://localhost:8787');
		expect(hostOf({}, { PILE_HOST: 'https://mine.example' }, {})).toBe('https://mine.example');
		expect(configPath({ XDG_CONFIG_HOME: '/tmp/x' })).toBe('/tmp/x/sandpile/config.json');
		expect(queryString({ q: 'a b', limit: undefined, meaning: false })).toBe('?q=a+b');
	});

	test('PKCE challenge is the S256 of the verifier', () => {
		const { verifier, challenge } = pkce();
		expect(challenge).toBe(createHash('sha256').update(verifier).digest('base64url'));
		expect(verifier.length).toBeGreaterThanOrEqual(43);
	});

	test('tables fit the width and keep ids whole', () => {
		const out = table([item, { ...item, title: 'A very long title that will not fit in the space given to it at all' }], ITEM_COLUMNS, 60);
		for (const line of out.split('\n')) expect(line.length).toBeLessThanOrEqual(60);
		expect(out).toContain('itm_YXJlbmE6MQ');
		expect(table([], ITEM_COLUMNS)).toBe('Nothing here.');
	});

	test('commands call the API with the token and print JSON when piped', async () => {
		const seen: string[] = [];
		const fetcher = async (url: string, init: RequestInit) => {
			seen.push(`${url} ${(init.headers as Record<string, string>).authorization}`);
			return Response.json(url.includes('/v1/items/') ? item : list([item]));
		};
		const lines: string[] = [];
		await run(['search', 'kettle', '--source', 'arena', '--host', 'https://p.example'], { out: (text: string) => lines.push(text), isTTY: false, env: { PILE_TOKEN: 'pile_test', XDG_CONFIG_HOME: '/tmp/pile-cli-none' }, fetcher });
		expect(seen[0]).toBe('https://p.example/v1/search?q=kettle&source=arena Bearer pile_test');
		expect(JSON.parse(lines[0]).data[0].title).toBe('Kettle');
		await run(['get', 'itm_YXJlbmE6MQ', '--host', 'https://p.example'], { out: (text: string) => lines.push(text), isTTY: true, env: { PILE_TOKEN: 'pile_test', XDG_CONFIG_HOME: '/tmp/pile-cli-none' }, fetcher });
		expect(lines[1]).toContain('Kettle\nhttps://a.example');
	});

	test('no token, no read; errors come through in words', async () => {
		await expect(run(['items'], { out: () => {}, env: { XDG_CONFIG_HOME: '/tmp/pile-cli-none' } })).rejects.toThrow('not signed in');
		const fetcher = async () => Response.json({ error: { type: 'authentication_error', code: 'token_invalid', message: 'That token isn’t valid.' } }, { status: 401 });
		await expect(run(['items', '--host', 'https://p.example'], { out: () => {}, env: { PILE_TOKEN: 'pile_bad', XDG_CONFIG_HOME: '/tmp/pile-cli-none' }, fetcher })).rejects.toThrow('That token isn’t valid.');
	});

	test('an expired app token is refreshed once, then the call goes again', async () => {
		let calls = 0;
		const fetcher = async (url: string, init: RequestInit) => {
			if (url.endsWith('/oauth/token')) return Response.json({ access_token: 'pile_new', refresh_token: 'pilr_new' });
			calls++;
			return (init.headers as Record<string, string>).authorization === 'Bearer pile_new' ? Response.json(list([])) : new Response('{}', { status: 401 });
		};
		let kept: unknown = null;
		const api = client({ host: 'https://p.example', token: 'pile_old', refresh: { token: 'pilr_old', clientId: 'cli_x' }, onRefresh: (fresh: unknown) => (kept = fresh), fetcher });
		expect((await api.get('/v1/items')).object).toBe('list');
		expect(calls).toBe(2);
		expect(kept).toEqual({ access_token: 'pile_new', refresh_token: 'pilr_new' });
	});

	test('the loopback server hands back the code only with the right state', async () => {
		const back = loopback('s1', 5000);
		const port = await back.ready;
		const refused = back.code.then(() => 'resolved', () => 'rejected');
		const wrong = await fetch(`http://127.0.0.1:${port}/callback?code=c&state=nope`);
		expect(wrong.status).toBe(400);
		expect(await refused).toBe('rejected');
		const again = loopback('s2', 5000);
		const port2 = await again.ready;
		await fetch(`http://127.0.0.1:${port2}/callback?code=good&state=s2`);
		expect(await again.code).toBe('good');
	});
});
