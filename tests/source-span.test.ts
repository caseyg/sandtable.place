import { describe, expect, test } from 'bun:test';
import { cleanScope, DEFAULT_SPAN, spanFrom, widens } from '../src/lib/source-links';
import { raindrop } from '../src/lib/server/sources/plugins/raindrop';
import { readwise } from '../src/lib/server/sources/plugins/readwise';
import type { SyncContext } from '../src/lib/server/sources/types';
import type { SourceLink } from '../src/lib/source-links';

const now = new Date(2026, 11, 1, 15, 0);

describe('how far back a source is copied', () => {
	test('the spans start a week, a month or a year back; all time has no start', () => {
		expect(spanFrom('week', now)).toBe('2026-11-24');
		expect(spanFrom('month', now)).toBe('2026-11-01');
		expect(spanFrom('year', now)).toBe('2025-12-01');
		expect(spanFrom('all', now)).toBeUndefined();
	});

	test('a new source with no choice goes back the past week', () => {
		expect(DEFAULT_SPAN).toBe('week');
		expect(cleanScope(undefined, { now, fresh: true })).toEqual({ span: 'week', from: new Date('2026-11-24').toISOString() });
		expect(cleanScope({ tags: ['tea'] }, { now, fresh: true })).toMatchObject({ span: 'week', tags: ['tea'] });
		// One already linked, saved again with no choice, is left as it was: everything.
		expect(cleanScope({}, { now })).toEqual({});
	});

	test('a chosen span sets its start once, and keeps it when saved again', () => {
		expect(cleanScope({ span: 'year' }, { now })).toEqual({ span: 'year', from: new Date('2025-12-01').toISOString() });
		// Saved again a month later, the start it set is sent back and kept, so nothing copied is dropped.
		expect(cleanScope({ span: 'week', from: '2026-11-24' }, { now: new Date(2027, 0, 1) })).toEqual({ span: 'week', from: new Date('2026-11-24').toISOString() });
		expect(cleanScope({ span: 'all', from: '2026-11-24' }, { now, fresh: true })).toEqual({ span: 'all' });
		// Dates picked by hand: no span, and no default added.
		expect(cleanScope({ from: '2020-01-01' }, { now, fresh: true })).toEqual({ from: new Date('2020-01-01').toISOString() });
		expect(cleanScope({ span: 'forever' }, { now })).toEqual({});
	});

	test('reaching further back, or taking off a narrowing, is a widening', () => {
		const week = cleanScope({ span: 'week' }, { now });
		expect(widens(week, cleanScope({ span: 'year' }, { now }))).toBe(true);
		expect(widens(week, cleanScope({ span: 'all' }, { now }))).toBe(true);
		expect(widens(cleanScope({ span: 'year' }, { now }), week)).toBe(false);
		expect(widens(week, week)).toBe(false);
		expect(widens({ tags: ['tea'] }, {})).toBe(true);
		expect(widens({ places: ['a'] }, { places: ['a', 'b'] })).toBe(true);
		expect(widens({}, { places: ['a'] })).toBe(false);
	});
});

const context = (link: SourceLink, fetcher: (url: URL) => Response): SyncContext => ({
	env: { RAINDROP_CLIENT_ID: 'id', RAINDROP_CLIENT_SECRET: 'secret' }, link, now: () => now, markdown: (html) => html,
	fetcher: (async (input: RequestInfo | URL) => fetcher(new URL(String(input)))) as typeof fetch
});

describe('copying only as far back as chosen', () => {
	test('Raindrop stops turning pages once they reach back past the start', async () => {
		const asked: string[] = [];
		const day = (n: number) => new Date(Date.UTC(2026, 10, 30 - n)).toISOString();
		const service = (url: URL) => {
			asked.push(url.pathname + url.search);
			if (url.pathname.endsWith('/collections')) return Response.json({ items: [{ _id: 5, title: 'Reading', public: true, count: 500 }] });
			if (url.pathname.endsWith('/collections/childrens')) return Response.json({ items: [] });
			const page = Number(url.searchParams.get('page'));
			// Fifty a page, newest first, a day apart.
			return Response.json({ items: Array.from({ length: 50 }, (_, i) => ({ _id: page * 50 + i, link: `https://example.com/${page * 50 + i}`, created: day(page * 50 + i), collection: { $id: 5 } })) });
		};
		const link: SourceLink = { source: 'raindrop', account: 'me', auth: { token: 't', expires: now.getTime() + 30 * 86_400_000 }, scope: cleanScope({ span: 'month' }, { now }), linked: now.toISOString() };
		const step = await raindrop.sync(context(link, service), {});
		expect(step.done).toBe(true);
		expect(asked.filter((url) => url.includes('/raindrops/'))).toHaveLength(1);
		expect(step.documents.length).toBeGreaterThan(25);
		expect(step.documents.length).toBeLessThan(35);
	});

	test('Readwise asks only for what changed since the start, on the first pass too', async () => {
		const asked: URL[] = [];
		const service = (url: URL) => (asked.push(url), Response.json({ results: [] }));
		const link: SourceLink = { source: 'readwise', token: 'token', scope: cleanScope({ span: 'week' }, { now }), linked: now.toISOString() };
		await readwise.sync(context(link, service), {});
		expect(asked[0].searchParams.get('updatedAfter')).toBe(new Date('2026-11-24').toISOString());
		// Later passes ask from the last one, which is after the start.
		await readwise.sync(context(link, service), { since: '2026-11-30T00:00:00.000Z' });
		expect(asked[1].searchParams.get('updatedAfter')).toBe('2026-11-30T00:00:00.000Z');
		// All time: the first pass asks for everything.
		await readwise.sync(context({ ...link, scope: cleanScope({ span: 'all' }, { now }) }, service), {});
		expect(asked[2].searchParams.get('updatedAfter')).toBeNull();
	});
});
