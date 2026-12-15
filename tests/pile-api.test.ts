import { describe, expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { memoryD1, person } from './helpers/d1';
import { document, memoryIndex } from './helpers/sources';
import { localBackend } from '../src/lib/server/sources/access';
import { bearer, createToken, decodeSources, encodeSources, isTokenShape, listTokens, revokeToken, tokenGrant, type TokenGrant } from '../src/lib/server/pile/tokens';
import { ApiError, itemId, itemKey, listCollections, listConnections, listItems, retrieveItem, search } from '../src/lib/server/pile/v1';
import { answerMcp } from '../src/lib/server/pile/mcp';
import { openApi } from '../src/lib/server/pile/openapi';

const publicOnly: TokenGrant = { tokenId: 'tok_a', userId: 'u1', scopes: ['read'], privateSources: [] };
const withReadwise: TokenGrant = { ...publicOnly, privateSources: ['readwise'] };

const seeded = () => {
	const index = memoryIndex();
	index.upsert([
		document({ id: 'a', source: 'arena', kind: 'image', title: 'Kettle', private: false, places: ['Kitchen'], tags: ['tea'], text: 'A kettle on a stove.', created: '2026-12-01T12:00:00.000Z' }),
		document({ id: 'b', source: 'raindrop', kind: 'link', title: 'Calm technology', private: false, places: ['Reading'], created: '2026-11-25T12:00:00.000Z' }),
		document({ id: 'c', source: 'readwise', kind: 'article', title: 'Secret essay', private: true, places: ['Shortlist'], text: 'x'.repeat(50), created: '2026-11-30T12:00:00.000Z', highlights: [{ id: 'h1', text: 'Keep it quiet', note: 'mine' }] }),
		document({ id: 'd', source: 'bookmarks', kind: 'link', title: 'Private folder link', private: true, places: ['Bookmarks bar / Job hunt'], created: '2026-11-29T12:00:00.000Z' })
	]);
	return localBackend(index);
};

describe('personal access tokens', () => {
	test('a token is shown once, kept as a hash, finds its owner, and stops when revoked', async () => {
		const db = memoryD1();
		const id = await person(db);
		const made = await createToken(db, id, { name: 'Obsidian', privateSources: ['readwise'] });
		if ('refused' in made) throw new Error('refused');
		expect(isTokenShape(made.token)).toBe(true);
		expect(made.view.hint).toBe(made.token.slice(-4));
		const row = await db.prepare('SELECT token_hash FROM api_tokens').bind().first<{ token_hash: string }>();
		expect(row?.token_hash).not.toContain(made.token);
		const grant = await tokenGrant(db, made.token);
		expect(grant).toMatchObject({ userId: id, privateSources: ['readwise'], scopes: ['read'] });
		expect((await listTokens(db, id))[0]).toMatchObject({ name: 'Obsidian', uses: 1 });
		expect(JSON.stringify(await listTokens(db, id))).not.toContain(made.token);
		expect(await revokeToken(db, 'someone-else', made.view.id)).toBe(false);
		expect(await revokeToken(db, id, made.view.id)).toBe(true);
		expect(await tokenGrant(db, made.token)).toBeNull();
		expect(await listTokens(db, id)).toEqual([]);
	});

	test('nonsense and near misses find nobody', async () => {
		const db = memoryD1();
		const id = await person(db);
		const made = await createToken(db, id, { name: 'x' });
		if ('refused' in made) throw new Error('refused');
		expect(await tokenGrant(db, null)).toBeNull();
		expect(await tokenGrant(db, 'pile_short')).toBeNull();
		expect(await tokenGrant(db, made.token.slice(0, -1) + (made.token.endsWith('A') ? 'B' : 'A'))).toBeNull();
	});

	test('bearer header', () => {
		expect(bearer(new Request('https://x/', { headers: { authorization: 'Bearer pile_abc' } }))).toBe('pile_abc');
		expect(bearer(new Request('https://x/', { headers: { authorization: 'Basic abc' } }))).toBeNull();
		expect(bearer(new Request('https://x/'))).toBeNull();
	});
});

describe('/v1 reads', () => {
	test('item ids are stable and reversible', () => {
		expect(itemKey(itemId('raindrop:123'))).toBe('raindrop:123');
		expect(itemKey(itemId('readwise:document:01abc'))).toBe('readwise:document:01abc');
		expect(itemKey('itm_!!')).toBeNull();
		expect(itemKey('raindrop:123')).toBeNull();
	});

	test('a public-only token never sees private saves', async () => {
		const backend = seeded();
		const page = await listItems(backend, publicOnly, new URLSearchParams());
		expect(page.data.map((item) => item.title)).toEqual(['Kettle', 'Calm technology']);
		expect(page.total).toBe(2);
		expect(page.data[0]).toMatchObject({ object: 'item', source: 'arena', collections: ['Kitchen'], tags: ['tea'], private: false });
		const words = await search(backend, publicOnly, new URLSearchParams({ q: 'secret' }));
		expect(words.data).toEqual([]);
		await expect(retrieveItem(backend, publicOnly, itemId('readwise:c'))).rejects.toMatchObject({ status: 404 });
	});

	test('consent opens exactly the sources it names', async () => {
		const backend = seeded();
		const page = await listItems(backend, withReadwise, new URLSearchParams());
		expect(page.data.map((item) => item.title)).toEqual(['Kettle', 'Secret essay', 'Calm technology']);
		expect(page.data.some((item) => item.source === 'bookmarks')).toBe(false);
		const full = await retrieveItem(backend, withReadwise, itemId('readwise:c'), new URLSearchParams({ text_limit: '20' }));
		expect(full).toMatchObject({ title: 'Secret essay', private: true, text_offset: 0, text_next_offset: 20 });
		expect(full.text).toHaveLength(20);
		expect(full.highlights[0]).toMatchObject({ object: 'highlight', text: 'Keep it quiet', note: 'mine' });
		await expect(retrieveItem(backend, withReadwise, itemId('bookmarks:d'))).rejects.toMatchObject({ status: 404 });
	});

	test('pages follow the cursor', async () => {
		const backend = seeded();
		const first = await listItems(backend, publicOnly, new URLSearchParams({ limit: '1' }));
		expect(first).toMatchObject({ has_more: true });
		const second = await listItems(backend, publicOnly, new URLSearchParams({ limit: '1', cursor: first.next_cursor! }));
		expect(second.data.map((item) => item.title)).toEqual(['Calm technology']);
		expect(second).toMatchObject({ has_more: false, next_cursor: null });
	});

	test('collections name private folders only with consent for their source', async () => {
		const backend = seeded();
		const names = async (grant: TokenGrant) => (await listCollections(backend, grant, new URLSearchParams())).data.map((one) => one.name).sort();
		expect(await names(publicOnly)).toEqual(['Kitchen', 'Reading']);
		expect(await names(withReadwise)).toEqual(['Kitchen', 'Reading', 'Shortlist']);
	});

	test('connections hide private counts without consent', async () => {
		const backend = seeded();
		const readwise = (await listConnections(backend, publicOnly)).data.find((one) => one.source === 'readwise');
		expect(readwise).toMatchObject({ item_count: 0, private_item_count: 0 });
		const opened = (await listConnections(backend, withReadwise)).data.find((one) => one.source === 'readwise');
		expect(opened).toMatchObject({ item_count: 1, private_item_count: 1 });
	});

	test('bad parameters are Stripe-style errors', async () => {
		const backend = seeded();
		const failure = await listItems(backend, publicOnly, new URLSearchParams({ limit: '500' })).catch((error) => error);
		expect(failure).toBeInstanceOf(ApiError);
		expect(failure.body()).toEqual({ error: { type: 'invalid_request_error', code: 'parameter_invalid', message: expect.any(String), param: 'limit' } });
		await expect(search(backend, publicOnly, new URLSearchParams())).rejects.toMatchObject({ code: 'parameter_missing' });
		await expect(listItems(backend, publicOnly, new URLSearchParams({ cursor: 'nope' }))).rejects.toMatchObject({ param: 'cursor' });
	});
});

describe('MCP server', () => {
	test('initializes, lists read-only tools, and answers a search as the token sees it', async () => {
		const backend = seeded();
		const init = await answerMcp(backend, publicOnly, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } });
		expect(init).toMatchObject({ result: { protocolVersion: '2025-06-18', serverInfo: { name: 'sandpile' } } });
		const listed = await answerMcp(backend, publicOnly, { jsonrpc: '2.0', id: 2, method: 'tools/list' }) as { result: { tools: { name: string; annotations: unknown }[] } };
		expect(listed.result.tools.map((tool) => tool.name)).toEqual(['search', 'get_item', 'similar', 'list_collections', 'list_connections']);
		expect(listed.result.tools.every((tool) => (tool.annotations as { readOnlyHint: boolean }).readOnlyHint)).toBe(true);
		const found = await answerMcp(backend, publicOnly, { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'search', arguments: {} } }) as { result: { structuredContent: { data: { title: string }[] } } };
		expect(found.result.structuredContent.data.map((item) => item.title)).toEqual(['Kettle', 'Calm technology']);
		const refused = await answerMcp(backend, publicOnly, { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'get_item', arguments: { id: itemId('readwise:c') } } });
		expect(refused).toMatchObject({ result: { isError: true } });
		expect(await answerMcp(backend, publicOnly, { jsonrpc: '2.0', method: 'notifications/initialized' })).toBeUndefined();
	});
});

describe('OpenAPI', () => {
	test('every described path has a route', () => {
		for (const path of Object.keys(openApi('https://pile.sandtable.place').paths)) {
			const route = join(import.meta.dir, '..', 'src', 'routes', ...path.replace(/^\//, '').split('/').map((part) => part.replace(/^\{(\w+)\}$/, '[$1]')), '+server.ts');
			expect(existsSync(route)).toBe(true);
		}
	});
});

describe('who a request is for', () => {
	test('no token and no same-origin session is refused', async () => {
		const { authorize } = await import('../src/lib/server/pile/auth');
		const db = memoryD1();
		const failure = await authorize(new Request('https://pile.sandtable.place/v1/items', { headers: { 'sec-fetch-site': 'cross-site', cookie: '__Host-sandtable-session=x' } }), { DB: db }).catch((error) => error);
		expect(failure).toMatchObject({ status: 401, code: 'token_missing' });
		const bad = await authorize(new Request('https://pile.sandtable.place/v1/items', { headers: { authorization: 'Bearer pile_nope' } }), { DB: db }).catch((error) => error);
		expect(bad).toMatchObject({ status: 401, code: 'token_invalid' });
	});
});

describe('sites picked one by one', () => {
	const picked: TokenGrant = { ...publicOnly, publicSources: ['arena'], privateSources: ['readwise'] };

	test('only the ticked public and private sites are read', async () => {
		const backend = seeded();
		const items = await listItems(backend, picked, new URLSearchParams());
		expect(items.data.map((item) => item.title).sort()).toEqual(['Kettle', 'Secret essay']);
		const raindrop = await listItems(backend, picked, new URLSearchParams({ source: 'raindrop' }));
		expect(raindrop.data).toEqual([]);
		const connections = await listConnections(backend, picked);
		expect(connections.data.map((connection) => connection.source).sort()).toEqual(['arena', 'readwise']);
		const collections = await listCollections(backend, picked, new URLSearchParams());
		expect(collections.data.some((collection) => collection.source === 'raindrop')).toBe(false);
	});

	test('kept beside older grants in one column', () => {
		expect(encodeSources(['readwise'])).toBe('["readwise"]');
		expect(encodeSources([])).toBeNull();
		expect(decodeSources('["readwise"]')).toEqual({ public: null, private: ['readwise'] });
		expect(decodeSources(null)).toEqual({ public: null, private: [] });
		const both = encodeSources({ public: ['bluesky', 'arena', 'BAD!'], private: [] });
		expect(decodeSources(both)).toEqual({ public: ['arena', 'bluesky'], private: [] });
		expect(encodeSources({ public: null, private: ['uploads'] })).toBe('["uploads"]');
	});

	test('a token made from a picked grant keeps it', async () => {
		const { approve, checkAuthorize, exchangeCode, registerClient, listApps } = await import('../src/lib/server/pile/oauth');
		const { sha256 } = await import('../src/lib/server/social/dpop');
		const db = memoryD1();
		const user = await person(db);
		const client = await registerClient(db, { client_name: 'Notes app', redirect_uris: ['https://notes.example/cb'] });
		const verifier = 'v'.repeat(43);
		const params = new URLSearchParams({ response_type: 'code', client_id: client.client_id, redirect_uri: 'https://notes.example/cb', code_challenge: await sha256(verifier), code_challenge_method: 'S256' });
		const checked = await checkAuthorize(db, params, 'https://pile.sandtable.place');
		if (!('ok' in checked)) throw new Error('not ok');
		const back = await approve(db, checked.ok, user, { public: ['arena'], private: ['readwise'] }, 'https://pile.sandtable.place');
		const tokens = await exchangeCode(db, { code: new URL(back).searchParams.get('code')!, code_verifier: verifier, client_id: client.client_id });
		expect(await tokenGrant(db, tokens.access_token)).toMatchObject({ publicSources: ['arena'], privateSources: ['readwise'] });
		expect(await listApps(db, user)).toMatchObject([{ publicSources: ['arena'], privateSources: ['readwise'] }]);
	});
});

describe('apps saving into their own collection', () => {
	test('text and files are kept privately, read back only by the app that saved them', async () => {
		const { saveForApp, forgetForApp } = await import('../src/lib/server/pile/app-saves');
		const { appTag } = await import('../src/lib/server/pile/tokens');
		const backend = seeded();
		const tag = await appTag('cli_notes');
		const notes: TokenGrant = { ...publicOnly, scopes: ['read', 'save'], clientId: 'cli_notes', appName: 'Notes app', appTag: tag };
		const other: TokenGrant = { ...publicOnly, scopes: ['read', 'save'], clientId: 'cli_other', appName: 'Other', appTag: await appTag('cli_other') };

		const saved = await saveForApp({}, backend, notes, { text: '# Garden plan\nTomatoes by the fence.', tags: ['Garden'] }, 'https://pile.sandtable.place');
		expect(saved).toMatchObject({ title: 'Garden plan', collection: 'Notes app', source: 'apps', private: true });
		expect(saved.tags).toContain('garden');
		expect(saved.processed.words).toBe(7);
		const file = await saveForApp({}, backend, notes, { file: { name: 'list.md', type: 'text/markdown', bytes: new TextEncoder().encode('milk eggs') } }, 'https://pile.sandtable.place');
		expect(file.processed.file).toMatchObject({ name: 'list.md', read: true, bytes: 9 });

		const mine = await listItems(backend, notes, new URLSearchParams());
		expect(mine.data.map((item) => item.title)).toEqual(expect.arrayContaining(['Garden plan', 'list']));
		const theirs = await listItems(backend, other, new URLSearchParams());
		expect(theirs.data.some((item) => item.source === 'apps')).toBe(false);
		await expect(retrieveItem(backend, other, saved.id)).rejects.toMatchObject({ status: 404 });
		expect((await retrieveItem(backend, notes, saved.id)).title).toBe('Garden plan');

		await expect(forgetForApp(backend, other, itemKey(saved.id))).rejects.toMatchObject({ status: 404 });
		expect(await forgetForApp(backend, notes, itemKey(saved.id))).toMatchObject({ deleted: true });
		await expect(retrieveItem(backend, notes, saved.id)).rejects.toMatchObject({ status: 404 });
	});

	test('tokens without save can’t', async () => {
		const { saveForApp } = await import('../src/lib/server/pile/app-saves');
		await expect(saveForApp({}, seeded(), publicOnly, { text: 'hi' }, 'https://x')).rejects.toMatchObject({ code: 'scope_missing' });
	});

	test('save is granted only when asked for and left ticked', async () => {
		const { approve, checkAuthorize, exchangeCode, registerClient } = await import('../src/lib/server/pile/oauth');
		const { sha256 } = await import('../src/lib/server/social/dpop');
		const db = memoryD1();
		const user = await person(db);
		const client = await registerClient(db, { client_name: 'Notes app', redirect_uris: ['https://notes.example/cb'] });
		const verifier = 'v'.repeat(43);
		const params = new URLSearchParams({ response_type: 'code', client_id: client.client_id, redirect_uri: 'https://notes.example/cb', code_challenge: await sha256(verifier), code_challenge_method: 'S256', scope: 'read save' });
		const checked = await checkAuthorize(db, params, 'https://pile.sandtable.place');
		if (!('ok' in checked)) throw new Error('not ok');
		expect(checked.ok.scope).toBe('read save');
		const back = await approve(db, checked.ok, user, { public: [], private: [], save: true }, 'https://pile.sandtable.place');
		const tokens = await exchangeCode(db, { code: new URL(back).searchParams.get('code')!, code_verifier: verifier, client_id: client.client_id });
		expect(tokens.scope).toBe('read save');
		expect(await tokenGrant(db, tokens.access_token)).toMatchObject({ scopes: ['read', 'save'], clientId: client.client_id, appName: 'Notes app' });
	});
});
