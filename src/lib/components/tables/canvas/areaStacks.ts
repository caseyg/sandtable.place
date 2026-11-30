/**
 * Areas that stack what they hold (`$lib/table-stack`), on the canvas. An area set to a row or a
 * column keeps its things in a line as the table changes: something dragged over it is taken in by
 * tldraw (frames take what is dragged onto them, and let go of what is dragged off), a mark shows
 * the place it would take, and let go it drops into that place. Dragging within the line reorders
 * it. Areas in areas each keep their own layout, and an area that changes size is settled into the
 * one above.
 *
 * Nothing moves while something is in hand: a line that opened as it was passed over would carry
 * the area being aimed at (one inside it, say) out from under the pointer. Otherwise the line is
 * put right after every change rather than from the pointer, so anything that changes a table (a
 * drop, typing that makes a note taller, the chat, undo) leaves it in order.
 */
import { onTableChange } from './tableChanges';
import { Box, OverlayUtil, createShapeId, renderPlaintextFromRichText, type Editor, type TLEventInfo, type TLOverlay, type TLShape, type TLShapeId, type TLShapePartial } from 'tldraw';
import { AREA_LAYOUT, STACK_GAP, STACK_PAD, areaLayoutOf, settleStacks, sharedAreaLayout, stackMark, type AreaLayout, type StackBox, type StackNode } from '$lib/table-stack';

/** What takes a place in a line; arrows and drawings run over things. */
const SOLID = (shape: TLShape) => !['arrow', 'draw', 'line', 'highlight'].includes(shape.type);
const isArea = (shape: TLShape | undefined): shape is TLShape => shape?.type === 'frame';
const short = (id: string) => id.replace(/^shape:/, '');
const full = (id: string) => `shape:${id}` as TLShapeId;

/** Whether an area sets out what it holds itself: nothing else should place its things or fit it. */
export const stacks = (shape: TLShape | undefined) => isArea(shape) && areaLayoutOf(shape.meta) !== 'free';

/**
 * The areas a selection speaks for: the areas selected, or, when none is, the one area that holds
 * everything selected.
 */
export function selectedAreas(editor: Editor): TLShape[] {
	const selected = editor.getSelectedShapes();
	const areas = selected.filter(isArea);
	if (areas.length || !selected.length) return areas;
	const parent = editor.getShape(selected[0].parentId as TLShapeId);
	return isArea(parent) && selected.every((shape) => shape.parentId === parent.id) ? [parent] : [];
}

/** The layout of those areas: one of the three, `mixed`, or nothing when the selection speaks for no area. */
export const selectedAreaLayout = (editor: Editor) => sharedAreaLayout(selectedAreas(editor).map((shape) => areaLayoutOf(shape.meta)));

/** Sets those areas' layout; one undo takes the change and the moves it makes back. */
export function setAreaLayout(editor: Editor, layout: AreaLayout) {
	const areas = selectedAreas(editor).filter((shape) => areaLayoutOf(shape.meta) !== layout);
	if (!areas.length) return;
	editor.markHistoryStoppingPoint('area layout');
	editor.updateShapes(areas.map((shape) => ({ id: shape.id, type: shape.type, meta: { ...shape.meta, [AREA_LAYOUT]: layout } })));
}

/** A shape's box in its parent: an area's is its body alone, not the name above it. */
function localBox(editor: Editor, shape: TLShape): Box {
	const { w, h } = shape.props as { w: number; h: number };
	const rect = isArea(shape) ? new Box(0, 0, w, h) : editor.getShapeGeometry(shape).bounds;
	return Box.FromPoints(editor.getShapeLocalTransform(shape).applyToPoints(rect.corners));
}

/** The middle of these shapes together, in their parent. */
const middleOf = (editor: Editor, shapes: TLShape[]) => Box.Common(shapes.map((shape) => localBox(editor, shape))).center;

/**
 * While things are dragged over a stacking area (tldraw has made them its own by then): the line,
 * on the page, across the gap they would open if let go now.
 */
export function dropMark(editor: Editor): { a: { x: number; y: number }; b: { x: number; y: number } } | undefined {
	// Over a block that would take what is held (it is outlined, `./dropLinks`), nothing joins the line.
	if (!editor.isIn('select.translating') || editor.getHintingShapeIds().length) return undefined;
	const carried = editor.getSelectedShapes().filter(SOLID);
	const area = carried.length ? editor.getShape(carried[0].parentId as TLShapeId) : undefined;
	if (!area || !stacks(area) || area.rotation !== 0 || !carried.every((shape) => shape.parentId === area.id)) return undefined;
	const layout = areaLayoutOf(area.meta);
	const inHand = new Set(carried.map((shape) => shape.id));
	const line: StackBox[] = editor.getSortedChildIdsForParent(area.id).flatMap((id) => {
		const shape = editor.getShape(id);
		if (!shape || inHand.has(id) || !SOLID(shape)) return [];
		const box = localBox(editor, shape);
		return [{ id: short(id), x: box.x, y: box.y, w: box.w, h: box.h }];
	});
	const middle = middleOf(editor, carried);
	const mark = stackMark(line, layout, layout === 'row' ? middle.x : middle.y, area.props as { w: number; h: number });
	const toPage = editor.getShapePageTransform(area);
	return { a: toPage.applyToPoint(mark.a), b: toPage.applyToPoint(mark.b) };
}

type AreaDropOverlay = TLOverlay<{ a: { x: number; y: number }; b: { x: number; y: number } }>;

/** Draws `dropMark`: a bar in the selection's colour where what is held would go. */
export class AreaDropOverlayUtil extends OverlayUtil<AreaDropOverlay> {
	static override type = 'area-drop';
	override options = { zIndex: 250 };

	override isActive(): boolean {
		return !this.editor.getIsReadonly() && this.editor.isIn('select.translating');
	}

	override getOverlays(): AreaDropOverlay[] {
		const mark = dropMark(this.editor);
		return mark ? [{ id: 'area-drop', type: 'area-drop', props: mark }] : [];
	}

	override render(ctx: CanvasRenderingContext2D, overlays: AreaDropOverlay[]): void {
		const mark = overlays[0]?.props;
		if (!mark) return;
		const editor = this.editor;
		ctx.save();
		ctx.strokeStyle = editor.getCurrentTheme().colors[editor.getColorMode()].selectionStroke;
		ctx.lineWidth = 4 / editor.getZoomLevel();
		ctx.lineCap = 'round';
		ctx.beginPath();
		ctx.moveTo(mark.a.x, mark.a.y);
		ctx.lineTo(mark.b.x, mark.b.y);
		ctx.stroke();
		ctx.restore();
	}
}

/**
 * Things dropped onto a block make an area of it, with them inside, stacked in a column (Plectica's
 * way of giving a card parts). A sticky note or a text block becomes the area itself: its words are
 * the area's name, and arrows tied to it are tied to the area. Anything else (a card, a picture,
 * words too long for a name) stays, as the first thing in the new area, which takes a card's title. Answers the area's id.
 */
export function nestInArea(editor: Editor, targetId: TLShapeId, ids: TLShapeId[]): TLShapeId | undefined {
	const target = editor.getShape(targetId), bounds = target && editor.getShapePageBounds(target);
	const things = ids.map((id) => editor.getShape(id)).filter((shape): shape is TLShape => !!shape && shape.id !== targetId);
	if (!target || !bounds || !things.length) return undefined;
	const rich = (target.props as { richText?: Parameters<typeof renderPlaintextFromRichText>[1] }).richText;
	const words = (target.type === 'note' || target.type === 'text') && rich ? renderPlaintextFromRichText(editor, rich).replace(/\s+/g, ' ').trim() : '';
	const named = !!words && words.length <= 120;
	// A card stays, and lends the area its title.
	const title = String((target.props as { title?: unknown }).title ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);
	const id = createShapeId();
	editor.run(() => {
		editor.createShape({ id, type: 'frame', x: bounds.x, y: bounds.y, props: { w: Math.max(120, bounds.w), h: Math.max(120, bounds.h), name: named ? words : title, color: 'white' }, meta: { [AREA_LAYOUT]: 'column' } });
		if (editor.getShape(id)!.parentId !== target.parentId) editor.reparentShapes([id], target.parentId);
		// An area is drawn under what it holds, and under arrows that cross it.
		editor.sendToBack([id]);
		if (named) {
			for (const binding of editor.getBindingsToShape(target.id, 'arrow')) editor.createBinding({ type: 'arrow', fromId: binding.fromId, toId: id, props: binding.props });
			editor.deleteShapes([target.id]);
		} else editor.reparentShapes([target], id);
		editor.reparentShapes(things, id);
		// Set down in the order they will stand: what was dropped on first, then what was dropped, as they lay.
		let y = STACK_PAD;
		const line = [...(named ? [] : [target]), ...things.toSorted((a, b) => (editor.getShapePageBounds(a)?.y ?? 0) - (editor.getShapePageBounds(b)?.y ?? 0))];
		editor.updateShapes(line.map((shape) => {
			const now = editor.getShape(shape.id)!, box = localBox(editor, now);
			const update = { id: now.id, type: now.type, x: now.x + STACK_PAD - box.x, y: now.y + y - box.y };
			y += box.h + STACK_GAP;
			return update;
		}));
	});
	return id;
}

/** How long a thing takes to travel to its place. */
const TRAVEL = 160;

interface Travel {
	start: { x: number; y: number };
	end: { x: number; y: number };
	/** Where this last put it; anything else moving it (an undo, a hand) takes over. */
	last: { x: number; y: number };
	elapsed: number;
}

/**
 * Keeps every stacking area on the table in order. Answers the way to stop, and `settle`, which
 * puts them right at once without showing the travel (a table as it opens).
 */
export function installAreaStacks(editor: Editor): { off: () => void; settle: () => void } {
	const travels = new Map<TLShapeId, Travel>();
	let busy = false;
	/** What was last in hand: let go, those things take one place in a line between them. */
	let hand: TLShapeId[] = [];

	const there = (shape: TLShape, at: { x: number; y: number }) => Math.abs(shape.x - at.x) < 0.01 && Math.abs(shape.y - at.y) < 0.01;

	function run(animate: boolean) {
		const roots = editor.getCurrentPageShapes().filter((shape) => isArea(shape) && !isArea(editor.getShape(shape.parentId as TLShapeId)));
		if (!editor.getCurrentPageShapes().some(stacks)) return void travels.clear();
		// Let go together into one stacking area, things go where their shared middle is.
		const order = new Map<TLShapeId, { x: number; y: number }>();
		const dropped = hand.map((id) => editor.getShape(id)).filter((shape): shape is TLShape => !!shape && stacks(editor.getShape(shape.parentId as TLShapeId)));
		hand = [];
		for (const parent of new Set(dropped.map((shape) => shape.parentId))) {
			const group = dropped.filter((shape) => shape.parentId === parent);
			const middle = middleOf(editor, group);
			if (group.length > 1) for (const shape of group) order.set(shape.id, { x: middle.x, y: middle.y });
		}
		/** How far each shape's x and y stand from the corner of its box. */
		const origins = new Map<string, { x: number; y: number }>();

		const nodeOf = (shape: TLShape): StackNode => {
			const travel = travels.get(shape.id);
			if (travel && !there(shape, travel.last)) travels.delete(shape.id);
			// A thing still travelling counts as standing where it is going.
			const at = travels.get(shape.id)?.end ?? { x: shape.x, y: shape.y };
			const box = localBox(editor, shape);
			origins.set(short(shape.id), { x: shape.x - box.x, y: shape.y - box.y });
			const node: StackNode = { id: short(shape.id), x: box.x + at.x - shape.x, y: box.y + at.y - shape.y, w: box.w, h: box.h, ...(order.has(shape.id) ? { order: order.get(shape.id) } : {}) };
			// (A turned area is a thing in a line like any other; it doesn't keep one.)
			if (!isArea(shape) || shape.rotation !== 0) return node;
			const held = editor.getSortedChildIdsForParent(shape.id).map((id) => editor.getShape(id)!).filter(SOLID);
			return { ...node, layout: areaLayoutOf(shape.meta), children: held.map(nodeOf) };
		};

		const plan = settleStacks(roots.map(nodeOf));
		if (!plan.moves.size && !plan.sizes.size) return;
		const still = !animate || editor.user.getAnimationSpeed() === 0;
		const back: TLShapePartial[] = [];
		editor.run(() => {
			editor.updateShapes([...plan.sizes].map(([id, size]) => ({ id: full(id), type: 'frame', props: size })));
			const moves = [...plan.moves].flatMap(([id, place]) => {
				const shape = editor.getShape(full(id)), origin = origins.get(id);
				if (!shape || !origin) return [];
				const end = { x: place.x + origin.x, y: place.y + origin.y };
				const start = { x: shape.x, y: shape.y };
				if (still) travels.delete(shape.id);
				else {
					travels.set(shape.id, { start, end, last: start, elapsed: 0 });
					back.push({ id: shape.id, type: shape.type, ...start });
				}
				return [{ id: shape.id, type: shape.type, ...end }];
			});
			editor.updateShapes(moves);
		});
		// The change is whole in undo; the travel there is shown outside it.
		if (back.length) editor.run(() => editor.updateShapes(back), { history: 'ignore' });
	}

	function settle(animate: boolean) {
		if (busy) return;
		busy = true;
		try { run(animate); } finally { busy = false; }
	}

	function tick(ms: number) {
		if (!travels.size || busy) return;
		const updates: TLShapePartial[] = [];
		for (const [id, travel] of travels) {
			const shape = editor.getShape(id);
			if (!shape || !there(shape, travel.last)) { travels.delete(id); continue; }
			travel.elapsed += ms;
			const t = Math.min(1, travel.elapsed / TRAVEL), eased = 1 - (1 - t) ** 3;
			travel.last = t >= 1 ? travel.end : { x: travel.start.x + (travel.end.x - travel.start.x) * eased, y: travel.start.y + (travel.end.y - travel.start.y) * eased };
			updates.push({ id, type: shape.type, ...travel.last });
			if (t >= 1) travels.delete(id);
		}
		if (!updates.length) return;
		busy = true;
		try { editor.run(() => editor.updateShapes(updates), { history: 'ignore' }); } finally { busy = false; }
	}

	// Only a change to the table's things can put a stack out of order: moving the view or the pointer can't.
	let changed = true;
	const offMark = onTableChange(editor, () => { changed = true; });
	const offChange = editor.sideEffects.registerOperationCompleteHandler(() => {
		// A table only looked at is as it was saved; a drag, a resize or a turn is settled when it ends.
		if (!changed || busy || editor.getIsReadonly() || editor.isInAny('select.translating', 'select.resizing', 'select.rotating')) return;
		changed = false;
		settle(true);
	});
	// Let go, a thing is no longer in hand: it goes to the place kept for it.
	let timer: ReturnType<typeof setTimeout> | undefined;
	const onEvent = (info: TLEventInfo) => {
		if (info.type === 'pointer' && info.name === 'pointer_move' && editor.isIn('select.translating')) hand = editor.getSelectedShapeIds();
		const ended = (info.type === 'pointer' && info.name === 'pointer_up') || (info.type === 'misc' && (info.name === 'cancel' || info.name === 'complete' || info.name === 'interrupt'));
		if (!ended || editor.getIsReadonly()) return;
		clearTimeout(timer);
		timer = setTimeout(() => settle(true));
	};
	editor.on('event', onEvent);
	editor.on('tick', tick);

	return {
		off: () => { offMark(); offChange(); editor.off('event', onEvent); editor.off('tick', tick); clearTimeout(timer); travels.clear(); },
		settle: () => settle(false)
	};
}
