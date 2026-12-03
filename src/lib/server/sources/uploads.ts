/**
 * Pictures a person set down on one of their tables from their device, kept among their own saves
 * as source `uploads`: private to them, never in the shared cache. A picture is one save however
 * many tables it is on (its name is what it holds, `$lib/table-assets`), and each table it was set
 * down on is one of its places, so the drawer can say where it came from.
 *
 * The file itself stays where the table keeps it; the save only names it. When the person's AI
 * choices allow, its words are read and its likeness worked out at once, from that file
 * (`ownPicture`), so it is found by what it says and what it looks like.
 */
import { assetKey, assetName, assetSrc, validAssetName } from '../../table-assets';
import type { SourceDocument } from './types';

export const UPLOADS = 'uploads';

/** As many characters of a file's name, or a table's, as are kept. */
const NAME_MOST = 200;
/** As many tables as one picture remembers being set down on. */
const PLACES_MOST = 20;
/** The largest file handed to a model as it is; past this its lighter copy is read instead. */
const READ_WHOLE_MOST = 5 * 1024 * 1024;

/** What the page says about a picture it just kept. */
export interface UploadGiven {
	/** The kept file's name (`$lib/table-assets`). */
	name: string;
	/** The file's own name on the device. */
	title?: string;
	/** The table it was set down on. */
	place?: string;
}

const clean = (value: unknown) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, NAME_MOST) : '');

/** A file's name as a title: without its extension, and nothing for the names cameras and screenshots give. */
export function uploadTitle(fileName: unknown): string {
	const bare = clean(fileName).replace(/\.(jpe?g|png|gif|webp|avif|heic|heif|bmp|tiff?)$/i, '').trim();
	return !bare || /^(image|img|photo|pic|picture|untitled|pasted|screenshot|screen shot)[\s_-]*[\d\s_.:-]*(at[\s\d_.:apm-]*)?$/i.test(bare) || /^[\d\s_.:-]+$/.test(bare) ? '' : bare;
}

/** The given facts made safe, or null when they don't name a kept file. */
export function cleanUpload(given: unknown): UploadGiven | null {
	const raw = (given && typeof given === 'object' ? given : {}) as Record<string, unknown>;
	if (!validAssetName(raw.name)) return null;
	const title = uploadTitle(raw.title), place = clean(raw.place);
	return { name: raw.name, ...(title ? { title } : {}), ...(place ? { place } : {}) };
}

/** The save for a kept picture, keeping when it was first set down and every table it has been on. */
export function uploadDocument(given: UploadGiven, had: { created?: string; places: string[]; title?: string } | null, now = new Date().toISOString()): SourceDocument {
	const src = assetSrc(given.name);
	const places = [...new Set([...(given.place ? [given.place] : []), ...(had?.places ?? [])])].slice(0, PLACES_MOST);
	return {
		source: UPLOADS, id: given.name, kind: 'image', title: given.title || (had?.title && had.title !== 'Picture' ? had.title : '') || 'Picture', url: src, image: src,
		tags: [], places, created: had?.created ?? now, updated: now, private: true
	};
}

/**
 * Reads a picture the site keeps for a table straight from the bucket, for a model to look at: no
 * fetch of the site's own address. The whole file, or its lighter copy when the whole is too large.
 * Null for any other address, so it is fetched as before.
 */
export function ownPicture(bucket: Pick<R2Bucket, 'get'> | undefined) {
	return async (url: string): Promise<{ type: string; data: Uint8Array<ArrayBuffer> } | null> => {
		const name = bucket ? assetName(url.replace(/^https?:\/\/[^/]+/, '')) : null;
		if (!bucket || !name) return null;
		let file = await bucket.get(assetKey(name));
		if (file && file.size > READ_WHOLE_MOST) {
			await file.body.cancel();
			file = await bucket.get(assetKey(name, true));
		}
		const type = file?.httpMetadata?.contentType ?? '';
		if (!file || !type.startsWith('image/')) { await file?.body.cancel(); return null; }
		return { type, data: new Uint8Array(await file.arrayBuffer()) };
	};
}

/** The address a picture set down on a table is kept under in the person's saves, wherever the page that asks is. */
export function ownAddress(url: string): string {
	const name = assetName(url.replace(/^https?:\/\/[^/]+/, ''));
	return name ? assetSrc(name) : url;
}
