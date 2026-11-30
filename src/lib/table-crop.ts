/**
 * Cropping a picture on a table: the rules, apart from the canvas. A crop is tldraw's own
 * (`TLShapeCrop`): the part of the whole picture that shows, as fractions of it from its top-left.
 * tldraw's crop tool (`select.crop`) works on any shape whose util says `canCrop` and keeps a
 * `crop` prop, so the site's picture blocks keep theirs in the same form as tldraw's image shape.
 */

export interface PictureCrop {
	topLeft: { x: number; y: number };
	bottomRight: { x: number; y: number };
}

interface Size {
	w: number;
	h: number;
}

/** Which blocks can be cropped: a picture drawn as itself (an image taken out of a page, a rendered page), not a card with a picture on it. */
export const cropsAsPicture = (props: { kind: string; image?: string; form?: string }) => props.kind === 'image' && !!props.image && props.form !== 'card';

/** The share of the whole picture a crop shows, each way. */
export function cropShare(crop: PictureCrop | null | undefined): Size {
	if (!crop) return { w: 1, h: 1 };
	return { w: Math.max(1e-6, crop.bottomRight.x - crop.topLeft.x), h: Math.max(1e-6, crop.bottomRight.y - crop.topLeft.y) };
}

/** A crop tldraw's records can hold: only its two corners, each inside the picture; null when that is the whole picture. */
export function cleanCrop(crop: PictureCrop | null | undefined): PictureCrop | null {
	if (!crop) return null;
	const within = (value: number) => Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0));
	const clean = { topLeft: { x: within(crop.topLeft.x), y: within(crop.topLeft.y) }, bottomRight: { x: within(crop.bottomRight.x), y: within(crop.bottomRight.y) } };
	const near = (a: number, b: number) => Math.abs(a - b) < 1e-4;
	if (near(clean.topLeft.x, 0) && near(clean.topLeft.y, 0) && near(clean.bottomRight.x, 1) && near(clean.bottomRight.y, 1)) return null;
	if (clean.bottomRight.x <= clean.topLeft.x || clean.bottomRight.y <= clean.topLeft.y) return null;
	return clean;
}

/**
 * Where the whole picture sits against the window that shows the cropped part, as CSS lengths in
 * percent of that window: the picture is larger than the window and hangs off its top-left.
 */
export function cropPlacement(crop: PictureCrop): { width: string; height: string; left: string; top: string } {
	const share = cropShare(crop);
	const percent = (value: number) => `${+(value * 100).toFixed(4)}%`;
	return { width: percent(1 / share.w), height: percent(1 / share.h), left: percent(-crop.topLeft.x / share.w), top: percent(-crop.topLeft.y / share.h) };
}

/** The whole picture's size, given the size its cropped part is drawn at. */
export function uncropped(shown: Size, crop: PictureCrop | null | undefined): Size {
	const share = cropShare(crop);
	return { w: shown.w / share.w, h: shown.h / share.h };
}

/**
 * Where a picture drawn whole and centred in a box lies in it (CSS `object-fit: contain`). A block
 * is trimmed to this before its first crop, so the crop's edges are the picture's, not the bars beside it.
 */
export function containedPicture(box: Size, natural: Size): { x: number; y: number; w: number; h: number } {
	if (!(natural.w > 0 && natural.h > 0 && box.w > 0 && box.h > 0)) return { x: 0, y: 0, ...box };
	const scale = Math.min(box.w / natural.w, box.h / natural.h);
	const w = natural.w * scale;
	const h = natural.h * scale;
	return { x: (box.w - w) / 2, y: (box.h - h) / 2, w, h };
}

/** How tall the cropped part of a picture is at a width, in the picture's own proportions. */
export function croppedHeight(width: number, natural: Size, crop: PictureCrop | null | undefined): number {
	const share = cropShare(crop);
	return (width * natural.h * share.h) / (natural.w * share.w);
}
