/**
 * The site's own copies of the pictures in Casey's saves, so a picture outlives the address it was
 * saved from. Each file is kept exactly as it was fetched (never resized: nothing here goes through
 * `IMAGES`) in the private bucket, under the SHA-256 of its contents. A name made from the contents
 * can't clash however many pictures were called `image.jpg`, and the same picture saved at two
 * addresses is one file.
 *
 * Where a file came from is kept twice: the index has a row per address (`pictures`: the address,
 * the file's hash, its type, size and when it was fetched), and documents name their picture by
 * that address, so a file leads back to every save that shows it; and the file carries the first
 * address it was fetched from and the time in its own metadata, so the bucket explains itself
 * without the index.
 *
 * Everything here is the owner's: the files are under `private/`, and the only way to one from a
 * browser is `/api/sources?picture=`, which refuses anyone else.
 */
import { safePublicFetch, safePublicStream, type PublicFetcher } from '../publishing/public-fetch';
import type { SourceIndex } from './index';

/** Where the files are in `PUBLISHING_STATE`: this, then the hash. */
export const PICTURES_UNDER = 'private/sources/pictures/';
export const pictureFile = (hash: string) => `${PICTURES_UNDER}${hash}`;

export type PictureBucket = Pick<R2Bucket, 'get' | 'put' | 'delete'>;
export interface PictureEnv {
	PUBLISHING_STATE?: PictureBucket;
	/** How a picture is fetched from its address; tests give their own. */
	fetchPicture?: PublicFetcher;
	/** How a picture too large to hold is fetched, as a stream of declared length. */
	streamPicture?: PublicFetcher;
}

/** A stored picture: which file, and what it is. */
export interface KeptPicture { hash: string; type: string; bytes: number; at: string }

/** A picture that couldn't be fetched: its own trouble (gone, private network, not a picture), not the model's. */
export class PictureGone extends Error { override name = 'PictureGone'; }

/** Pictures fetched here at once. A Worker opens six connections at a time and the rest wait, and a fetch's time limit runs while it waits. */
export const FETCH_AT_ONCE = 3;
/** The largest picture fetched here. Each is held several times over while it is kept and shrunk, and a few 10 MB pictures at once ran the store out of memory. */
export const FETCH_MAX_BYTES = 5 * 1024 * 1024;
/** Fetches a public picture no larger than `FETCH_MAX_BYTES`. */
export const fetchPictureBytes: PublicFetcher = (url, init) => safePublicFetch(url, init, fetch, FETCH_MAX_BYTES);
/** The largest picture kept at all: one over `FETCH_MAX_BYTES` is passed straight through to the bucket and never held. */
export const STREAM_MAX_BYTES = 100 * 1024 * 1024;
/** As long as a large picture may take to arrive. */
const STREAM_MS = 90_000;
const streamPictureBytes: PublicFetcher = (url, init) => safePublicStream(url, init, fetch, STREAM_MAX_BYTES);
const TOO_LARGE = /exceeds body limit/i;
const ASKING = { accept: 'image/avif,image/webp,image/jpeg,image/png,image/gif,image/*;q=0.8', 'user-agent': 'Mozilla/5.0 (compatible; ImageFetcher/1.0)' };
let fetching = 0;
const waiting: (() => void)[] = [];

/** Runs `work` when one of the few places is free, so no fetch spends its time limit waiting behind others. */
export async function inTurn<T>(work: () => Promise<T>): Promise<T> {
	if (fetching >= FETCH_AT_ONCE) await new Promise<void>((free) => waiting.push(free));
	else fetching++;
	// A place handed on by the one before stays counted.
	try { return await work(); } finally { const next = waiting.shift(); if (next) next(); else fetching--; }
}

const hex = (bytes: ArrayBuffer) => [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, '0')).join('');

/** The address as it is fetched: a plain http one is asked for over https, as nearly every host serves it now. */
function fetched(address: string): URL {
	let url: URL;
	try { url = new URL(address); } catch { throw new PictureGone('That isn’t a web address.'); }
	if (!/^https?:$/.test(url.protocol)) throw new PictureGone('Only web addresses can be kept.');
	if (url.protocol === 'http:' && !url.port) url.protocol = 'https:';
	return url;
}

const origin = (address: string) => (() => { try { return new URL(address).href; } catch { return encodeURI(address); } })().slice(0, 1024);

/**
 * Keeps a picture too large to hold: it is passed from its address into the bucket under a name for
 * the time being while its hash is worked out alongside, then put under its hash and the first name
 * removed. No more than a piece of it is here at once.
 */
async function keepLarge(index: SourceIndex, env: PictureEnv, bucket: PictureBucket, address: string, url: URL, now: string): Promise<KeptPicture> {
	// Marked as tried before it is: if this one takes the store down, the next round passes it over rather than meeting it again.
	index.failKeptPicture(address, 'Being kept.', now);
	const response = await (env.streamPicture ?? streamPictureBytes)(url.href, { headers: ASKING, redirect: 'follow', signal: AbortSignal.timeout(STREAM_MS) });
	if (!response.ok || !response.body) { await response.body?.cancel(); throw new PictureGone(`${url.host} answered ${response.status}.`); }
	const type = (response.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
	if (!type.startsWith('image/')) { await response.body.cancel(); throw new PictureGone(`${url.host} sent ${type || 'something'} rather than a picture.`); }
	const bytes = Number(response.headers.get('content-length'));
	const arriving = `${PICTURES_UNDER}arriving/${crypto.randomUUID()}`;
	// The Workers runtime's own: a stream that works out a hash of what is written to it.
	const sum = new (crypto as unknown as { DigestStream: new (algorithm: string) => WritableStream<Uint8Array> & { digest: Promise<ArrayBuffer> } }).DigestStream('SHA-256');
	// One pass, a piece at a time: each piece is summed and then handed on, and the next isn't read until the bucket
	// has taken it. (Two readers of one stream, a `tee`, hold whatever the slower hasn't read yet, which for a large
	// file is most of it, and that ran the store out of memory.)
	const summing = sum.getWriter();
	const summed = new TransformStream<Uint8Array, Uint8Array>({
		async transform(piece, onward) { await summing.write(piece); onward.enqueue(piece); },
		async flush() { await summing.close(); }
	});
	try {
		await bucket.put(arriving, response.body.pipeThrough(summed).pipeThrough(new FixedLengthStream(bytes)));
		const hash = hex(await sum.digest);
		if (!index.pictureStored(hash)) {
			const file = await bucket.get(arriving);
			if (!file) throw new Error('The picture didn’t arrive in the bucket.');
			await bucket.put(pictureFile(hash), file.body, { sha256: hash, httpMetadata: { contentType: type }, customMetadata: { url: origin(address), fetched: now } });
		}
		const kept = { hash, type, bytes, at: now };
		index.setKeptPicture(address, kept);
		return kept;
	} finally {
		await bucket.delete(arriving).catch(() => undefined);
	}
}

/**
 * The stored copy of the picture at an address, with its bytes (a picture over `FETCH_MAX_BYTES` is
 * kept too, but comes without them): read from the bucket when it is
 * there, else fetched from the address, stored and recorded. A picture that can't be fetched throws
 * `PictureGone` and the try is recorded. Callers fetching many take a place with `inTurn` first.
 */
export async function keepPicture(index: SourceIndex, env: PictureEnv, address: string, now = new Date().toISOString(), { large = true, referer }: { large?: boolean; /** The page that shows the picture, named as where the request comes from: many hosts answer no one else. */ referer?: string } = {}): Promise<KeptPicture & { data?: Uint8Array<ArrayBuffer> }> {
	const bucket = env.PUBLISHING_STATE;
	if (!bucket) throw new Error('There is nowhere to keep pictures here.');
	const had = index.keptPicture(address);
	if (had && had.bytes > FETCH_MAX_BYTES) return had;
	if (had) {
		const file = await bucket.get(pictureFile(had.hash));
		if (file) return { ...had, data: new Uint8Array(await file.arrayBuffer()) };
	}
	let data: Uint8Array<ArrayBuffer>, type: string;
	try {
		const url = fetched(address);
		// Many picture hosts refuse a request that names no browser at all.
		const response = await (env.fetchPicture ?? fetchPictureBytes)(url.href, { headers: referer ? { ...ASKING, referer } : ASKING, redirect: 'follow' });
		if (!response.ok) { await response.body?.cancel(); throw new PictureGone(`${url.host} answered ${response.status}.`); }
		type = (response.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
		if (!type.startsWith('image/')) { await response.body?.cancel(); throw new PictureGone(`${url.host} sent ${type || 'something'} rather than a picture.`); }
		data = new Uint8Array(await response.arrayBuffer());
		if (!data.length) throw new PictureGone(`${url.host} sent an empty picture.`);
	} catch (error) {
		// Too large to hold here: kept all the same, passed straight through.
		const tooLarge = !(error instanceof PictureGone) && TOO_LARGE.test(String((error as Error)?.message ?? error));
		// A caller that wants the picture to look at has no use for one this size: it is left for the round that keeps pictures.
		if (tooLarge && !large) throw new PictureGone('That picture is too large to look at here.');
		const kept = tooLarge ? await keepLarge(index, env, bucket, address, fetched(address), now).catch((trouble) => trouble as Error) : undefined;
		if (kept && !(kept instanceof Error)) return kept;
		// Worded apart from the first refusal.
		const reason = kept && TOO_LARGE.test(kept.message) ? new PictureGone('That picture is too large to keep.') : kept ?? error;
		const gone = reason instanceof PictureGone ? reason : new PictureGone(String((reason as Error)?.message ?? reason));
		index.failKeptPicture(address, gone.message, now);
		throw gone;
	}
	const hash = hex(await crypto.subtle.digest('SHA-256', data));
	// The same contents from another address are already there; a file the index knew but the bucket had lost is put back.
	if (had || !index.pictureStored(hash)) {
		await bucket.put(pictureFile(hash), data, { sha256: hash, httpMetadata: { contentType: type }, customMetadata: { url: origin(address), fetched: now } });
	}
	const kept = { hash, type, bytes: data.length, at: now };
	index.setKeptPicture(address, kept);
	return { ...kept, data };
}

/** Pictures asked for from the index at a time. */
const KEEP_BATCH = 32;
/** A picture that couldn't be fetched is tried again after this long, a few times in all. */
export const KEEP_AGAIN_MS = 7 * 24 * 60 * 60 * 1000;

export interface KeepReport { kept: number; failed: number; bytes: number; left: boolean; why?: Record<string, number>; error?: string }

/**
 * Stores pictures that have no copy yet, newest saves first, for about `ms` and at most `most`
 * pictures. One that can't be fetched is recorded and passed over. `left` says there are more.
 */
export async function keepPending(index: SourceIndex, env: PictureEnv, { ms, most = Infinity }: { ms: number; most?: number }): Promise<KeepReport> {
	const report: KeepReport = { kept: 0, failed: 0, bytes: 0, left: false };
	if (!env.PUBLISHING_STATE || most < 1) return report;
	const began = Date.now();
	// Why pictures couldn't be fetched, counted by kind: the host's name is left out, so nothing says where one was saved from.
	const why: Record<string, number> = {};
	let stopped = false;
	while (!stopped && Date.now() - began < ms && report.kept < most) {
		const before = new Date(Date.now() - KEEP_AGAIN_MS).toISOString();
		const addresses = index.unkeptPictures(Math.min(KEEP_BATCH, most - report.kept), before);
		if (!addresses.length) break;
		await Promise.all(addresses.map((address) => inTurn(async () => {
			// Out of time: the rest are left for the next round.
			if (stopped || Date.now() - began >= ms) return;
			try {
				const kept = await keepPicture(index, env, address);
				report.kept++;
				report.bytes += kept.bytes;
			} catch (error) {
				if (error instanceof PictureGone) {
					report.failed++;
					const kind = error.message.replace(/https?:\/\/\S+/g, '(address)').replace(/^\S+ (answered|sent) /, '(host) $1 ').slice(0, 80);
					why[kind] = (why[kind] ?? 0) + 1;
				} else {
					// The bucket's trouble, not the picture's: nothing is recorded against it, and the round stops here.
					report.error ??= `${(error as Error)?.name ?? 'Error'}: ${String((error as Error)?.message ?? error).replace(/https?:\/\/\S+/g, '(address)').slice(0, 160)}`;
					stopped = true;
				}
			}
		})));
	}
	if (report.failed) report.why = why;
	// After the bucket's trouble the next round waits for the next sync rather than trying at once.
	report.left = !stopped && index.unkeptPictures(1, new Date(Date.now() - KEEP_AGAIN_MS).toISOString()).length > 0;
	return report;
}
