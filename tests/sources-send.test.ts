import { describe, expect, test } from 'bun:test';
import { addressForms, cleanItems, createArenaChannel, destinations, RAINDROP_UNSORTED, sendItems, type SendItem } from '../src/lib/server/sources/send';
import { addressesToCheck, canKeep, sendChoice, sendItems as itemsOf, sendMenu, sendSummary, webAddress } from '../src/lib/table-send';
import { contextItems } from '../src/lib/table-menus';
import type { SourceLink } from '../src/lib/source-links';
import { document, memoryIndex } from './helpers/sources';

type Seen = { url: string; body: Record<string, unknown>; auth: string | null };
function service(seen: Seen[], status = 200) {
	return (async (url: string, init?: RequestInit) => {
		seen.push({ url, body: JSON.parse(String(init?.body ?? '{}')), auth: new Headers(init?.headers).get('authorization') });
		return status === 200 ? Response.json({ ok: true }) : new Response('no', { status });
	}) as typeof fetch;
}
const link = (source: SourceLink['source'], extra: Partial<SourceLink> = {}): SourceLink => ({ source, scope: {}, linked: '2026-11-30', ...extra });
const context = (given: SourceLink, fetcher: typeof fetch) => ({ env: {}, link: given, fetcher, now: () => Date.now(), saveAuth: () => {} });
const page: SendItem = { url: 'https://example.com/a', title: 'A page', text: 'Words from it' };
const note: SendItem = { text: 'Only words' };

describe('sending to your places', () => {
	test('offers what is linked, with the places last surveyed; Raindrop always has Unsorted', () => {
		const found = destinations(
			{ arena: link('arena', { auth: { token: 't' } }), raindrop: link('raindrop', { auth: { token: 't' } }), readwise: link('readwise', { token: 'r' }), bluesky: link('bluesky', { auth: { id: 'did' } }) },
			{ arena: { items: 1, pictures: 0, places: [{ id: 'mood', name: 'Mood' }] }, raindrop: { items: 1, pictures: 0, places: [{ id: '12', name: 'Reading' }] } }
		);
		expect(found.map((one) => one.source)).toEqual(['arena', 'raindrop', 'readwise']);
		expect(found[0].places).toEqual([{ id: 'mood', name: 'Mood' }]);
		expect(found[1].places.map((place) => place.id)).toEqual([RAINDROP_UNSORTED, '12']);
		expect(found[2].places.map((place) => place.id)).toEqual(['reader', 'highlights']);
		// A source linked but not signed in to sends nowhere.
		expect(destinations({ arena: link('arena') }, {})).toEqual([]);
	});

	test('takes only web addresses and words from a browser, and no more than a send holds', () => {
		expect(cleanItems([{ url: 'javascript:alert(1)', title: 'x' }, { url: 'https://example.com/', text: '  hi ' }, {}, 'nope'])).toEqual([{ url: 'https://example.com/', text: 'hi' }]);
		expect(cleanItems(Array.from({ length: 100 }, () => note)).length).toBe(40);
	});

	test('Are.na gets a block in the channel, from the page or the words, with the person’s own sign-in', async () => {
		const seen: Seen[] = [];
		const result = await sendItems(context(link('arena', { auth: { token: 'arena-token' } }), service(seen)), 'arena', 'mood', [page, note]);
		expect(result).toMatchObject({ sent: 2, skipped: 0, failed: 0, urls: ['https://example.com/a'] });
		expect(seen[0]).toEqual({ url: 'https://api.are.na/v3/blocks', auth: 'Bearer arena-token', body: { value: 'https://example.com/a', channel_ids: ['mood'], title: 'A page', description: 'Words from it' } });
		expect(seen[1].body).toEqual({ value: 'Only words', channel_ids: ['mood'] });
	});

	test('Raindrop gets bookmarks in the collection; words alone are skipped', async () => {
		const seen: Seen[] = [];
		const result = await sendItems(context(link('raindrop', { auth: { token: 'rd', expires: Date.now() + 7 * 86_400_000 } }), service(seen)), 'raindrop', '12', [page, note]);
		expect(result).toMatchObject({ sent: 1, skipped: 1 });
		expect(seen).toHaveLength(1);
		expect(seen[0].url).toBe('https://api.raindrop.io/rest/v1/raindrop');
		expect(seen[0].body).toMatchObject({ link: 'https://example.com/a', collection: { $id: 12 }, title: 'A page', note: 'Words from it' });
	});

	test('Readwise: pages go to Reader, words become highlights', async () => {
		const seen: Seen[] = [];
		const readwise = link('readwise', { token: 'rw' });
		await sendItems(context(readwise, service(seen)), 'readwise', 'reader', [page, note]);
		await sendItems(context(readwise, service(seen)), 'readwise', 'highlights', [page, note]);
		expect(seen.map((one) => one.url)).toEqual(['https://readwise.io/api/v3/save/', 'https://readwise.io/api/v2/highlights/', 'https://readwise.io/api/v2/highlights/']);
		expect(seen[0]).toMatchObject({ auth: 'Token rw', body: { url: 'https://example.com/a', location: 'later', title: 'A page' } });
		expect(seen[1].body).toEqual({ highlights: [{ text: 'Words from it', title: 'A page', source_type: 'sandtable', category: 'articles', source_url: 'https://example.com/a' }] });
		expect(seen[2].body).toMatchObject({ highlights: [{ text: 'Only words', title: 'From Sandtable' }] });
	});

	test('a sign-in that can’t write stops the send and asks to connect again', async () => {
		const seen: Seen[] = [];
		const result = await sendItems(context(link('arena', { auth: { token: 'read-only' } }), service(seen, 403)), 'arena', 'mood', [page, note]);
		expect(seen).toHaveLength(1);
		expect(result).toMatchObject({ sent: 0, failed: 2, reconnect: true });
		expect(result.error).toContain('Connect Are.na again');
	});

	test('refuses places that aren’t places', async () => {
		const seen: Seen[] = [];
		expect((await sendItems(context(link('raindrop', { auth: { token: 't' } }), service(seen)), 'raindrop', '../user', [page])).error).toBeTruthy();
		expect((await sendItems(context(link('readwise', { token: 't' }), service(seen)), 'readwise', 'archive', [page])).error).toBeTruthy();
		expect(seen).toHaveLength(0);
	});
});

describe('what isn’t in your places', () => {
	test('an address is found however it is written there', () => {
		expect(addressForms('https://www.example.com/a/#top')).toContain('http://example.com/a');
		expect(addressForms('https://example.com/a')).toContain('https://www.example.com/a/');
		const index = memoryIndex();
		index.upsert([document({ id: 'a', source: 'raindrop', kind: 'link', title: 'A', url: 'https://example.com/a/' }), document({ id: 'b', source: 'arena', kind: 'link', title: 'B', url: 'https://other.example/b', openUrl: 'https://www.are.na/block/9' })]);
		const found = index.whereAre([...addressForms('https://example.com/a'), 'https://www.are.na/block/9', 'https://nowhere.example/']);
		expect(found.map((row) => [row.address, row.source])).toEqual([['https://example.com/a/', 'raindrop'], ['https://www.are.na/block/9', 'arena']]);
		expect(found[1].open).toBe('https://www.are.na/block/9');
	});

	test('only pages on the web that didn’t come from a place are asked about', () => {
		const origin = 'https://sandtable.place';
		expect(addressesToCheck([
			{ kind: 'link', url: 'https://example.com/a', title: 'A' },
			{ kind: 'link', url: 'https://example.com/a', title: 'A again' },
			{ kind: 'raindrop', url: 'https://example.com/b', title: 'B', ref: 'raindrop:4' },
			{ kind: 'link', url: '/tables/x', title: 'Here' },
			{ kind: 'link', url: 'https://sandtable.place/tables/y', title: 'Here too' }
		], origin)).toEqual(['https://example.com/a']);
		expect(webAddress('mailto:a@b.c', origin)).toBeUndefined();
	});
});

describe('the Send to menu', () => {
	const found = [
		{ source: 'arena' as const, name: 'Are.na', places: [{ id: 'mood', name: 'Mood' }] },
		{ source: 'raindrop' as const, name: 'Raindrop', places: [{ id: '-1', name: 'Unsorted' }] },
		{ source: 'readwise' as const, name: 'Readwise', places: [{ id: 'reader', name: 'Reader (Later)' }, { id: 'highlights', name: 'Readwise highlights' }] }
	];

	test('selected blocks are sent by their address and quoted words; stickies by their words', () => {
		const items = itemsOf([
			{ block: { kind: 'quote', url: 'https://example.com/q', title: 'Q', excerpt: 'A quote' } },
			{ block: { kind: 'link', url: 'https://example.com/l', title: 'L', excerpt: 'A blurb, not a quote' } },
			{ words: 'A sticky' },
			{ words: '  ' }
		], 'https://sandtable.place');
		expect(items).toEqual([{ url: 'https://example.com/q', title: 'Q', text: 'A quote' }, { url: 'https://example.com/l', title: 'L' }, { text: 'A sticky' }]);
	});

	test('offers only the places that can keep something selected', () => {
		const words = sendMenu(found, [{ text: 'A sticky' }]);
		expect(words.map((item) => item.value)).toEqual(['arena', 'readwise:highlights']);
		const page = sendMenu(found, [{ url: 'https://example.com/' }]);
		expect(page.map((item) => item.value)).toEqual(['arena', 'raindrop:-1', 'readwise:reader']);
		expect(page[0].items?.map((one) => one.value)).toEqual(['arena:+new', 'arena:mood']);
		expect(page[1]).toMatchObject({ detail: 'Unsorted' });
		expect(page[1].items).toBeUndefined();
		expect(canKeep('raindrop', '-1', { text: 'x' })).toBe(false);
		expect(sendChoice('raindrop:-1')).toEqual({ source: 'raindrop', place: '-1' });
		expect(sendChoice('mastodon:x')).toBeNull();
	});

	test('for one page, shows where it is kept already, and opens it there', () => {
		const here = [
			{ source: 'arena', places: ['Mood'], open: 'https://www.are.na/block/9' },
			{ source: 'raindrop', places: ['Reading', 'Design'], open: 'https://app.raindrop.io/my/5/item/7' },
			{ source: 'readwise', places: [], open: 'https://read.readwise.io/read/abc' }
		];
		const menu = sendMenu(found, [{ url: 'https://example.com/' }], here);
		expect(menu[0]).toMatchObject({ checked: true, detail: 'Mood' });
		expect(menu[0].items?.map((one) => [one.value, !!one.checked])).toEqual([['open:https://www.are.na/block/9', false], ['arena:+new', false], ['arena:mood', true]]);
		expect(menu[1]).toMatchObject({ value: 'open:https://app.raindrop.io/my/5/item/7', checked: true, detail: 'Reading, Design', outlink: true });
		expect(menu[2]).toMatchObject({ value: 'open:https://read.readwise.io/read/abc', checked: true, detail: 'Saved', outlink: true });
		expect(sendMenu(found, [{ url: 'https://example.com/' }], [{ source: 'raindrop', places: [] }])[1]).toMatchObject({ value: 'raindrop:-1', checked: true, detail: 'Saved' });
	});

	test('the right-click menu has Send to for a selection, and the marking switch', () => {
		const items = contextItems({ selection: [{ id: 'a' }], tool: 'select', canUndo: false, canRedo: false, send: sendMenu(found, [{ url: 'https://example.com/' }], [{ source: 'arena', places: ['Mood'] }]), unplaced: false });
		const send = items.find((item) => item.value === 'send');
		expect(send?.items?.map((item) => item.value)).toEqual(['send:arena', 'send:raindrop:-1', 'send:readwise:reader']);
		expect(send?.items?.[0].items?.map((item) => [item.value, !!item.checked])).toEqual([['send:arena:+new', false], ['send:arena:mood', true]]);
		expect(items.find((item) => item.value === 'unplaced')?.checked).toBe(false);
		expect(contextItems({ selection: [], tool: 'select', canUndo: false, canRedo: false, send: [] }).some((item) => item.value === 'send')).toBe(false);
	});

	test('says how a send went', () => {
		expect(sendSummary({ sent: 2, skipped: 1, failed: 0, urls: [] }, 'Mood on Are.na')).toBe('Sent 2 to Mood on Are.na. 1 couldn’t go there.');
		expect(sendSummary({ sent: 0, skipped: 0, failed: 1, urls: [], error: 'Nope.' }, 'x')).toBe('Nope.');
	});
});

describe('a new Are.na channel from the menu', () => {
	test('Are.na always offers New channel first, even with no channels yet', () => {
		const menu = sendMenu([{ source: 'arena', name: 'Are.na', places: [] }], [{ url: 'https://example.com/' }]);
		expect(menu[0].items?.map((item) => [item.value, item.label])).toEqual([['arena:+new', 'New channel…']]);
	});

	test('makes a channel anyone can see and only they add to, with their own sign-in', async () => {
		const seen: Seen[] = [];
		const fetcher = (async (url: string, init?: RequestInit) => {
			seen.push({ url, body: JSON.parse(String(init?.body ?? '{}')), auth: new Headers(init?.headers).get('authorization') });
			return Response.json({ id: 99, slug: 'reading-group-abc', title: 'Reading group' });
		}) as typeof fetch;
		expect(await createArenaChannel(fetcher, 'arena-token', '  Reading   group ')).toEqual({ place: { id: 'reading-group-abc', name: 'Reading group' } });
		expect(seen).toEqual([{ url: 'https://api.are.na/v3/channels', auth: 'Bearer arena-token', body: { title: 'Reading group', visibility: 'closed' } }]);
	});

	test('a read-only sign-in is asked to connect again; no name makes nothing', async () => {
		const seen: Seen[] = [];
		expect(await createArenaChannel(service(seen, 403), 't', 'X')).toMatchObject({ reconnect: true });
		expect((await createArenaChannel(service(seen, 200), 't', '   ')).error).toBe('Give the channel a name.');
		expect(seen).toHaveLength(1);
	});
});
