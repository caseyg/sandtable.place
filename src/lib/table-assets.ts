/**
 * Pictures and other files set down on a table from a device. They are kept in the site's own
 * storage, named by what they hold, and the table keeps only their address: held inside the table
 * (as tldraw does unasked) one picture can outweigh everything else on it, and is sent again with
 * every save. Each picture also has one lighter copy, shown while it is drawn small, so a table of
 * many pictures doesn't hold them all at full size. See `docs/tables/scaling.md`.
 */

/** The width of a picture's lighter copy: enough for a block at its usual size on a phone's screen. */
export const ASSET_COPY = 640;

/** The largest file kept. */
export const ASSET_MAX_BYTES = 25 * 1024 * 1024;

const PATH = '/api/tables/assets/';
const NAME = /^[0-9a-f]{64}$/;

/** A kept file's name is the SHA-256 of what it holds, so the same file dropped twice is kept once. */
export const validAssetName = (value: unknown): value is string => typeof value === 'string' && NAME.test(value);

/** Where a kept file is read from. */
export const assetSrc = (name: string) => `${PATH}${name}`;

/** Where a kept file sits in the bucket: whole, or its lighter copy. */
export const assetKey = (name: string, copy = false) => `tables/assets/${name}${copy ? `.w${ASSET_COPY}` : ''}`;

/** The name of the kept file an address reads, or null for any other address. */
export function assetName(src: string | null | undefined): string | null {
	if (!src?.startsWith(PATH)) return null;
	const name = src.slice(PATH.length).split(/[?#]/)[0];
	return validAssetName(name) ? name : null;
}

/** What may be kept: pictures and video. */
export const keepsType = (type: string) => /^(image|video)\//.test(type);

/** A picture has a lighter copy when it is wider than one and isn't moving (a copy would be a still). */
export const takesCopy = (file: { type: string }, width: number, animated = false) => /^image\/(jpeg|png|webp|avif)$/.test(file.type) && !animated && width > ASSET_COPY;

/**
 * The address to show a picture from when it is drawn `drawn` device pixels wide: the lighter copy
 * while that is enough, the whole picture past it. Addresses the site doesn't keep are left alone.
 */
export function sizedAsset(src: string, drawn: number): string {
	const name = assetName(src);
	if (!name) return src;
	return drawn <= ASSET_COPY ? `${assetSrc(name)}?w=${ASSET_COPY}` : assetSrc(name);
}

/** A copy's size: `ASSET_COPY` wide, at the picture's own proportions. */
export const copySize = (size: { w: number; h: number }) => ({ w: ASSET_COPY, h: Math.max(1, Math.round((ASSET_COPY * size.h) / size.w)) });

/** The SHA-256 of some bytes, in hex. */
export async function assetHash(bytes: ArrayBuffer): Promise<string> {
	return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}
