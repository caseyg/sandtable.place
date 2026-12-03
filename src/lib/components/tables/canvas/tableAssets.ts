/**
 * Where the canvas keeps and reads the files set down on it (`$lib/table-assets`): tldraw's asset
 * store for tables. The owner's files go to the site; anyone else's (the demo) stay in the table
 * as tldraw keeps them unasked. Reading asks for a picture's lighter copy while it is drawn small.
 */
import type { Editor, TLAsset, TLAssetStore, TLImageAsset } from 'tldraw';
import { ASSET_MAX_BYTES, assetHash, assetName, assetSrc, copySize, keepsType, sizedAsset, takesCopy } from '$lib/table-assets';

/** What lets files be kept on the site: the owner's token for changes. */
export interface AssetKeeper {
	csrf: string;
	/** The table's id: a picture kept for it is kept among the owner's saves too, so the drawer lists it and search finds it. */
	table?: string;
}

/**
 * Has a picture just kept for a table kept among the owner's saves (`/api/tables/assets/<name>`,
 * POST), named by the file's name on their device. Nothing is waited for, and nothing changes on the
 * table if it fails: the picture is set down all the same.
 */
export function noteUpload(keeper: AssetKeeper, src: string, title: string | undefined, send: typeof fetch = fetch): Promise<boolean> {
	if (!keeper.table || !assetName(src)) return Promise.resolve(false);
	return send(src, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json', 'x-csrf-token': keeper.csrf }, body: JSON.stringify({ table: keeper.table, ...(title ? { title } : {}) }) })
		.then((response) => { if (!response.ok) console.error('Picture not kept among the saves:', response.status); return response.ok; })
		.catch((error) => { console.error('Picture not kept among the saves:', error); return false; });
}

const inline = (file: Blob) =>
	new Promise<string>((resolve, reject) => {
		const reader = new FileReader();
		reader.onload = () => resolve(reader.result as string);
		reader.onerror = () => reject(reader.error);
		reader.readAsDataURL(file);
	});

/** A picture's lighter copy, drawn here: nothing on the site resizes pictures. Null when it can't be drawn. */
async function lighterCopy(file: Blob, size: { w: number; h: number }): Promise<Blob | null> {
	try {
		const made = copySize(size);
		const bitmap = await createImageBitmap(file, { resizeWidth: made.w, resizeHeight: made.h, resizeQuality: 'high' });
		const canvas = document.createElement('canvas');
		canvas.width = made.w;
		canvas.height = made.h;
		canvas.getContext('2d')!.drawImage(bitmap, 0, 0, made.w, made.h);
		bitmap.close();
		// A photograph stays a JPEG; anything that may be see-through stays a PNG.
		const type = file.type === 'image/jpeg' ? 'image/jpeg' : 'image/png';
		return await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.82));
	} catch {
		return null;
	}
}

/** Keeps a file on the site and answers its address; throws when the site won't take it. */
export async function keepFile(keeper: AssetKeeper, file: Blob, picture?: { w: number; h: number; animated?: boolean }, send: typeof fetch = fetch): Promise<string> {
	const name = await assetHash(await file.arrayBuffer());
	const put = async (query: string, body: Blob) => {
		const response = await send(`${assetSrc(name)}${query}`, { method: 'PUT', credentials: 'same-origin', headers: { 'content-type': body.type, 'x-csrf-token': keeper.csrf }, body });
		if (!response.ok) throw new Error(((await response.json().catch(() => null)) as { error?: string } | null)?.error ?? 'The file couldn’t be kept.');
	};
	await put('', file);
	if (picture && takesCopy(file, picture.w, picture.animated)) {
		const copy = await lighterCopy(file, picture);
		// A picture without its copy is still whole: the copy is asked for and the picture itself answers.
		if (copy) await put('?w=640', copy).catch((error) => console.error('Picture copy not kept:', error));
	}
	return assetSrc(name);
}

const pictureOf = (asset: TLAsset) => (asset.type === 'image' ? { w: asset.props.w, h: asset.props.h, animated: asset.props.isAnimated } : undefined);

/** tldraw's asset store for a table. While `keeper` answers nothing, files stay inside the table. */
export function tableAssetStore(keeperNow: () => AssetKeeper | undefined): TLAssetStore {
	return {
		async upload(asset, file) {
			const keeper = keeperNow();
			if (keeper && keepsType(file.type) && file.size <= ASSET_MAX_BYTES) {
				try {
					const src = await keepFile(keeper, file, pictureOf(asset));
					if (asset.type === 'image' && file.type.startsWith('image/')) void noteUpload(keeper, src, (file as File).name || asset.props.name);
					return { src };
				} catch (error) {
					// Signed out since the page opened, or offline: the picture is still set down, held in the table.
					console.error('File not kept on the site:', error);
				}
			}
			return { src: await inline(file) };
		},
		resolve(asset, context) {
			const src = asset.props.src;
			if (!src || asset.type !== 'image' || context.shouldResolveToOriginal || !assetName(src)) return src;
			return sizedAsset(src, asset.props.w * context.steppedScreenScale * context.dpr);
		}
	};
}

/**
 * Moves the files a table still holds inside itself (set down before the site kept them) to the
 * site, a table at a time as each is opened by the owner. Says how many were moved.
 */
export async function keepInlineFiles(editor: Editor, keeper: AssetKeeper, keep: typeof keepFile = keepFile): Promise<number> {
	let moved = 0;
	for (const held of editor.getAssets()) {
		const src = held.props.src;
		if (held.type === 'bookmark' || !src?.startsWith('data:')) continue;
		try {
			const file = await (await fetch(src)).blob();
			if (!keepsType(file.type) || file.size > ASSET_MAX_BYTES) continue;
			const kept = await keep(keeper, file, pictureOf(held));
			// It may have been changed or removed while it was sent.
			const now = editor.getAsset(held.id);
			if (!now || now.props.src !== src) continue;
			editor.run(() => editor.updateAssets([{ ...now, props: { ...now.props, src: kept } } as TLAsset]), { history: 'ignore' });
			if (held.type === 'image' && file.type.startsWith('image/')) void noteUpload(keeper, kept, held.props.name);
			moved += 1;
		} catch (error) {
			console.error('File left in the table:', error);
		}
	}
	return moved;
}

/** Where this browser remembers which of a table's pictures it has already had kept among the saves. */
const NOTED = (table: string) => `table-uploads-noted:${table}`;
/** As many pictures as are noted each time a table is opened; the rest wait for the next time. */
const NOTE_AT_ONCE = 40;

/**
 * Has the pictures already on a table, set down before they were kept among the owner's saves, kept
 * there too: once each per browser, a few at a time as the table is opened. Says how many were kept.
 */
export async function noteKeptFiles(editor: Editor, keeper: AssetKeeper, note: typeof noteUpload = noteUpload, storage: Pick<Storage, 'getItem' | 'setItem'> | undefined = globalThis.localStorage): Promise<number> {
	if (!keeper.table) return 0;
	let noted: string[] = [];
	try { noted = JSON.parse(storage?.getItem(NOTED(keeper.table)) ?? '[]'); } catch { /* none remembered */ }
	const seen = new Set(noted);
	const waiting = editor.getAssets().filter((asset): asset is TLImageAsset => asset.type === 'image' && !!assetName(asset.props.src) && !seen.has(assetName(asset.props.src)!)).slice(0, NOTE_AT_ONCE);
	let sent = 0;
	for (const asset of waiting) {
		if (!(await note(keeper, asset.props.src!, asset.props.name))) continue;
		seen.add(assetName(asset.props.src)!);
		sent++;
	}
	try { if (sent) storage?.setItem(NOTED(keeper.table), JSON.stringify([...seen].slice(-500))); } catch { /* sent again next time instead */ }
	return sent;
}
