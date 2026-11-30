import { describe, expect, test } from 'bun:test';
import { ASSET_COPY, assetHash, assetKey, assetName, assetSrc, copySize, keepsType, sizedAsset, takesCopy, validAssetName } from '../src/lib/table-assets';
import { keepFile } from '../src/lib/components/tables/canvas/tableAssets';
import { GET, PUT } from '../src/routes/api/tables/assets/[name]/+server';

const NAME = 'a'.repeat(64);

describe('files kept for tables', () => {
	test('a name is the SHA-256 of what the file holds', async () => {
		const name = await assetHash(new TextEncoder().encode('abc').buffer as ArrayBuffer);
		expect(name).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
		expect(validAssetName(name)).toBe(true);
		expect(validAssetName('../index')).toBe(false);
		expect(validAssetName(NAME.toUpperCase())).toBe(false);
	});

	test('only the site’s own addresses are read as kept files', () => {
		expect(assetName(assetSrc(NAME))).toBe(NAME);
		expect(assetName(`${assetSrc(NAME)}?w=640`)).toBe(NAME);
		expect(assetName('https://example.com/api/tables/assets/' + NAME)).toBeNull();
		expect(assetName('data:image/png;base64,AAAA')).toBeNull();
		expect(assetName('/api/tables/assets/nope')).toBeNull();
		expect(assetName(null)).toBeNull();
	});

	test('a picture drawn small is shown from its lighter copy, and whole past that', () => {
		expect(sizedAsset(assetSrc(NAME), 200)).toBe(`${assetSrc(NAME)}?w=${ASSET_COPY}`);
		expect(sizedAsset(assetSrc(NAME), ASSET_COPY)).toBe(`${assetSrc(NAME)}?w=${ASSET_COPY}`);
		expect(sizedAsset(assetSrc(NAME), ASSET_COPY + 1)).toBe(assetSrc(NAME));
		expect(sizedAsset(`${assetSrc(NAME)}?w=640`, 2000)).toBe(assetSrc(NAME));
		expect(sizedAsset('https://example.com/a.jpg', 100)).toBe('https://example.com/a.jpg');
	});

	test('copies are made of still pictures wider than a copy', () => {
		expect(takesCopy({ type: 'image/jpeg' }, 3000)).toBe(true);
		expect(takesCopy({ type: 'image/jpeg' }, ASSET_COPY)).toBe(false);
		expect(takesCopy({ type: 'image/gif' }, 3000)).toBe(false);
		expect(takesCopy({ type: 'image/webp' }, 3000, true)).toBe(false);
		expect(takesCopy({ type: 'video/mp4' }, 3000)).toBe(false);
		expect(copySize({ w: 3000, h: 2000 })).toEqual({ w: 640, h: 427 });
	});

	test('pictures and video are kept, nothing else', () => {
		expect(keepsType('image/png')).toBe(true);
		expect(keepsType('video/mp4')).toBe(true);
		expect(keepsType('text/html')).toBe(false);
		expect(keepsType('application/pdf')).toBe(false);
	});

	test('a copy sits beside its picture in the bucket', () => {
		expect(assetKey(NAME)).toBe(`tables/assets/${NAME}`);
		expect(assetKey(NAME, true)).toBe(`tables/assets/${NAME}.w640`);
	});

	test('a file is sent under its name with the owner’s token, and its address answered', async () => {
		const sent: { url: string; type: string | null; csrf: string | null }[] = [];
		const send = (async (url: string, init: RequestInit) => {
			const headers = new Headers(init.headers);
			sent.push({ url, type: headers.get('content-type'), csrf: headers.get('x-csrf-token') });
			return Response.json({});
		}) as unknown as typeof fetch;
		const src = await keepFile({ csrf: 't' }, new Blob(['abc'], { type: 'image/png' }), { w: 100, h: 100 }, send);
		expect(src).toBe('/api/tables/assets/ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
		expect(sent).toEqual([{ url: src, type: 'image/png', csrf: 't' }]);
	});

	test('a file the site refuses is not given an address', async () => {
		const send = (async () => Response.json({ error: 'Sign in.' }, { status: 401 })) as unknown as typeof fetch;
		expect(keepFile({ csrf: '' }, new Blob(['abc'], { type: 'image/png' }), undefined, send)).rejects.toThrow('Sign in.');
	});
});


function bucketOf(held: Record<string, { bytes: string; type: string }>) {
	return {
		async get(key: string) {
			const found = held[key];
			return found ? { body: found.bytes, size: found.bytes.length, httpMetadata: { contentType: found.type } } : null;
		},
		async head(key: string) {
			return held[key] ? {} : null;
		}
	};
}

const event = (url: string, bucket: unknown, init?: RequestInit) => {
	const address = new URL(url, 'https://caseyagollan.com');
	return { params: { name: address.pathname.split('/').pop()! }, url: address, request: new Request(address, init), platform: { env: { PUBLISHING_STATE: bucket } } } as unknown as Parameters<typeof GET>[0];
};

describe('reading and keeping a table’s files', () => {
	const bucket = bucketOf({ [assetKey(NAME)]: { bytes: 'whole', type: 'image/jpeg' }, [assetKey(NAME, true)]: { bytes: 'copy', type: 'image/jpeg' }, [assetKey('b'.repeat(64))]: { bytes: 'only', type: 'image/png' } });

	test('a file is read whole, or as its lighter copy, and kept by browsers for good', async () => {
		const whole = await GET(event(assetSrc(NAME), bucket));
		expect(await whole.text()).toBe('whole');
		expect(whole.headers.get('content-type')).toBe('image/jpeg');
		expect(whole.headers.get('cache-control')).toContain('immutable');
		expect(whole.headers.get('content-security-policy')).toContain('sandbox');
		expect(await (await GET(event(`${assetSrc(NAME)}?w=640`, bucket))).text()).toBe('copy');
	});

	test('a picture with no copy answers whole when its copy is asked for', async () => {
		expect(await (await GET(event(`${assetSrc('b'.repeat(64))}?w=640`, bucket))).text()).toBe('only');
	});

	test('nothing is read for a name that isn’t one, or that isn’t kept', async () => {
		expect((await GET(event('/api/tables/assets/index.json', bucket))).status).toBe(404);
		expect((await GET(event(assetSrc('c'.repeat(64)), bucket))).status).toBe(404);
	});

	test('only the signed-in owner keeps a file', async () => {
		const response = await PUT(event(assetSrc(NAME), bucket, { method: 'PUT', headers: { 'content-type': 'image/png' }, body: 'abc' }) as unknown as Parameters<typeof PUT>[0]);
		expect(response.status).toBeGreaterThanOrEqual(400);
	});
});
