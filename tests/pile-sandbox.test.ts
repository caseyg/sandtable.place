import { describe, expect, test } from 'bun:test';
import { memoryIndex } from './helpers/sources';
import { localBackend } from '../src/lib/server/sources/access';
import { authorize } from '../src/lib/server/pile/auth';
import { isTokenShape } from '../src/lib/server/pile/tokens';
import { listConnections, search } from '../src/lib/server/pile/v1';
import { SANDBOX_DOCS, SANDBOX_KEY, SANDBOX_OWNER, SANDBOX_SOURCES, SANDBOX_VERSION } from '../src/lib/server/pile/sandbox';

describe('sandbox', () => {
	test('the key is token-shaped and the samples cover every source, public and private', () => {
		expect(isTokenShape(SANDBOX_KEY)).toBe(true);
		const sources = new Set(SANDBOX_DOCS.map((doc) => doc.source));
		expect([...sources].sort()).toEqual([...SANDBOX_SOURCES].sort());
		expect(SANDBOX_DOCS.some((doc) => doc.private)).toBe(true);
		expect(SANDBOX_DOCS.some((doc) => !doc.private)).toBe(true);
		expect(new Set(SANDBOX_DOCS.map((doc) => `${doc.source}:${doc.id}`)).size).toBe(SANDBOX_DOCS.length);
	});

	test('the sandbox key reads its own store, seeded once per version, with private samples shown', async () => {
		const index = memoryIndex();
		const seeded: string[] = [];
		const backend = { ...localBackend(index), seedSandbox: async (version: string, docs: typeof SANDBOX_DOCS) => { if (!seeded.includes(version)) { index.upsert(docs); seeded.push(version); } return docs.length; } };
		const asked: string[] = [];
		const env = { SOURCES: { idFromName: (name: string) => (asked.push(name), name), get: () => backend } } as never;
		const request = new Request('https://pile.example/v1/items', { headers: { authorization: `Bearer ${SANDBOX_KEY}` } });
		const { grant, backend: got } = await authorize(request, env);
		await authorize(request, env);
		expect(asked[0]).toBe(`person:${SANDBOX_OWNER}`);
		expect(seeded).toEqual([SANDBOX_VERSION]);
		expect(grant.privateSources).toEqual(SANDBOX_SOURCES);
		const found = await search(got, grant, new URLSearchParams('q=attention'));
		expect(found.data.length).toBeGreaterThan(0);
		const connections = await listConnections(got, grant);
		expect(connections.data.reduce((sum, one) => sum + one.item_count, 0)).toBeGreaterThan(0);
	});
});
