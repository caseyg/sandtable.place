import { describe, expect, test } from 'bun:test';
import { memoryD1, person } from './helpers/d1';
import { tokenGrant, revokeToken, listTokens } from '../src/lib/server/pile/tokens';
import { admit, claimKey, CLAIMED_ALLOWANCE, cleanUser, DAILY_CAP, estimateAll, KEY_USES, noteProcessed, recentPublic, TryError, type ProcessedItem } from '../src/lib/server/pile/try';

const from = (address: string) => new Request('https://pile.sandtable.place/v1/try', { method: 'POST', headers: { 'cf-connecting-ip': address } });

const item = (url = 'https://example.com/a'): ProcessedItem => ({ object: 'item', url, title: 'A page', site: 'example.com', description: null, image: null, text: 'Words', words: 1, screenshot_url: null, tags: [], embedding: null });

const answering = (routes: Record<string, unknown>) => async (url: string) => {
	const hit = Object.entries(routes).find(([prefix]) => url.startsWith(prefix));
	return hit ? Response.json(hit[1]) : new Response('nope', { status: 404 });
};

describe('usernames', () => {
	test('typed every which way, cleaned to one shape', () => {
		expect(cleanUser('bluesky', '@casey.bsky.social')).toBe('casey.bsky.social');
		expect(cleanUser('bluesky', 'casey')).toBe('casey.bsky.social');
		expect(cleanUser('bluesky', 'https://bsky.app/profile/casey.example')).toBe('casey.example');
		expect(cleanUser('mastodon', '@casey@mastodon.social')).toBe('casey@mastodon.social');
		expect(cleanUser('mastodon', 'https://mastodon.social/@casey')).toBe('casey@mastodon.social');
		expect(cleanUser('arena', 'https://www.are.na/casey-g')).toBe('casey-g');
		expect(() => cleanUser('mastodon', 'casey')).toThrow(TryError);
		expect(() => cleanUser('arena', 'a/b')).toThrow(TryError);
	});
});

describe('recent public saves', () => {
	test('Bluesky: own posts only, a shared link preferred, total from the profile', async () => {
		const fetcher = answering({
			'https://public.api.bsky.app/xrpc/app.bsky.actor.getProfile': { handle: 'casey.example', displayName: 'Casey', postsCount: 1200 },
			'https://public.api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed': { feed: [
				{ post: { uri: 'at://did/app.bsky.feed.post/1', author: { handle: 'casey.example' }, record: { text: 'Read this', createdAt: '2026-12-14T00:00:00Z' }, embed: { external: { uri: 'https://calm.example/essay', title: 'Calm technology' } } } },
				{ post: { uri: 'at://did/app.bsky.feed.post/2', author: { handle: 'someone.else' }, record: { text: 'Not mine' } }, reason: { $type: 'repost' } },
				{ post: { uri: 'at://did/app.bsky.feed.post/3', author: { handle: 'casey.example' }, record: { text: 'Just words' } } }
			] }
		});
		const found = await recentPublic('bluesky', 'casey.example', fetcher);
		expect(found).toMatchObject({ user: 'casey.example', name: 'Casey', total: 1200 });
		expect(found.items.map((one) => one.url)).toEqual(['https://calm.example/essay', 'https://bsky.app/profile/casey.example/post/3']);
	});

	test('Mastodon: public posts only', async () => {
		const fetcher = answering({
			'https://social.example/api/v1/accounts/lookup': { id: '7', acct: 'casey', display_name: 'Casey', statuses_count: 40 },
			'https://social.example/api/v1/accounts/7/statuses': [
				{ uri: 'u1', url: 'https://social.example/@casey/1', content: '<p>Hello <b>there</b></p>', created_at: '2026-12-01T00:00:00Z', visibility: 'public' },
				{ uri: 'u2', url: 'https://social.example/@casey/2', content: '<p>Followers only</p>', created_at: '2026-12-02T00:00:00Z', visibility: 'private' }
			]
		});
		const found = await recentPublic('mastodon', 'casey@social.example', fetcher);
		expect(found.items).toMatchObject([{ url: 'https://social.example/@casey/1', title: 'Hello there' }]);
		expect(found.total).toBe(40);
	});

	test('an unknown account says so', async () => {
		await expect(recentPublic('arena', 'nobody', answering({}))).rejects.toMatchObject({ code: 'user_not_found' });
	});
});

describe('starter keys and the caps', () => {
	test('one free request a visitor a day; its key makes one more, then must be claimed', async () => {
		const db = memoryD1();
		const first = await admit(db, from('1.2.3.4'), null);
		expect(first.key).toMatch(/^pile_[A-Za-z0-9_-]{43}$/);
		expect(first.expires_at).toBeTruthy();
		expect(first.remaining).toBe(1);
		await expect(admit(db, from('1.2.3.4'), null)).rejects.toMatchObject({ code: 'rate_limited', status: 429 });
		expect((await admit(db, from('5.6.7.8'), first.key)).remaining).toBe(0);
		await expect(admit(db, from('1.2.3.4'), first.key)).rejects.toMatchObject({ code: 'key_used', status: 402 });
		await expect(admit(db, from('1.2.3.4'), 'pile_nonsense')).rejects.toMatchObject({ code: 'key_invalid' });
		// Nobody's address is kept.
		const row = await db.prepare('SELECT visitor FROM try_keys').bind().first<{ visitor: string }>();
		expect(row?.visitor).not.toContain('1.2.3.4');
	});

	test('the daily cap stops everyone', async () => {
		const db = memoryD1();
		await db.prepare('INSERT INTO try_days (day, count) VALUES (?, ?)').bind(new Date().toISOString().slice(0, 10), DAILY_CAP).run();
		await expect(admit(db, from('9.9.9.9'), null)).rejects.toMatchObject({ code: 'daily_cap', status: 429 });
	});

	test('an unclaimed key runs out a day after it was made', async () => {
		const db = memoryD1();
		const first = await admit(db, from('2.2.2.2'), null, new Date('2026-12-15T00:00:00Z'));
		await expect(admit(db, from('2.2.2.2'), first.key, new Date('2026-12-16T00:00:01Z'))).rejects.toMatchObject({ code: 'key_expired', status: 410 });
		expect(await claimKey(db, await person(db, 'u1'), first.key!, new Date('2026-12-16T00:00:01Z'))).toBeNull();
	});

	test('claiming keeps the same key: it becomes the account’s token and keeps processing on its allowance', async () => {
		const db = memoryD1();
		const me = await person(db, 'u1');
		await person(db, 'u2', 'u2@example.com');
		const first = await admit(db, from('1.1.1.1'), null);
		await noteProcessed(db, first.keyId, item(), { site: 'bluesky', user: 'casey.example' });
		await admit(db, from('1.1.1.1'), first.key); // its second, used before claiming
		const claimed = await claimKey(db, me, first.key!);
		expect(claimed).toEqual({ items: [{ url: 'https://example.com/a', title: 'A page' }], site: 'bluesky', username: 'casey.example', hint: first.key!.slice(-4), remaining: CLAIMED_ALLOWANCE });
		expect(await claimKey(db, 'u2', first.key!)).toBeNull();
		expect(await claimKey(db, me, first.key!)).not.toBeNull();
		// The same key reads /v1 as the account, public saves only…
		expect(await tokenGrant(db, first.key)).toMatchObject({ userId: me, privateSources: [] });
		expect((await listTokens(db, me)).map((token) => token.name)).toEqual(['Starter key']);
		// …and keeps processing links, past the daily cap, until the allowance runs out.
		await db.prepare('INSERT OR REPLACE INTO try_days (day, count) VALUES (?, ?)').bind(new Date().toISOString().slice(0, 10), DAILY_CAP).run();
		const next = await admit(db, from('1.1.1.1'), first.key);
		expect(next).toMatchObject({ claimed: true, remaining: CLAIMED_ALLOWANCE - 1, expires_at: null });
		await db.prepare('UPDATE try_keys SET uses = ?').bind(KEY_USES + CLAIMED_ALLOWANCE).run();
		await expect(admit(db, from('1.1.1.1'), first.key)).rejects.toMatchObject({ code: 'credits_needed', status: 402 });
		// Revoked on the developers page, it stops everywhere.
		await db.prepare('UPDATE try_keys SET uses = 0').run();
		const [token] = await listTokens(db, me);
		await revokeToken(db, me, token.id);
		await expect(admit(db, from('1.1.1.1'), first.key)).rejects.toMatchObject({ code: 'key_revoked' });
		expect(await tokenGrant(db, first.key)).toBeNull();
	});
});

test('the estimate for all of them', () => {
	expect(estimateAll(null)).toBeNull();
	const some = estimateAll(1000)!;
	expect(some.items).toBe(1000);
	expect(some.dollars).toBeGreaterThan(0);
	expect(some.dollars).toBeLessThan(1);
});
