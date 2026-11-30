/**
 * A second look for pictures that couldn't be fetched (`src/lib/server/sources/recover.ts`): a host
 * that refused is asked as the saved page would ask, and a picture that is gone is looked for on
 * its page.
 */
import { describe, expect, test } from 'bun:test';
import { failureKind } from '../src/lib/server/sources/index';
import { keepPending, type PictureBucket } from '../src/lib/server/sources/pictures';
import { pagePicture, recoverPending, sharedPicture } from '../src/lib/server/sources/recover';
import { document, memoryIndex } from './helpers/sources';

function bucket() {
	const files = new Map<string, Uint8Array>();
	return {
		files,
		get: async (key: string) => { const data = files.get(key); return data ? ({ arrayBuffer: async () => data.slice().buffer, body: new Blob([data as never]).stream() } as never) : null; },
		put: async (key: string, data: Uint8Array | ReadableStream | null) => { files.set(key, data instanceof Uint8Array ? data : new Uint8Array(await new Response(data).arrayBuffer())); return {} as never; },
		delete: async (key: string) => { files.delete(key); }
	} as PictureBucket & { files: Map<string, Uint8Array> };
}

const bytes = (words: string) => new TextEncoder().encode(words);
const page = (image: string) => `<html><head><title>A page</title><meta property="og:image" content="${image}"></head><body></body></html>`;

describe('the picture a page shares', () => {
	test('og:image first, then twitter:image, whichever way the tag is written, made whole against the page', () => {
		expect(sharedPicture('<meta content="/a.jpg?x=1&amp;y=2" property="og:image" />', 'https://site.example/post/1')).toBe('https://site.example/a.jpg?x=1&y=2');
		expect(sharedPicture("<meta name='twitter:image' content='https://cdn.example/t.png'>", 'https://site.example/')).toBe('https://cdn.example/t.png');
		expect(sharedPicture('<meta name="twitter:image" content="https://cdn.example/t.png"><meta property="og:image" content="http://cdn.example/o.png">', 'https://site.example/')).toBe('https://cdn.example/o.png');
		expect(sharedPicture('<meta property="og:image:width" content="1200"><meta property="og:title" content="x">', 'https://site.example/')).toBeUndefined();
		expect(sharedPicture('<meta property="og:image" content="data:image/png;base64,AAAA">', 'https://site.example/')).toBeUndefined();
	});

	test('a page that sends its visitors to the front page shares the site’s picture, not the save’s', async () => {
		const front = async () => { const response = new Response(page('https://site.example/logo.png'), { headers: { 'content-type': 'text/html' } }); Object.defineProperty(response, 'url', { value: 'https://site.example/' }); return response; };
		expect(await pagePicture('https://site.example/2014/a-post', front)).toBeUndefined();
		expect(await pagePicture('https://site.example/', front)).toBe('https://site.example/logo.png');
		expect(await pagePicture('https://site.example/gone', async () => new Response('no', { status: 404 }))).toBeUndefined();
	});
});

describe('looking again for pictures that couldn’t be fetched', () => {
	test('a refusing host is asked as the page would, a gone picture is found on its page, and each is looked for once', async () => {
		const index = memoryIndex(), store = bucket();
		const refused = 'https://img.example/refused.jpg', gone = 'https://old.example/gone.jpg', lost = 'https://old.example/lost.jpg', fine = 'https://img.example/fine.jpg', now = 'https://new.example/now.jpg';
		index.upsert([
			document({ id: 'a', source: 'raindrop', title: 'Refused', url: 'https://site.example/a', image: refused, created: '2026-11-04T12:00:00.000Z' }),
			document({ id: 'b', source: 'raindrop', title: 'Gone', url: 'https://site.example/b', image: gone, created: '2017-03-03T12:00:00.000Z' }),
			document({ id: 'c', source: 'readwise', title: 'Lost', url: 'https://site.example/c', image: lost, created: '2014-02-02T12:00:00.000Z' }),
			document({ id: 'd', source: 'arena', title: 'Fine', url: 'https://site.example/d', image: fine, created: '2026-11-01T12:00:00.000Z' })
		], '2026-11-27T12:00:00.000Z');
		const asked: { url: string; referer?: string }[] = [];
		const fetchPicture = async (url: string, init?: RequestInit) => {
			const referer = (init?.headers as Record<string, string> | undefined)?.referer;
			asked.push({ url, referer });
			if (url === refused) return referer === 'https://site.example/a' ? new Response(bytes('a kettle'), { headers: { 'content-type': 'image/jpeg' } }) : new Response(null, { status: 403 });
			if (url === fine || url === now) return new Response(bytes(url), { headers: { 'content-type': 'image/jpeg' } });
			return new Response(null, { status: 404 });
		};
		const env = { PUBLISHING_STATE: store, fetchPicture, fetchPage: async (url: string) => new Response(url === 'https://site.example/b' ? page(now) : url === 'https://site.example/c' ? page(lost) : '<html></html>', { headers: { 'content-type': 'text/html' } }) };
		expect(await keepPending(index, env, { ms: 5000 })).toMatchObject({ kept: 1, failed: 3 });
		index.failImageText(refused);
		expect(index.pictureFailures()).toMatchObject({ total: 3, sought: 0, back: 0, moved: 0, why: [['Answered 404', 2], ['Answered 403', 1]], sources: [['raindrop', 2], ['readwise', 1]], years: [['2026', 1], ['2017', 1], ['2014', 1]] });
		expect(index.pictureFailures().hosts).toContainEqual(['old.example', 2, 'Answered 404']);

		expect(await recoverPending(index, env, { ms: 5000 })).toEqual({ sought: 3, back: 1, moved: 1, left: false });
		// The refused one is kept from its own address, and is read and embedded again.
		expect(index.keptPicture(refused)).toBeDefined();
		expect(index.unreadPictures(10)).toContain(refused);
		// The gone one's save shows the page's picture now, which is kept; the address that failed remembers where it went.
		expect(index.get('raindrop:b', { owner: true })?.image).toBe(now);
		expect(index.keptPicture(now)).toBeDefined();
		expect(index.movedPicture(gone)).toBe(now);
		// A page that names the same dead address changes nothing.
		expect(index.get('readwise:c', { owner: true })?.image).toBe(lost);
		expect(index.pictureFailures()).toMatchObject({ total: 1, sought: 1, back: 1, moved: 1 });
		// The next sync still names the old address: the save keeps the one found.
		index.upsert([document({ id: 'b', source: 'raindrop', title: 'Gone', url: 'https://site.example/b', image: gone, created: '2017-03-03T12:00:00.000Z' })], '2026-11-28T12:00:00.000Z');
		expect(index.get('raindrop:b', { owner: true })?.image).toBe(now);
		// Once each: nothing is asked for a second time.
		const before = asked.length;
		expect(await recoverPending(index, env, { ms: 5000 })).toEqual({ sought: 0, back: 0, moved: 0, left: false });
		expect(asked.length).toBe(before);
	});

	test('kinds of trouble are counted without the host’s name', () => {
		expect(failureKind('img.example answered 404.')).toBe('Answered 404');
		expect(failureKind('img.example sent text/html rather than a picture.')).toBe('A web page, not a picture');
		expect(failureKind('Public DNS lookup failed')).toBe('Public DNS lookup failed');
		expect(failureKind('Failed at https://img.example/a.jpg')).toBe('Failed at (address)');
	});
});
