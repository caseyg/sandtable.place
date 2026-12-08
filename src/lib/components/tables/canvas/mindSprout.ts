/**
 * The "+" handle of mind map mode, as MindNode has it on a phone: a round "+" stands on the side of
 * the selected node where its children go. Tap it and a child is added and takes the caret, as Tab
 * does. Drag it and a line curves out from the node after the finger; let go on the table and the
 * new node is made there, taking its place among the node's children by how high it was let go.
 * Carried over another node, the line snaps to that node instead, and letting go hangs it (with
 * everything under it) from the one the line came from.
 *
 * The mode's own module (`./mindMap`) does the building; this draws the handle and follows the drag.
 */
import { atom, Circle2d, OverlayUtil, Vec, type Atom, type Editor, type TLEventInfo, type TLOverlay, type TLPointerEventInfo, type TLShape, type TLShapeId } from 'tldraw';
import { growSide } from './mindMap';
import { steerState } from './voiceSteer';

/** What the handle needs of mind map mode. */
export interface SproutActions {
	/** Whether the handle shows: the table is in mind map mode and can be changed. */
	on(): boolean;
	/** A child of the node, made beside it, or where the handle was let go. */
	grow(from: TLShapeId, at?: { x: number; y: number }): void;
	/** `onto` hung from `from` instead of what it hangs from now. */
	hang(from: TLShapeId, onto: TLShapeId): void;
	canHang(from: TLShapeId, onto: TLShapeId): boolean;
	/** Whether a shape is a node of a mind map. */
	isNode(shape: TLShape | undefined): shape is TLShape;
}

const actions = new WeakMap<Editor, SproutActions>();

/** Mind map mode hands the handle what it builds with; the returned function takes it back. */
export function provideSprout(editor: Editor, given: SproutActions): () => void {
	actions.set(editor, given);
	return () => {
		if (actions.get(editor) === given) actions.delete(editor);
		cancel(editor);
	};
}

/** A child of the node made as a tap on its "+" makes one, when mind map mode is on and it is a node: the next-node buttons' 📝. False when it isn't. */
export function sproutGrow(editor: Editor, from: TLShapeId): boolean {
	const given = actions.get(editor);
	if (!given?.on() || !given.isNode(editor.getShape(from))) return false;
	given.grow(from);
	return true;
}

/** A drag of the handle under way: from which node, where the finger is (on the page), and the node it has snapped to. */
interface Drag {
	from: TLShapeId;
	side: 'left' | 'right';
	start: { x: number; y: number };
	at: { x: number; y: number };
	moved: boolean;
	onto?: TLShapeId;
	stop(): void;
}

const drags = new WeakMap<Editor, Atom<Drag | undefined>>();
function dragOf(editor: Editor): Atom<Drag | undefined> {
	let drag = drags.get(editor);
	if (!drag) drags.set(editor, (drag = atom<Drag | undefined>('mind sprout', undefined)));
	return drag;
}

function cancel(editor: Editor) {
	const drag = dragOf(editor).get();
	if (!drag) return;
	drag.stop();
	dragOf(editor).set(undefined);
	if (drag.onto) editor.setHintingShapes([]);
}

/** On screen: how far the handle stands out from the node's side, how large it is drawn, and how far around it a press still takes it. */
const OUT = 26, DRAWN = 11, REACH = { fine: 14, coarse: 22 };
/** How far a press must move to be a drag, not a tap; and how close to a node the line snaps to it. */
const SLOP = { fine: 4, coarse: 8 }, SNAP = 12;

type Box = { x: number; y: number; w: number; h: number };
type SproutOverlay = TLOverlay<{ node: Box; side: 'left' | 'right'; handle: { x: number; y: number }; reach: number; drag?: { at: { x: number; y: number }; onto?: Box } }>;

const box = (bounds: Box): Box => ({ x: bounds.x, y: bounds.y, w: bounds.w, h: bounds.h });
/** Where a line leaves a box's side, at its middle. */
const sideOf = (of: Box, side: 'left' | 'right') => ({ x: side === 'left' ? of.x : of.x + of.w, y: of.y + of.h / 2 });

/** The node under a page point, or within a few pixels of it, that the dragged line may snap to: the nearest, topmost first when it is under. */
function snapTarget(editor: Editor, drag: Drag, point: { x: number; y: number }, given: SproutActions): TLShapeId | undefined {
	const near = SNAP / editor.getZoomLevel();
	let best: { id: TLShapeId; far: number } | undefined;
	for (const shape of editor.getCurrentPageShapesSorted().slice().reverse()) {
		if (!given.isNode(shape) || shape.id === drag.from) continue;
		const bounds = editor.getShapePageBounds(shape);
		if (!bounds) continue;
		const far = Math.hypot(Math.max(bounds.minX - point.x, 0, point.x - bounds.maxX), Math.max(bounds.minY - point.y, 0, point.y - bounds.maxY));
		if (far > near || (best && best.far <= far)) continue;
		if (!given.canHang(drag.from, shape.id)) continue;
		best = { id: shape.id, far };
		if (!far) break;
	}
	return best?.id;
}

/** The handle's page position for a node's box. */
function handleAt(node: Box, side: 'left' | 'right', zoom: number) {
	const edge = sideOf(node, side);
	return { x: edge.x + (side === 'left' ? -OUT : OUT) / zoom, y: edge.y };
}

export class MindSproutOverlayUtil extends OverlayUtil<SproutOverlay> {
	static override type = 'mind-sprout';
	// Above tldraw's handles, so the "+" takes the press where it overlaps a sticky note's own.
	override options = { zIndex: 260 };

	override isActive(): boolean {
		return !!actions.get(this.editor)?.on();
	}

	override getOverlays(): SproutOverlay[] {
		const editor = this.editor, given = actions.get(editor);
		if (!given) return [];
		const zoom = editor.getZoomLevel();
		const coarse = editor.getInstanceState().isCoarsePointer;
		const drag = dragOf(editor).get();
		if (drag) {
			const node = editor.getShapePageBounds(drag.from);
			if (!node) return [];
			const onto = drag.onto ? editor.getShapePageBounds(drag.onto) : undefined;
			return [{ id: 'mind-sprout', type: 'mind-sprout', props: { node: box(node), side: drag.side, handle: handleAt(node, drag.side, zoom), reach: 0, drag: { at: drag.at, ...(onto ? { onto: box(onto) } : {}) } } }];
		}
		// Only at rest or while its words are written, not while things are carried, sized or turned; nor while a voice note steers.
		if (!editor.isInAny('select.idle', 'select.editing_shape') || steerState(editor).get()) return [];
		const shape = editor.getOnlySelectedShape();
		if (!given.isNode(shape ?? undefined) || !shape || editor.isShapeOrAncestorLocked(shape)) return [];
		const node = editor.getShapePageBounds(shape);
		if (!node) return [];
		const side = growSide(editor, shape.id);
		return [{ id: 'mind-sprout', type: 'mind-sprout', props: { node: box(node), side, handle: handleAt(node, side, zoom), reach: (coarse ? REACH.coarse : REACH.fine) / zoom } }];
	}

	override getGeometry(overlay: SproutOverlay) {
		const { handle, reach } = overlay.props;
		if (!reach) return null;
		return new Circle2d({ x: handle.x - reach, y: handle.y - reach, radius: reach, isFilled: true });
	}

	override getCursor() {
		return 'pointer' as const;
	}

	override onPointerDown(overlay: SproutOverlay, _info: TLPointerEventInfo): boolean {
		const editor = this.editor, given = actions.get(editor);
		const from = editor.getOnlySelectedShapeId();
		if (!given || !from) return false;
		cancel(editor);
		const start = editor.inputs.getCurrentScreenPoint().clone();
		const slop = editor.getInstanceState().isCoarsePointer ? SLOP.coarse : SLOP.fine;
		const onEvent = (info: TLEventInfo) => {
			const drag = dragOf(editor).get();
			if (!drag) return;
			if (info.type === 'pointer' && info.name === 'pointer_move') {
				const point = editor.inputs.getCurrentPagePoint();
				const moved = drag.moved || Vec.Dist(editor.inputs.getCurrentScreenPoint(), start) > slop;
				const onto = moved ? snapTarget(editor, drag, point, given) : undefined;
				if (onto !== drag.onto) editor.setHintingShapes(onto ? [onto] : []);
				dragOf(editor).set({ ...drag, at: { x: point.x, y: point.y }, moved, onto });
			} else if (info.type === 'pointer' && info.name === 'pointer_up') {
				cancel(editor);
				if (!drag.moved) given.grow(drag.from);
				else if (drag.onto) given.hang(drag.from, drag.onto);
				else given.grow(drag.from, drag.at);
			} else if (info.type === 'misc' && (info.name === 'cancel' || info.name === 'interrupt')) cancel(editor);
		};
		editor.on('event', onEvent);
		const point = editor.inputs.getCurrentPagePoint();
		dragOf(editor).set({ from, side: overlay.props.side, start: { x: start.x, y: start.y }, at: { x: point.x, y: point.y }, moved: false, stop: () => editor.off('event', onEvent) });
		return true;
	}

	override render(ctx: CanvasRenderingContext2D, overlays: SproutOverlay[]): void {
		const marks = overlays[0]?.props;
		if (!marks) return;
		const editor = this.editor;
		const px = 1 / editor.getZoomLevel();
		const ink = editor.getCurrentTheme().colors[editor.getColorMode()].selectionStroke;
		const from = sideOf(marks.node, marks.side);
		ctx.save();
		ctx.lineCap = 'round';
		ctx.strokeStyle = ink;
		const drag = marks.drag;
		if (drag?.onto || (drag && Vec.Dist(drag.at, marks.handle) > DRAWN * px)) {
			// The line the new node's arrow will take, curving from the node's side to the finger, or to the node it snaps to.
			const onto = drag.onto;
			const goesLeft = onto ? onto.x + onto.w / 2 < marks.node.x + marks.node.w / 2 : drag.at.x < from.x;
			const start = sideOf(marks.node, goesLeft ? 'left' : 'right');
			const end = onto ? sideOf(onto, goesLeft ? 'right' : 'left') : drag.at;
			const bend = (end.x - start.x) / 2;
			ctx.lineWidth = 3 * px;
			ctx.beginPath();
			ctx.moveTo(start.x, start.y);
			ctx.bezierCurveTo(start.x + bend, start.y, end.x - bend, end.y, end.x, end.y);
			ctx.stroke();
			if (onto) {
				// The node it will hang from the line: ringed, with a dot where the line meets it.
				const pad = 6 * px;
				ctx.beginPath();
				ctx.roundRect(onto.x - pad, onto.y - pad, onto.w + pad * 2, onto.h + pad * 2, 8 * px);
				ctx.fillStyle = ink;
				ctx.globalAlpha = 0.1;
				ctx.fill();
				ctx.globalAlpha = 1;
				ctx.lineWidth = 2 * px;
				ctx.stroke();
				ctx.beginPath();
				ctx.arc(end.x, end.y, 5 * px, 0, Math.PI * 2);
				ctx.fillStyle = ink;
				ctx.fill();
			} else plus(ctx, drag.at, DRAWN * 1.25 * px, ink, px);
		} else {
			// At rest: a short stub from the node's side to the "+".
			const out = marks.side === 'left' ? -1 : 1;
			ctx.lineWidth = 2 * px;
			ctx.beginPath();
			ctx.moveTo(from.x, from.y);
			ctx.lineTo(marks.handle.x - out * DRAWN * px, marks.handle.y);
			ctx.stroke();
			plus(ctx, marks.handle, DRAWN * px, ink, px);
		}
		ctx.restore();
	}
}

/** A round "+" button. */
function plus(ctx: CanvasRenderingContext2D, at: { x: number; y: number }, radius: number, ink: string, px: number) {
	ctx.beginPath();
	ctx.arc(at.x, at.y, radius, 0, Math.PI * 2);
	ctx.fillStyle = ink;
	ctx.shadowColor = 'rgb(0 0 0 / 0.25)';
	ctx.shadowBlur = 4 * px;
	ctx.shadowOffsetY = 1 * px;
	ctx.fill();
	ctx.shadowColor = 'transparent';
	ctx.strokeStyle = '#fff';
	ctx.lineWidth = 2 * px;
	ctx.lineCap = 'round';
	const arm = radius * 0.5;
	ctx.beginPath();
	ctx.moveTo(at.x - arm, at.y);
	ctx.lineTo(at.x + arm, at.y);
	ctx.moveTo(at.x, at.y - arm);
	ctx.lineTo(at.x, at.y + arm);
	ctx.stroke();
}
