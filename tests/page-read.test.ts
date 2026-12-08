import { describe, expect, test } from 'bun:test';
import { fillThin } from '../src/lib/server/sources/sync';
import { readPageText, renderedPage } from '../src/lib/server/sources/page';
import { document, memoryIndex } from './helpers/sources';

const article = (words: string) => `<!doctype html><html><head><title>A page</title><meta property="og:image" content="https://example.com/og.jpg"></head><body><article><h1>A page</h1><p>${words}</p></article></body></html>`;
const html = (body: string, status = 200) => async () => new Response(body, { status, headers: { 'content-type': 'text/html' } });
const LONG = 'The page says a good deal about marmalade and the oranges it is made from. '.repeat(8);

describe('reading a thin link’s page', () => {
	test('a page our own fetch reads well never asks the browser', async () => {
		let rendered = 0;
		const page = await readPageText('https://example.com/a', html(article(LONG)), async () => { rendered++; return null; });
		expect(page?.text).toContain('marmalade');
		expect(page?.image).toBe('https://example.com/og.jpg');
		expect(rendered).toBe(0);
	});

	test('a page that refuses us, or shows nothing without scripts, is read from Cloudflare’s browser', async () => {
		const render = async (address: string) => ({ html: article(LONG), url: address });
		expect((await readPageText('https://example.com/a', html('Forbidden', 403), render))?.text).toContain('marmalade');
		expect((await readPageText('https://example.com/a', html('<html><body><div id="app"></div></body></html>'), render))?.text).toContain('marmalade');
		expect((await readPageText('https://example.com/a', async () => { throw new Error('reset'); }, render))?.text).toContain('marmalade');
	});

	test('a challenge page from the browser is not kept as the page', async () => {
		const page = await readPageText('https://example.com/a', html('Forbidden', 403), async (address) => ({ html: '<html><body><p>Checking your browser…</p></body></html>', url: address }));
		expect(page).toBeNull();
	});

	test('without a Cloudflare account and token there is no browser to ask; with them, only public addresses go to it', async () => {
		expect(renderedPage({})).toBeUndefined();
		const asked: string[] = [];
		const render = renderedPage({ CLOUDFLARE_ACCOUNT_ID: 'acct', CLOUDFLARE_API_TOKEN: 'token' }, (async (input: RequestInfo | URL, init?: RequestInit) => {
			asked.push(`${input} ${JSON.parse(String(init?.body)).url}`);
			return Response.json({ success: true, result: article(LONG) });
		}) as typeof fetch)!;
		expect(await render('https://localhost/secret')).toBeNull();
		expect((await render('https://example.com/a'))?.html).toContain('marmalade');
		expect(asked).toEqual(['https://api.cloudflare.com/client/v4/accounts/acct/browser-rendering/content https://example.com/a']);
	});
});

describe('filling thin links', () => {
	test('several pages are read at once, each marked as tried before any is read', async () => {
		const index = memoryIndex();
		index.upsert(Array.from({ length: 9 }, (_, i) => document({ id: `t${i}`, source: 'raindrop', url: `https://example.com/${i}` })), '2026-11-27T12:00:00.000Z');
		let open = 0, most = 0, leftWhileReading = -1;
		const read = async () => {
			if (leftWhileReading < 0) leftWhileReading = index.thin(20).length;
			open++; most = Math.max(most, open);
			await new Promise((done) => setTimeout(done, 20));
			open--;
			return { text: LONG };
		};
		const began = Date.now();
		expect(await fillThin(index, read, 9, undefined, 3)).toEqual({ read: 9, filled: 9 });
		expect(most).toBe(3);
		expect(leftWhileReading).toBe(0);
		// Three rounds of 20 ms, not nine.
		expect(Date.now() - began).toBeLessThan(150);
	});
});
