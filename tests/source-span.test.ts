import { describe, expect, test } from 'bun:test';
import { beyondWeek, cleanScope, DEFAULT_SPAN, reachOf, settleScope, spanFrom, widens } from '../src/lib/source-links';
import { costOf, estimateFor } from '../src/lib/source-estimate';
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

describe('more than a week waits for a yes', () => {
	const week = cleanScope({ span: 'week' }, { now });
	const year = cleanScope({ span: 'year' }, { now });

	test('reaching back further than a week is beyond it; the week itself is not', () => {
		expect(beyondWeek(week, now)).toBe(false);
		expect(beyondWeek(year, now)).toBe(true);
		expect(beyondWeek({}, now)).toBe(true);
		expect(beyondWeek(cleanScope({ from: '2026-11-28' }, { now }), now)).toBe(false);
	});

	test('a new link asking for a year copies the past week and waits on the year', () => {
		const settled = settleScope(undefined, { ...year, places: ['5'] }, { now });
		expect(settled.pending).toEqual({ ...year, places: ['5'] });
		expect(settled.scope).toMatchObject({ span: 'week', places: ['5'] });
		expect(beyondWeek(settled.scope, now)).toBe(false);
	});

	test('a week, or anything no wider than before, goes ahead; a yes lets the year through', () => {
		expect(settleScope(undefined, week, { now })).toEqual({ scope: week });
		expect(settleScope(year, { ...year, places: ['5'] }, { now })).toEqual({ scope: { ...year, places: ['5'] } });
		expect(settleScope(undefined, year, { now, confirm: true })).toEqual({ scope: year });
	});

	test('widening an existing link past the week, or ticking more places in a wide one, keeps what it had and waits', () => {
		expect(settleScope(week, year, { now })).toEqual({ scope: week, pending: year });
		const narrow = { ...year, places: ['5'] };
		expect(settleScope(narrow, year, { now })).toEqual({ scope: narrow, pending: year });
		// More places within the week is small: no question.
		expect(settleScope({ ...week, places: ['5'] }, week, { now })).toEqual({ scope: week });
	});

	test('what it would bring says how far, how many and what it costs', () => {
		expect(reachOf(year)).toBe('the past year');
		expect(reachOf(cleanScope({ span: 'all' }, { now }))).toBe('everything');
		expect(reachOf({ from: '2025-01-01T00:00:00.000Z', to: '2025-03-01T00:00:00.000Z' })).toBe('Jan 1, 2025 to Mar 1, 2025');
		const cost = costOf('raindrop', { items: 4000, pictures: 3200 });
		expect(cost.dollars).toBeGreaterThan(0);
		expect(cost.seconds).toBeGreaterThan(0);
		expect(costOf('raindrop', { items: 8000, pictures: 6400 }).dollars).toBeCloseTo(cost.dollars * 2, 5);
	});

	test('the estimate counts only the chosen span where it was counted', () => {
		const link: SourceLink = { source: 'raindrop', scope: week, linked: '', count: { items: 12, pictures: 10 } };
		const estimate = estimateFor({ raindrop: link }, { raindrop: { items: 61_000, pictures: 48_000 } });
		expect(estimate.items).toBe(12);
		expect(estimateFor({ raindrop: { ...link, count: undefined } }, { raindrop: { items: 61_000, pictures: 48_000 } }).items).toBe(61_000);
	});

	test('Raindrop counts a span by searching each chosen collection by date', async () => {
		const asked: URL[] = [];
		const service = (url: URL) => {
			asked.push(url);
			if (url.pathname.endsWith('/collections')) return Response.json({ items: [{ _id: 5, title: 'Reading', public: true, count: 500 }, { _id: 6, title: 'Kitchens', public: true, count: 90 }] });
			if (url.pathname.endsWith('/collections/childrens')) return Response.json({ items: [] });
			return Response.json({ count: url.pathname.endsWith('/5') ? 40 : 3, items: [] });
		};
		const link: SourceLink = { source: 'raindrop', account: 'me', auth: { token: 't', expires: now.getTime() + 30 * 86_400_000 }, scope: week, linked: now.toISOString() };
		expect(await raindrop.count!(context(link, service), year)).toEqual({ items: 43, pictures: 34, approximate: false });
		expect(asked.find((url) => url.pathname.endsWith('/raindrops/5'))?.searchParams.get('search')).toBe('created:>2025-11-30');
		expect(await raindrop.count!(context(link, service), {})).toBeNull();
	});

	test('Readwise counts what changed since the start on each shelf, and books with highlights', async () => {
		const asked: URL[] = [];
		const service = (url: URL) => (asked.push(url), Response.json({ count: url.pathname.includes('/v2/books/') ? 7 : 10 }));
		const link: SourceLink = { source: 'readwise', token: 'token', scope: week, linked: now.toISOString() };
		expect(await readwise.count!(context(link, service), year)).toEqual({ items: 47, pictures: 28, approximate: true });
		expect(asked.every((url) => (url.searchParams.get('updatedAfter') ?? url.searchParams.get('updated__gt')) === year.from)).toBe(true);
	});
});
