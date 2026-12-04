import { describe, expect, test } from 'bun:test';
import { cleanToken } from '../src/lib/source-links';
import { readwiseTakes } from '../src/lib/server/sources/plugins/readwise';

const TOKEN = 'aB3dE5fG7hJ9kL1mN3pQ5rS7tU9vW1xY3zA5bC7dE9fG1hJ3kL';

describe('cleanToken', () => {
	test('takes a token as copied, and what came along with it', () => {
		expect(cleanToken(TOKEN)).toBe(TOKEN);
		expect(cleanToken(`  ${TOKEN}\n`)).toBe(TOKEN);
		expect(cleanToken(`Token ${TOKEN}`)).toBe(TOKEN);
		expect(cleanToken(`Authorization: Token ${TOKEN}`)).toBe(TOKEN);
		expect(cleanToken(`"${TOKEN}"`)).toBe(TOKEN);
		expect(cleanToken(`${TOKEN.slice(0, 20)}\n${TOKEN.slice(20)}`)).toBe(TOKEN);
	});
	test('lets a token with other characters through, for Readwise to judge', () => {
		expect(cleanToken('rw_live-abc123.DEF456_ghi789')).toBe('rw_live-abc123.DEF456_ghi789');
	});
	test('refuses what cannot be a token', () => {
		expect(cleanToken('')).toBeNull();
		expect(cleanToken('short')).toBeNull();
		expect(cleanToken(42)).toBeNull();
		expect(cleanToken('x'.repeat(300))).toBeNull();
	});
});

describe('readwiseTakes', () => {
	const answering = (status: number) => (async (_url: string, init: RequestInit) => {
		expect(new Headers(init.headers).get('authorization')).toBe(`Token ${TOKEN}`);
		return new Response(null, { status });
	}) as unknown as typeof fetch;
	test('asks Readwise', async () => {
		expect(await readwiseTakes(TOKEN, answering(204))).toBe(true);
		expect(await readwiseTakes(TOKEN, answering(401))).toBe(false);
	});
	test('saves anyway when Readwise cannot say', async () => {
		expect(await readwiseTakes(TOKEN, answering(503))).toBeNull();
		expect(await readwiseTakes(TOKEN, (async () => { throw new Error('offline'); }) as unknown as typeof fetch)).toBeNull();
	});
});
