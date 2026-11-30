/**
 * The site's own copies of saved pictures (`src/lib/server/sources/pictures.ts`): named by their
 * contents, traced back to where they were saved from, and read from the copy once there is one.
 */
import { describe, expect, test } from 'bun:test';
import { READ_MODEL, imageWords } from '../src/lib/server/sources/embed';
import { KEEP_AGAIN_MS, PICTURES_UNDER, PictureGone, keepPending, keepPicture, pictureFile, type PictureBucket } from '../src/lib/server/sources/pictures';
import { document, memoryIndex } from './helpers/sources';

/** A bucket in memory, counting what is put. */
function bucket() {
	const files = new Map<string, { data: Uint8Array; options: R2PutOptions }>();
	const store = {
		files, puts: 0,
		get: async (key: string) => { const file = files.get(key); return file ? ({ arrayBuffer: async () => file.data.slice().buffer, body: new Blob([file.data as never]).stream() } as never) : null; },
		put: async (key: string, data: Uint8Array | ReadableStream | null, options: R2PutOptions = {}) => { store.puts++; files.set(key, { data: data instanceof Uint8Array ? data : new Uint8Array(await new Response(data).arrayBuffer()), options }); return {} as never; },
		delete: async (key: string) => { files.delete(key); }
	};
	return store as typeof store & PictureBucket;
}

const bytes = (words: string) => new TextEncoder().encode(words);
/** A web of pictures by address, counting fetches. */
function web(pages: Record<string, { type?: string; body?: string; status?: number }>) {
	const fetches: string[] = [];
	return { fetches, fetchPicture: async (url: string) => { fetches.push(url); const page = pages[url]; if (!page) throw new Error('Public fetch failed'); return new Response(page.status && page.status >= 400 ? null : bytes(page.body ?? ''), { status: page.status ?? 200, headers: { 'content-type': page.type ?? 'image/jpeg' } }); } };
}
const pictured = (index: ReturnType<typeof memoryIndex>, images: string[]) => index.upsert(images.map((image, at) => document({ id: `k${at}`, source: at % 2 ? 'raindrop' : 'arena', kind: 'image', title: `Picture ${at}`, image, created: `2026-11-${String(10 + at).padStart(2, '0')}T12:00:00.000Z` })), '2026-11-27T12:00:00.000Z');

describe('keeping copies of saved pictures', () => {
	test('files are named by their contents: one name on two hosts is two files, one picture at two addresses is one', async () => {
		const index = memoryIndex(), store = bucket();
		const a = 'https://one.example/image.jpg', b = 'https://two.example/image.jpg', again = 'https://cdn.example/copies/image.jpg?w=600';
		pictured(index, [a, b, again]);
		const { fetchPicture } = web({ [a]: { body: 'a kettle' }, [b]: { body: 'a teapot', type: 'image/png' }, [again]: { body: 'a kettle' } });
		expect(await keepPending(index, { PUBLISHING_STATE: store, fetchPicture }, { ms: 5000 })).toEqual({ kept: 3, failed: 0, bytes: 24, left: false });
		expect(store.files.size).toBe(2);
		expect(store.puts).toBe(2);
		const kettle = index.keptPicture(a)!, teapot = index.keptPicture(b)!;
		expect(kettle.hash).toMatch(/^[0-9a-f]{64}$/);
		expect(kettle.hash).not.toBe(teapot.hash);
		expect(index.keptPicture(again)!.hash).toBe(kettle.hash);
		expect([...store.files.keys()].sort()).toEqual([pictureFile(kettle.hash), pictureFile(teapot.hash)].sort());
		expect(pictureFile(kettle.hash)).toStartWith(PICTURES_UNDER);
		// Where it came from: every address in the index, and through them the saves; the first address and the time on the file itself.
		expect(index.pictureAddresses(kettle.hash).sort()).toEqual([a, again].sort());
		expect(index.search({ owner: true }).hits.filter((hit) => hit.image && index.keptPicture(hit.image)?.hash === kettle.hash).map((hit) => hit.key).sort()).toEqual(['arena:k0', 'arena:k2']);
		const file = store.files.get(pictureFile(teapot.hash))!;
		expect(new TextDecoder().decode(file.data)).toBe('a teapot');
		expect(file.options.httpMetadata).toEqual({ contentType: 'image/png' });
		expect(file.options.customMetadata).toMatchObject({ url: b });
		expect(file.options.sha256).toBe(teapot.hash);
		// The size counts each file once.
		expect(index.keptCounts()).toEqual({ kept: 3, bytes: 16, failed: 0 });
		expect(await keepPending(index, { PUBLISHING_STATE: store, fetchPicture }, { ms: 5000 })).toEqual({ kept: 0, failed: 0, bytes: 0, left: false });
	});

	test('a picture that is gone is recorded, passed over, and tried again a week later', async () => {
		const index = memoryIndex(), store = bucket();
		const good = 'http://old.example/photo.jpg', gone = 'https://gone.example/a.jpg', page = 'https://site.example/login', dead = 'https://dead.example/b.png';
		pictured(index, [good, gone, page, dead]);
		const { fetchPicture, fetches } = web({ 'https://old.example/photo.jpg': { body: 'photo' }, [gone]: { status: 404 }, [page]: { type: 'text/html', body: '<html>' } });
		const env = { PUBLISHING_STATE: store, fetchPicture };
		expect(await keepPending(index, env, { ms: 5000 })).toEqual({ kept: 1, failed: 3, bytes: 5, left: false, why: { '(host) answered 404.': 1, '(host) sent text/html rather than a picture.': 1, 'Public fetch failed': 1 } });
		// A plain http address is asked for over https, and kept under the address it was saved with.
		expect(index.keptPicture(good)).toBeDefined();
		expect(index.keptCounts()).toEqual({ kept: 1, bytes: 5, failed: 3 });
		expect(store.files.size).toBe(1);
		const tried = fetches.length;
		await keepPending(index, env, { ms: 5000 });
		expect(fetches.length).toBe(tried);
		expect(index.unkeptPictures(10, new Date(Date.now() + KEEP_AGAIN_MS).toISOString()).sort()).toEqual([dead, gone, page].sort());
	});

	test('only so many are kept when a cap is given, and the bucket’s trouble marks no picture', async () => {
		const index = memoryIndex(), store = bucket();
		const all = Array.from({ length: 6 }, (_, at) => `https://images.example/${at}.jpg`);
		pictured(index, all);
		const { fetchPicture } = web(Object.fromEntries(all.map((address, at) => [address, { body: `picture ${at}` }])));
		expect(await keepPending(index, { PUBLISHING_STATE: store, fetchPicture }, { ms: 5000, most: 2 })).toMatchObject({ kept: 2, left: true });
		const broken = { ...store, put: async () => { throw new Error('The bucket is away'); } } as never;
		const report = await keepPending(index, { PUBLISHING_STATE: broken, fetchPicture }, { ms: 5000 });
		expect(report).toMatchObject({ kept: 0, failed: 0, left: false, error: 'Error: The bucket is away' });
		expect(index.keptCounts()).toEqual({ kept: 2, bytes: 18, failed: 0 });
		expect(await keepPending(index, {}, { ms: 5000 })).toEqual({ kept: 0, failed: 0, bytes: 0, left: false });
	});

	test('a picture too large to hold is passed straight into the bucket, under its hash like any other', async () => {
		// The Workers runtime's own streams, stood in for here.
		const scope = globalThis as unknown as { FixedLengthStream?: unknown };
		scope.FixedLengthStream ??= class extends TransformStream<Uint8Array, Uint8Array> { constructor() { super({}); } };
		(crypto as unknown as { DigestStream?: unknown }).DigestStream ??= class extends WritableStream<Uint8Array> {
			digest: Promise<ArrayBuffer>;
			constructor() { const parts: Uint8Array[] = []; let done: (sum: ArrayBuffer) => void; super({ write(part) { parts.push(part); }, async close() { done(await crypto.subtle.digest('SHA-256', await new Blob(parts as never[]).arrayBuffer())); } }); this.digest = new Promise((resolve) => { done = resolve; }); }
		};
		const index = memoryIndex(), store = bucket();
		const big = 'https://images.example/big.png', same = 'https://mirror.example/big-copy.png', huge = 'https://images.example/huge.png';
		pictured(index, [big, same, huge]);
		const body = 'a very large picture';
		let streams = 0;
		const env = {
			PUBLISHING_STATE: store,
			fetchPicture: async () => { throw new Error('Response exceeds body limit'); },
			streamPicture: async (url: string) => { streams++; if (url === huge) throw new Error('Response exceeds body limit'); return new Response(bytes(body), { headers: { 'content-type': 'image/png', 'content-length': String(body.length) } }); }
		};
		expect(await keepPending(index, env, { ms: 5000 })).toEqual({ kept: 2, failed: 1, bytes: 40, left: false, why: { 'That picture is too large to keep.': 1 } });
		expect(streams).toBe(3);
		const kept = index.keptPicture(big)!;
		expect(kept).toMatchObject({ type: 'image/png', bytes: 20 });
		expect(index.keptPicture(same)!.hash).toBe(kept.hash);
		// One file, under its hash, and nothing left under the name it arrived by.
		expect([...store.files.keys()]).toEqual([pictureFile(kept.hash)]);
		expect(new TextDecoder().decode(store.files.get(pictureFile(kept.hash))!.data)).toBe(body);
		expect(store.files.get(pictureFile(kept.hash))!.options).toMatchObject({ sha256: kept.hash, httpMetadata: { contentType: 'image/png' }, customMetadata: { url: expect.stringMatching(/big/) } });
		// Asked for to look at, a large picture is left alone: nothing is streamed and nothing recorded against it.
		const other = memoryIndex();
		pictured(other, [big]);
		await expect(keepPicture(other, env, big, undefined, { large: false })).rejects.toBeInstanceOf(PictureGone);
		expect(streams).toBe(3);
		expect(other.unkeptPictures(5, new Date().toISOString())).toEqual([big]);
		expect(kept.hash).toBe([...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes(body)))].map((byte) => byte.toString(16).padStart(2, '0')).join(''));
	});

	test('a picture the model can’t fetch is read from the copy, and still read after its address has gone', async () => {
		const index = memoryIndex(), store = bucket();
		const poster = 'https://images.example/poster.jpg', never = 'https://images.example/never.jpg', loose = 'https://elsewhere.example/loose.jpg';
		pictured(index, [poster, never]);
		const pages: Record<string, { body?: string }> = { [poster]: { body: 'poster bytes' }, [loose]: { body: 'loose bytes' } };
		const { fetchPicture, fetches } = web(pages);
		const seen: string[] = [];
		// The model can't reach any address itself; handed the picture, it reads it.
		const AI = { run: async (name: string, input: { image?: string; task?: string }) => {
			if (name !== READ_MODEL) return { data: [] };
			if (!input.image?.startsWith('data:')) throw new Error('Invalid input');
			seen.push(input.image);
			return input.task === 'caption' ? { caption: 'A poster on a wall.' } : { answer: 'MOSS GARDEN OPEN DAY' };
		} };
		const env = { AI, PUBLISHING_STATE: store, fetchPicture };
		expect(await imageWords(index, env, poster)).toBe('MOSS GARDEN OPEN DAY\nA poster on a wall.');
		// Kept in passing, as it was fetched, and handed over without being resized.
		expect(index.keptPicture(poster)).toMatchObject({ type: 'image/jpeg', bytes: 12 });
		expect(seen[0]).toBe(`data:image/jpeg;base64,${btoa('poster bytes')}`);
		// The address goes dead; a new reading comes from the copy with no fetch.
		delete pages[poster];
		index.forgetFailedPictures();
		index.setImageText(poster, 'old', READ_MODEL);
		const before = fetches.length;
		expect(await imageWords(index, env, poster)).toBe('MOSS GARDEN OPEN DAY\nA poster on a wall.');
		expect(fetches.length).toBe(before);
		// One with no copy and no address left is gone; a picture no save shows is read but not kept.
		await expect(imageWords(index, env, never)).rejects.toBeInstanceOf(PictureGone);
		await expect(keepPicture(index, env, never)).rejects.toBeInstanceOf(PictureGone);
		await imageWords(index, { ...env, see: undefined, IMAGES: undefined }, loose).catch(() => undefined);
		expect(index.keptPicture(loose)).toBeUndefined();
		expect(store.files.size).toBe(1);
	});
});
