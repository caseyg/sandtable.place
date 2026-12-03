/**
 * Dragging a node of a mind map, as MindNode draws it: the line from the node it hangs from stays
 * joined to it the whole way, a soft curve that follows the finger; its siblings stay still until it
 * is let go. Carried onto another node, the line leaves its old parent and curves from that node
 * instead, to say the node will hang from it once let go. Carried away from everything, no line.
 *
 * `./mindMap` follows the drag and says what to draw here (`mindDragState`); this draws the line,
 * and keeps the node's real arrow out of sight while the drawn one stands in for it.
 */
import { atom, OverlayUtil, type Atom, type Editor, type TLOverlay, type TLShape, type TLShapeId } from 'tldraw';

/** A node being dragged: the node, the one its line comes from, whether that is a new parent it will hang from, and the arrows into it kept out of sight meanwhile. */
export interface MindDrag {
	node: TLShapeId;
	from?: TLShapeId;
	onto: boolean;
	hidden: TLShapeId[];
	/** The colour and weight of the line it stands in for, as tldraw names them. */
	color?: string;
	size?: string;
	/** Where it will land among its siblings once let go: a mark across the gap it will take. */
	slot?: { x: number; y: number; w: number };
	/**
	 * The rest of a group carried with it (several nodes selected and dragged together): the top of each
	 * other branch, and the node its line comes from while it still hangs where it did. Onto another
	 * node, every one of them is drawn hanging from that node instead; come off, none has a line.
	 */
	also?: { node: TLShapeId; from?: TLShapeId }[];
}

const states = new WeakMap<Editor, Atom<MindDrag | undefined>>();

export function mindDragState(editor: Editor): Atom<MindDrag | undefined> {
	let state = states.get(editor);
	if (!state) states.set(editor, (state = atom<MindDrag | undefined>('mind drag', undefined)));
	return state;
}

/** For tldraw's `getShapeVisibility`: the arrow a dragged node's drawn line stands in for is hidden until it is let go. */
export function mindDragVisibility(shape: TLShape, editor: Editor): 'hidden' | undefined {
	return mindDragState(editor).get()?.hidden.includes(shape.id) ? 'hidden' : undefined;
}

type Box = { x: number; y: number; w: number; h: number };
type DragOverlay = TLOverlay<{ node: Box; from: Box; onto: boolean; color?: string; size?: string; slot?: MindDrag['slot']; also: { node: Box; from: Box }[] }>;

/** tldraw's stroke widths, on the page. */
const STROKES: Record<string, number> = { s: 2, m: 3.5, l: 5, xl: 10 };

const box = (bounds: Box): Box => ({ x: bounds.x, y: bounds.y, w: bounds.w, h: bounds.h });

/** The line from one box to another, leaving and arriving level (MindNode's curve), from the side facing it. */
export function curve(ctx: CanvasRenderingContext2D, from: Box, to: Box): { x: number; y: number } {
	const left = to.x + to.w / 2 < from.x + from.w / 2;
	const a = { x: left ? from.x : from.x + from.w, y: from.y + from.h / 2 };
	const b = { x: left ? to.x + to.w : to.x, y: to.y + to.h / 2 };
	const bend = Math.max(Math.abs(b.x - a.x) / 2, 24) * (left ? -1 : 1);
	ctx.beginPath();
	ctx.moveTo(a.x, a.y);
	ctx.bezierCurveTo(a.x + bend, a.y, b.x - bend, b.y, b.x, b.y);
	ctx.stroke();
	return b;
}

export class MindDragOverlayUtil extends OverlayUtil<DragOverlay> {
	static override type = 'mind-drag';
	override options = { zIndex: 250 };

	override isActive(): boolean {
		return !!mindDragState(this.editor).get();
	}

	override getOverlays(): DragOverlay[] {
		const editor = this.editor, drag = mindDragState(editor).get();
		const node = drag && editor.getShapePageBounds(drag.node);
		const from = drag?.from && editor.getShapePageBounds(drag.from);
		if (!drag || !node || !from) return [];
		// The rest of a carried group: onto a node, all hang from it; otherwise each from where it hangs now.
		const also = (drag.also ?? []).flatMap((one) => {
			const at = editor.getShapePageBounds(one.node), source = drag.onto ? from : one.from && editor.getShapePageBounds(one.from);
			return at && source ? [{ node: box(at), from: box(source) }] : [];
		});
		return [{ id: 'mind-drag', type: 'mind-drag', props: { node: box(node), from: box(from), onto: drag.onto, color: drag.color, size: drag.size, slot: drag.slot, also } }];
	}

	override render(ctx: CanvasRenderingContext2D, overlays: DragOverlay[]): void {
		const marks = overlays[0]?.props;
		if (!marks) return;
		const editor = this.editor;
		const px = 1 / editor.getZoomLevel();
		const mode = editor.getColorMode();
		const colors = editor.getCurrentTheme().colors[mode] as unknown as Record<string, { solid?: string } | string | undefined>;
		const named = marks.color ? colors[marks.color] : undefined;
		const line = (typeof named === 'object' && named?.solid) || (typeof colors.text === 'string' ? colors.text : mode === 'dark' ? '#f2f2f2' : '#1d1d1d');
		const ink = editor.getCurrentTheme().colors[mode].selectionStroke;
		ctx.save();
		ctx.lineCap = 'round';
		if (marks.onto) {
			// About to hang from another node: that node is ringed and the line, in the selection's colour, comes from it.
			const pad = 6 * px, ring = marks.from;
			ctx.beginPath();
			ctx.roundRect(ring.x - pad, ring.y - pad, ring.w + pad * 2, ring.h + pad * 2, 8 * px);
			ctx.fillStyle = ink;
			ctx.globalAlpha = 0.1;
			ctx.fill();
			ctx.globalAlpha = 1;
			ctx.strokeStyle = ink;
			ctx.lineWidth = 2 * px;
			ctx.stroke();
			ctx.lineWidth = 3 * px;
			ctx.fillStyle = ink;
			for (const node of [marks.node, ...marks.also.map((one) => one.node)]) {
				const end = curve(ctx, marks.from, node);
				ctx.beginPath();
				ctx.arc(end.x, end.y, 4.5 * px, 0, Math.PI * 2);
				ctx.fill();
			}
		} else {
			// Still hanging where it did: its own line, drawn as the tree draws it, following along.
			ctx.strokeStyle = line;
			ctx.lineWidth = STROKES[marks.size ?? 's'] ?? 2;
			curve(ctx, marks.from, marks.node);
			for (const one of marks.also) curve(ctx, one.from, one.node);
			// The place it will take among its siblings: a bar across the gap, with a dot where its line will meet it.
			const slot = marks.slot;
			if (slot) {
				const thick = 3 * px;
				ctx.fillStyle = ink;
				ctx.beginPath();
				ctx.roundRect(slot.x, slot.y - thick / 2, slot.w, thick, thick / 2);
				ctx.fill();
				ctx.beginPath();
				ctx.arc(slot.x, slot.y, 4.5 * px, 0, Math.PI * 2);
				ctx.fill();
			}
		}
		ctx.restore();
	}
}
