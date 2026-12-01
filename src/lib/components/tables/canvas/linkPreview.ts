/**
 * The lines Link would draw, shown while its button is hovered: dashed and faint, from the edge of one
 * block to the edge of the other, with the heads the arrows will have. Drawn over the table only
 * here, never put in it, so nobody else sees them and undo doesn't either.
 */
import { atom, OverlayUtil, type Atom, type Editor, type TLOverlay, type TLShape } from 'tldraw';
import type { LinkLine } from '$lib/page-links';

const previews = new WeakMap<Editor, Atom<LinkLine[]>>();

/** The lines to preview on this editor; empty shows none. */
export function linkPreview(editor: Editor): Atom<LinkLine[]> {
	let state = previews.get(editor);
	if (!state) previews.set(editor, (state = atom<LinkLine[]>('link preview', [])));
	return state;
}

type Box = { x: number; y: number; w: number; h: number };
type Point = { x: number; y: number };
type PreviewOverlay = TLOverlay<{ lines: { a: Point; b: Point; both: boolean }[] }>;

const shapeId = (id: string) => (id.startsWith('shape:') ? id : `shape:${id}`) as TLShape['id'];
const INK = '#4dabf7';

/** Where the line from one box's middle toward a point leaves the box. */
export function edgeToward(box: Box, toward: Point, pad = 0): Point {
	const centre = { x: box.x + box.w / 2, y: box.y + box.h / 2 };
	const dx = toward.x - centre.x, dy = toward.y - centre.y;
	if (!dx && !dy) return centre;
	const scale = Math.min(dx ? (box.w / 2 + pad) / Math.abs(dx) : Infinity, dy ? (box.h / 2 + pad) / Math.abs(dy) : Infinity);
	return { x: centre.x + dx * scale, y: centre.y + dy * scale };
}

function head(ctx: CanvasRenderingContext2D, tip: Point, from: Point, size: number) {
	const angle = Math.atan2(tip.y - from.y, tip.x - from.x);
	ctx.beginPath();
	ctx.moveTo(tip.x - size * Math.cos(angle - 0.45), tip.y - size * Math.sin(angle - 0.45));
	ctx.lineTo(tip.x, tip.y);
	ctx.lineTo(tip.x - size * Math.cos(angle + 0.45), tip.y - size * Math.sin(angle + 0.45));
	ctx.stroke();
}

export class LinkPreviewOverlayUtil extends OverlayUtil<PreviewOverlay> {
	static override type = 'link-preview';
	override options = { zIndex: 230 };

	override isActive(): boolean {
		return linkPreview(this.editor).get().length > 0;
	}

	override getOverlays(): PreviewOverlay[] {
		const lines = linkPreview(this.editor).get().flatMap((line) => {
			const from = this.editor.getShapePageBounds(shapeId(line.from));
			const to = this.editor.getShapePageBounds(shapeId(line.to));
			if (!from || !to) return [];
			const pad = 6 / this.editor.getZoomLevel();
			return [{ a: edgeToward(from, to.center, pad), b: edgeToward(to, from.center, pad), both: line.both }];
		});
		return lines.length ? [{ id: 'link-preview', type: 'link-preview', props: { lines } }] : [];
	}

	override render(ctx: CanvasRenderingContext2D, overlays: PreviewOverlay[]): void {
		const lines = overlays[0]?.props.lines;
		if (!lines?.length) return;
		const px = 1 / this.editor.getZoomLevel();
		ctx.save();
		ctx.strokeStyle = INK;
		ctx.lineCap = 'round';
		ctx.lineJoin = 'round';
		ctx.lineWidth = 2.5 * px;
		for (const { a, b, both } of lines) {
			ctx.setLineDash([8 * px, 6 * px]);
			ctx.beginPath();
			ctx.moveTo(a.x, a.y);
			ctx.lineTo(b.x, b.y);
			ctx.stroke();
			ctx.setLineDash([]);
			head(ctx, b, a, 14 * px);
			if (both) head(ctx, a, b, 14 * px);
		}
		ctx.restore();
	}
}
