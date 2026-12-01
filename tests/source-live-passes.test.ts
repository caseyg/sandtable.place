import { describe, expect, test } from 'bun:test';
import { arena } from '../src/lib/server/sources/plugins/arena';
import { raindrop } from '../src/lib/server/sources/plugins/raindrop';
import { readwise } from '../src/lib/server/sources/plugins/readwise';
import type { SyncContext, SyncStep } from '../src/lib/server/sources/types';

// Live mode asks every few seconds, so a pass after the first must cost a request or two when little is new.
const NOW = new Date('2026-12-01T21:12:00Z');
const SINCE = '2026-12-01T21:11:00.000Z';
const FULL = '2026-11-30T12:00:00.000Z';

function context(source: 'arena' | 'raindrop' | 'readwise', answer: (url: string) => unknown, asked: string[]): SyncContext {
	const fetcher = (async (input: RequestInfo | URL) => {
		const url = String(input);
		asked.push(url);
		const body = answer(url);
		return body === undefined ? new Response('no', { status: 404 }) : Response.json(body);
	}) as typeof fetch;
	const link = source === 'readwise'
		? { source, token: 't', scope: {}, linked: '' }
		: { source, account: 'someone', auth: { token: 't', expires: NOW.getTime() + 7 * 86_400_000 }, scope: {}, linked: '' };
	return { env: {}, link, fetcher, now: () => NOW, markdown: (html: string) => html } as unknown as SyncContext;
}

async function pass(plugin: { sync: (c: SyncContext, s: Record<string, unknown>) => Promise<SyncStep> }, ctx: SyncContext, state: Record<string, unknown>) {
	const steps: SyncStep[] = [];
	let cursor: unknown;
	for (let i = 0; i < 20; i++) {
		const step = await plugin.sync(ctx, { ...state, cursor });
		steps.push(step);
		if (step.done) break;
		cursor = step.cursor;
	}
	return steps;
}

describe('a pass after the first reads only what changed', () => {
	const channel = (slug: string, updated: string) => ({ id: slug.length, type: 'Channel', slug, title: slug, visibility: 'public', state: 'available', updated_at: updated, owner: { slug: 'someone' } });
	const block = (id: number) => ({ id, type: 'Link', title: `Block ${id}`, visibility: 'public', state: 'available', created_at: '2026-12-01T21:11:30Z', source: { url: `https://example.com/${id}` } });

	test('Are.na: only the channels changed since the last pass, and nothing is taken as gone', async () => {
		const asked: string[] = [];
		const ctx = context('arena', (url) => {
			if (url.includes('/users/someone/contents')) return { data: [channel('calm', '2026-12-01T21:10:38Z'), channel('kettles', '2026-10-01T00:00:00Z')], meta: { has_more_pages: false } };
			if (url.includes('/channels/calm/contents')) return { data: [block(1)], meta: { has_more_pages: false } };
			if (url.includes('/channels/kettles/contents')) return { data: [block(2)], meta: { has_more_pages: false } };
		}, asked);
		const steps = await pass(arena, ctx, { since: SINCE, full: FULL });
		expect(steps.flatMap((step) => step.documents.map((record) => record.document.id))).toEqual(['1']);
		expect(asked.some((url) => url.includes('/channels/kettles'))).toBe(false);
		expect(steps.at(-1)?.complete).toBeFalsy();
	});

	test('Are.na: nothing changed is one request', async () => {
		const asked: string[] = [];
		const ctx = context('arena', (url) => (url.includes('/users/someone/contents') ? { data: [channel('kettles', '2026-10-01T00:00:00Z')], meta: { has_more_pages: true } } : undefined), asked);
		const steps = await pass(arena, ctx, { since: SINCE, full: FULL });
		expect(asked).toHaveLength(1);
		expect(steps).toHaveLength(1);
		expect(steps[0]).toMatchObject({ done: true, documents: [] });
		expect(steps[0].complete).toBeFalsy();
	});

	test('Are.na: a whole pass still reads every channel and can say what has gone', async () => {
		const asked: string[] = [];
		const ctx = context('arena', (url) => {
			if (url.includes('/users/someone/contents')) return { data: [channel('calm', '2026-12-01T21:10:38Z'), channel('kettles', '2026-10-01T00:00:00Z')], meta: { has_more_pages: false } };
			if (url.includes('/contents')) return { data: [block(url.includes('calm') ? 1 : 2)], meta: { has_more_pages: false } };
		}, asked);
		const steps = await pass(arena, ctx, { since: SINCE, full: '2026-11-01T00:00:00.000Z' });
		expect(steps.flatMap((step) => step.documents.map((record) => record.document.id)).sort()).toEqual(['1', '2']);
		expect(steps.at(-1)?.complete).toBe(true);
	});

	test('Raindrop: only the collections changed since the last pass, listed once', async () => {
		const asked: string[] = [];
		const ctx = context('raindrop', (url) => {
			if (url.endsWith('/collections')) return { items: [{ _id: 1, title: 'Talks', public: true, lastUpdate: '2026-12-01T21:11:40Z' }, { _id: 2, title: 'Old', public: true, lastUpdate: '2026-09-01T00:00:00Z' }] };
			if (url.endsWith('/collections/childrens')) return { items: [] };
			if (url.includes('/raindrops/1')) return { items: [{ _id: 10, link: 'https://example.com/a', title: 'A', collection: { $id: 1 } }] };
			if (url.includes('/raindrops/2')) return { items: [{ _id: 20, link: 'https://example.com/b', title: 'B', collection: { $id: 2 } }] };
		}, asked);
		const steps = await pass(raindrop, ctx, { since: SINCE, full: FULL });
		expect(steps.flatMap((step) => step.documents.map((record) => record.document.id))).toEqual(['10']);
		expect(asked.filter((url) => url.endsWith('/collections'))).toHaveLength(1);
		expect(asked.some((url) => url.includes('/raindrops/2'))).toBe(false);
		expect(steps.at(-1)?.complete).toBeFalsy();
	});

	test('Readwise: what changed on every shelf in one list, then the export', async () => {
		const asked: string[] = [];
		const ctx = context('readwise', (url) => {
			if (url.includes('/v3/list/')) return { results: [
				{ id: 'd1', title: 'Saved just now', url: 'https://example.com/d1', location: 'new', category: 'article', updated_at: '2026-12-01T21:11:30Z' },
				{ id: 'f1', title: 'A feed item', url: 'https://example.com/f1', location: 'feed', category: 'article' },
				{ id: 'h1', parent_id: 'd1', category: 'highlight', content: 'A line worth keeping', created_at: '2026-12-01T21:11:31Z' }
			], nextPageCursor: null };
			if (url.includes('/v2/export/')) return { results: [], nextPageCursor: null };
		}, asked);
		const steps = await pass(readwise, ctx, { since: SINCE, full: FULL });
		expect(asked).toHaveLength(2);
		expect(asked[0]).toContain('updatedAfter=');
		expect(asked[0]).not.toContain('location=');
		expect(steps.flatMap((step) => step.documents.map((record) => record.document.id))).toEqual(['d1']);
		expect(steps.flatMap((step) => step.highlights ?? []).map((highlight) => highlight.id)).toEqual(['h1']);
	});
});
