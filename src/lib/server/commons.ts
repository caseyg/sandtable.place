/**
 * The shared cache of public work, so the same public page or picture is processed once however
 * many people's copies meet it. It holds results only, each under a hash of what it was worked out
 * from, and nothing about who asked: no user id, no source, no collection, no tags, no time of use.
 *
 * - `vector`: an embedding, under a hash of the model, its size and the exact input (text, or a
 *   picture's address).
 * - `page`: the readable text of a public web page, under a hash of its address; kept a month, since pages change.
 * - `reading`: the words read in a picture and what it shows, under a hash of the picture's address
 *   without its size suffixes (`pictureKey`).
 *
 * Only public items go in or are looked up: the caller passes `isPublic`, which is false for
 * anything from Readwise. Estimates never consult it (`source-estimate.ts`), so nobody can tell from
 * a price or a wait what someone else has indexed.
 */
import type { PageText } from './sources/sync';

type Bucket = Pick<R2Bucket, 'get' | 'put'>;

const hex = (bytes: ArrayBuffer) => Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, '0')).join('');
export const commonsHash = async (...parts: string[]) => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(parts.join('\u0000'))));

export interface Reading { words: string; about: string; model: string }

export interface Commons {
	vectors(model: string, dimensions: number, inputs: string[]): Promise<(Float32Array | null)[]>;
	keepVectors(model: string, dimensions: number, entries: { input: string; vector: ArrayLike<number> }[]): Promise<void>;
	reading(key: string): Promise<Reading | null>;
	page(url: string): Promise<PageText | null>;
	keepPage(url: string, page: PageText): Promise<void>;
	keepReading(key: string, reading: Reading): Promise<void>;
}

/** The cache in the STATE bucket, under `commons/`. Its trouble never stops the work it would have saved. */
export function commons(bucket: Bucket | undefined): Commons | undefined {
	if (!bucket) return undefined;
	const vectorKey = async (model: string, dimensions: number, input: string) => `commons/vectors/${await commonsHash(model, String(dimensions), input)}`;
	return {
		async vectors(model, dimensions, inputs) {
			return Promise.all(inputs.map(async (input) => {
				try {
					const object = await bucket.get(await vectorKey(model, dimensions, input));
					return object ? new Float32Array(await object.arrayBuffer()) : null;
				} catch {
					return null;
				}
			}));
		},
		async keepVectors(model, dimensions, entries) {
			await Promise.all(entries.map(async ({ input, vector }) => {
				try {
					await bucket.put(await vectorKey(model, dimensions, input), Float32Array.from(vector).buffer);
				} catch { /* a cache that couldn't keep this costs a later call, nothing more */ }
			}));
		},
		async reading(key) {
			try {
				const object = await bucket.get(`commons/readings/${await commonsHash(key)}`);
				return object ? ((await object.json()) as Reading) : null;
			} catch {
				return null;
			}
		},
		async page(url) {
			try {
				const object = await bucket.get(`commons/pages/${await commonsHash(url)}`);
				if (!object) return null;
				const { at, page } = (await object.json()) as { at: number; page: PageText };
				return Date.now() - at < 30 * 86_400_000 ? page : null;
			} catch {
				return null;
			}
		},
		async keepPage(url, page) {
			try {
				await bucket.put(`commons/pages/${await commonsHash(url)}`, JSON.stringify({ at: Date.now(), page }), { httpMetadata: { contentType: 'application/json' } });
			} catch { /* as below */ }
		},
		async keepReading(key, reading) {
			try {
				await bucket.put(`commons/readings/${await commonsHash(key)}`, JSON.stringify(reading), { httpMetadata: { contentType: 'application/json' } });
			} catch { /* as above */ }
		}
	};
}
