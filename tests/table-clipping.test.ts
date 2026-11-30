import { describe, expect, test } from 'bun:test';
import { CLIP_MARK, CLIP_MAX_TEXT, canClip, clipPage, clipScript, clipUrl, clippingOf, clippingSize, clippingSrc, isClipping, pngSize, reclipped, selectedPassage, wordRange, useClipContext, clipContext, useClippingPictures, wordsAround } from '../src/lib/table-clipping';
import { cleanBlock, type Block } from '../src/lib/tables';
import { blockProps } from '../src/lib/table-block-props';
import { cachedClipping, clipping, clippingKey, clippingRequest, clippingTarget } from '../src/lib/server/clipping';
import { ScreenshotError } from '../src/lib/server/screenshot';

const quote: Block = { kind: 'quote', url: '/2026/11/06/changelog/#:~:text=Likes%20and%20reposts', title: 'Changelog', excerpt: 'Likes and reposts of Bluesky/Mastodon posts now show saved cards with the author, text, timestamp, and images.' };

/** A PNG header of a given size: all `pngSize` and the store read. */
function png(width: number, height: number): ArrayBuffer {
	const bytes = new Uint8Array(33);
	bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
	new DataView(bytes.buffer).setUint32(16, width);
	new DataView(bytes.buffer).setUint32(20, height);
	return bytes.buffer;
}

/** An R2 bucket that keeps what it is given, as far as clippings use one. */
function bucket() {
	const kept = new Map<string, { body: ArrayBuffer; customMetadata?: Record<string, string> }>();
	return {
		kept,
		head: async (key: string) => { const found = kept.get(key); return found ? { size: found.body.byteLength, customMetadata: found.customMetadata } : null; },
		put: async (key: string, body: ArrayBuffer, options?: { customMetadata?: Record<string, string> }) => void kept.set(key, { body, customMetadata: options?.customMetadata })
	};
}

describe('clippings', () => {
	test('a quote with words can be clipped; pictures and other kinds cannot', () => {
		expect(canClip(quote)).toBe(true);
		expect(canClip({ ...quote, excerpt: '  ' })).toBe(false);
		expect(canClip({ kind: 'post', excerpt: 'Words' })).toBe(false);
		expect(isClipping(quote)).toBe(false);
		expect(isClipping({ ...quote, form: 'clip' })).toBe(true);
	});

	test('a saved block keeps its clip form only as a quote', () => {
		expect(cleanBlock({ ...quote, form: 'clip' })?.form).toBe('clip');
		expect(cleanBlock({ ...quote, kind: 'link', form: 'clip' })?.form).toBeUndefined();
		expect(blockProps({ ...quote, form: 'clip' }).form).toBe('clip');
	});

	test('a clipping is asked for by its page and its words, without the passage in the address', () => {
		expect(clipPage(quote.url)).toBe('/2026/11/06/changelog/');
		const src = new URL(clippingSrc(quote), 'https://caseyagollan.com');
		expect(src.pathname).toBe('/api/tables/clip');
		expect(src.searchParams.get('url')).toBe('/2026/11/06/changelog/');
		expect(src.searchParams.get('text')).toBe(quote.excerpt!);
		expect(new URL(clippingSrc({ url: quote.url, excerpt: 'x'.repeat(900) }), 'https://caseyagollan.com').searchParams.get('text')).toHaveLength(CLIP_MAX_TEXT);
	});

	test('stories stand their own pictures in', () => {
		useClippingPictures((block) => (block.excerpt === 'Here' ? '/here.png' : undefined));
		expect(clippingSrc({ url: '/a/', excerpt: 'Here' })).toBe('/here.png');
		expect(clippingSrc({ url: '/a/', excerpt: 'There' })).toStartWith('/api/tables/clip?');
		useClippingPictures(undefined);
	});

	test('links back to exactly the words: whole when short, by first and last words when long', () => {
		expect(clipUrl('/post/#:~:text=old', 'stand by that assessment.')).toBe('/post/#:~:text=stand%20by%20that%20assessment.');
		expect(clipUrl('https://example.com/a?b=1', 'I am on the record as saying “artificial intelligence” is a failed technology, and I stand by that assessment.')).toBe(
			'https://example.com/a?b=1#:~:text=I%20am%20on%20the%20record,I%20stand%20by%20that%20assessment.'
		);
		// A dash would end a text directive's part.
		expect(clipUrl('/post/', 'well-known words')).toBe('/post/#:~:text=well%2Dknown%20words');
	});

	test('selected words are a passage only when they are the quote’s own', () => {
		expect(selectedPassage('  reposts of\n Bluesky/Mastodon ', quote.excerpt!)).toBe('reposts of Bluesky/Mastodon');
		expect(selectedPassage('images. Changelog', quote.excerpt!)).toBeNull();
		expect(selectedPassage('L', quote.excerpt!)).toBeNull();
	});

	test('the clipping of a selection is a quote of those words from the same page', () => {
		expect(clippingOf(quote, 'saved cards with the author')).toEqual({ kind: 'quote', url: '/2026/11/06/changelog/#:~:text=saved%20cards%20with%20the%20author', title: 'Changelog', excerpt: 'saved cards with the author', form: 'clip' });
	});

	test('sized by its words until its picture arrives', () => {
		expect(clippingSize('Two words').w).toBeLessThan(clippingSize(quote.excerpt!).w);
		expect(clippingSize(quote.excerpt!)).toEqual({ w: 300, h: 80 });
	});

	test('reads a PNG’s size', () => {
		expect(pngSize(png(868, 216))).toEqual({ width: 868, height: 216 });
		expect(pngSize(new Uint8Array([1, 2, 3]))).toBeNull();
	});

	test('the page script carries the words and names the box it leaves', () => {
		const script = clipScript('“quoted” </script> words');
		expect(script).toContain(JSON.stringify(CLIP_MARK));
		expect(script).toContain('"“quoted” \\u003c/script> words"');
		expect(script).not.toContain('</script>');
		expect(() => new Function(script)).not.toThrow();
	});
});

describe('taking a clipping', () => {
	test('site paths are photographed on production; private and odd addresses are refused', () => {
		expect(clippingTarget('/2026/11/06/changelog/#:~:text=a', ' some\n words ')).toEqual({ page: 'https://caseyagollan.com/2026/11/06/changelog/', text: 'some words' });
		expect(clippingTarget('https://example.com/a#b', 'some words')?.page).toBe('https://example.com/a');
		expect(clippingTarget('http://localhost:8787/a', 'some words')).toBeNull();
		expect(clippingTarget('//evil.example/a', 'some words')?.page ?? null).not.toBe('https://caseyagollan.com//evil.example/a');
		expect(clippingTarget('javascript:alert(1)', 'some words')).toBeNull();
		expect(clippingTarget('/a/', 'x')).toBeNull();
	});

	test('asks the browser for the box the script leaves, at a phone’s width, on a clear ground', () => {
		const request = clippingRequest('https://example.com/a', 'some words');
		expect(request.selector).toBe(`#${CLIP_MARK}`);
		expect(request.waitForSelector.selector).toBe(`#${CLIP_MARK}`);
		expect(request.viewport).toMatchObject({ width: 480, deviceScaleFactor: 2 });
		expect(request.screenshotOptions).toEqual({ type: 'png', omitBackground: true });
		expect(request.addScriptTag[0].content).toContain('"some words"');
		// The script is sent as it will run: built the way the Worker's bundle builds it.
		expect(() => new Function(request.addScriptTag[0].content)).not.toThrow();
	});

	test('keeps a capture with its size, and serves it from then on', async () => {
		const SCREENSHOTS = bucket();
		const env = { SCREENSHOTS: SCREENSHOTS as unknown as R2Bucket, CLOUDFLARE_ACCOUNT_ID: 'acct', CLOUDFLARE_API_TOKEN: 'token' };
		let calls = 0;
		const fetcher = (async (_url: string, init: RequestInit) => {
			calls++;
			expect(JSON.parse(String(init.body)).url).toBe('https://example.com/a');
			return new Response(png(868, 216), { headers: { 'content-type': 'image/png' } });
		}) as unknown as typeof fetch;
		const first = await clipping(env, 'https://example.com/a', 'some words', { fetcher });
		expect(first).toMatchObject({ width: 868, height: 216, cached: false, key: await clippingKey('https://example.com/a', 'some words') });
		expect(await cachedClipping(env, 'https://example.com/a', 'some words')).toMatchObject({ width: 868, cached: true });
		expect((await clipping(env, 'https://example.com/a', 'some words', { fetcher })).cached).toBe(true);
		expect(calls).toBe(1);
		// Other words on the same page are another clipping.
		expect(await cachedClipping(env, 'https://example.com/a', 'other words')).toBeNull();
	});

	test('words that aren’t on the page are an error, after one more try', async () => {
		const env = { SCREENSHOTS: bucket() as unknown as R2Bucket, CLOUDFLARE_ACCOUNT_ID: 'acct', CLOUDFLARE_API_TOKEN: 'token' };
		const waits: string[] = [];
		const fetcher = (async (_url: string, init: RequestInit) => {
			waits.push(JSON.parse(String(init.body)).gotoOptions.waitUntil);
			return new Response('{"success":false}', { status: 422 });
		}) as unknown as typeof fetch;
		await expect(clipping(env, 'https://example.com/a', 'missing words', { fetcher })).rejects.toBeInstanceOf(ScreenshotError);
		expect(waits).toEqual(['networkidle2', 'load']);
	});

	test('says so where there is no browser to ask', async () => {
		await expect(clipping({ SCREENSHOTS: bucket() as unknown as R2Bucket }, 'https://example.com/a', 'some words')).rejects.toThrow('Browser Rendering');
	});
});

describe('changing a clipping\'s words', () => {
	const page = ['First paragraph of the page.', 'The second one holds the  words wanted, and some more.', 'A third follows.', 'And a fourth.'];

	test('the words are offered with the paragraph on either side', () => {
		expect(wordsAround(page, 'holds the words wanted')).toEqual(['First paragraph of the page.', 'The second one holds the words wanted, and some more.', 'A third follows.']);
		expect(wordsAround(page, 'First paragraph')).toEqual(page.slice(0, 2).map((text) => text.replace(/\s+/g, ' ')));
	});

	test('words the page does not hold are offered alone', () => {
		expect(wordsAround(page, 'nowhere to be found')).toEqual(['nowhere to be found']);
		expect(wordsAround([], ' some  words ')).toEqual(['some words']);
	});

	test('a passage is found among a page\'s words by its first and last', () => {
		const words = 'The second one holds the words wanted, and some more.'.split(' ');
		expect(wordRange(words, 'holds the  words wanted,')).toEqual([3, 6]);
		expect(wordRange(words, 'The')).toEqual([0, 0]);
		expect(wordRange(words, 'more.')).toEqual([9, 9]);
		expect(wordRange(words, 'olds the wor')).toEqual([3, 5]);
		expect(wordRange(words, 'not there')).toEqual([0, 9]);
	});

	test('the page is read at its own address, without the passage', async () => {
		const asked: string[] = [];
		useClipContext(async (block) => { asked.push(block.url); return page; });
		expect(await clipContext({ kind: 'quote', url: 'https://example.com/a#:~:text=A%20third', excerpt: 'A third follows.' })).toEqual(page.slice(1).map((text) => text.replace(/\s+/g, ' ')));
		expect(asked).toEqual(['https://example.com/a']);
		useClipContext(async () => { throw new Error('down'); });
		expect(await clipContext({ kind: 'quote', url: '/a/', excerpt: 'A third follows.' })).toEqual(['A third follows.']);
		useClipContext(undefined);
	});

	test('new words keep the block and move its link and picture to them', () => {
		const block = { kind: 'quote' as const, url: '/a/#:~:text=old', title: 'A', excerpt: 'old', form: 'clip' as const };
		const next = reclipped(block, 'the words wanted, and some more');
		expect(next).toMatchObject({ kind: 'quote', title: 'A', form: 'clip', excerpt: 'the words wanted, and some more' });
		expect(next.url).toBe('/a/#:~:text=the%20words%20wanted%2C%20and%20some%20more');
		expect(clippingSrc(next)).toContain(encodeURIComponent('the words wanted, and some more'));
	});
});
