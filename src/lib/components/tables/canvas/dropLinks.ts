/**
 * Dropping onto a block. Something carried over a block and let go there makes an area of that
 * block with the dropped thing inside it (`nestInArea` in `./areaStacks`), in the same step to undo
 * as the drag. In mind map mode, where arrows are the structure, a drop moves a node instead, as
 * MindNode does: whatever is let go on a node (a text block, a sticky, a picture, a block) leaves
 * the node it hung from and hangs from this one, with everything under it, and both trees are set
 * out again. A node can't be dropped on one of its own children.
 */
import { getArrowBindings, type Editor, type TLArrowShape, type TLEventInfo, type TLNoteShape, type TLShape, type TLShapeId } from 'tldraw';
import { BLOCK_SHAPE } from '$lib/tables';
import { besideSpot, type Box } from '$lib/table-layout';
import { areaLayoutOf, stackDropOnto } from '$lib/table-stack';
import { nestInArea, stacks } from './areaStacks';
import { mindDragState } from './mindDrag';

export interface DropLinkDeps {
	/** Ties two things with an arrow. */
	connect(editor: Editor, from: TLShapeId, to: TLShapeId): void;
	/** Shows things travelling to where they now stand from where they stood. */
	glide(editor: Editor, from: Map<TLShapeId, { x: number; y: number }>): void;
	/** After a join: lets a layout that is being kept (mind map mode) set the joined things out. Answers whether it did. */
	layOut?(editor: Editor, target: TLShapeId): boolean;
	/** Whether a drop joins by an arrow (mind map mode) instead of making an area. */
	joins?(editor: Editor): boolean;
}

/** What can be dropped onto, and what can be dropped, to make an area. */
const NESTS = (shape: TLShape) => JOINS(shape) || shape.type === 'text' || shape.type === 'geo';

/**
 * What a drop at a point would land on, topmost first, leaving out what is carried: any block when
 * drops make areas, a sticky note when they join. Text let go on text is left alone (the two become
 * one, `./textBlocks`). In an area that stacks what it holds, to any depth, the middle of a block
 * takes the drop and its ends along the line don't: let go there, a thing joins the line beside it.
 */
export function dropTarget(editor: Editor, point: { x: number; y: number }, carried: TLShapeId[], deps: DropLinkDeps): TLShape | undefined {
	if (deps.joins?.(editor)) return carried.every((id) => isNode(editor.getShape(id))) ? nodeAt(editor, point, [...carried, ...descendantsOf(editor, carried)]) : undefined;
	const things = carried.map((id) => editor.getShape(id)).filter((shape): shape is TLShape => !!shape);
	if (!things.every(NESTS)) return undefined;
	const under = editor.getCurrentPageShapesSorted().findLast((shape) => shape.type !== 'frame' && !['arrow', 'draw', 'line', 'highlight'].includes(shape.type) && !carried.includes(shape.id) && !!editor.getShapePageBounds(shape)?.containsPoint(point));
	if (!under || !NESTS(under)) return undefined;
	const area = editor.getShape(under.parentId as TLShapeId);
	if (area && stacks(area)) {
		const layout = areaLayoutOf(area.meta), box = editor.getShapePageBounds(under)!;
		if (!stackDropOnto({ id: under.id, x: box.x, y: box.y, w: box.w, h: box.h }, layout, layout === 'row' ? point.x : point.y)) return undefined;
	}
	return under.type === 'text' && things.every((shape) => shape.type === 'text') ? undefined : under;
}

/** Things already on the table, let go on a block: an area is made of it with them inside, or, where drops join, they are tied to the note. */
export function dropOnto(editor: Editor, ids: TLShapeId[], target: TLShapeId, deps: DropLinkDeps): boolean {
	if (deps.joins?.(editor)) return moveUnder(editor, ids, target, deps);
	return !!nestInArea(editor, target, ids);
}

/** What joins a sticky when dropped on it: pictures, the site's blocks, and other stickies. */
const JOINS = (shape: TLShape) => shape.type === 'note' || shape.type === 'image' || shape.type === BLOCK_SHAPE;
const short = (id: string) => id.replace(/^shape:/, '');

/**
 * The sticky note under a point, topmost first, leaving out what is being carried. A note in an
 * area that stacks what it holds takes no drops: something let go there is joining the line.
 */
export function noteAt(editor: Editor, point: { x: number; y: number }, carried: TLShapeId[] = []): TLNoteShape | undefined {
	return editor.getCurrentPageShapesSorted().findLast((shape): shape is TLNoteShape => shape.type === 'note' && !carried.includes(shape.id) && !stacks(editor.getShape(shape.parentId as TLShapeId)) && !!editor.getShapePageBounds(shape)?.containsPoint(point));
}

/** What can be a node of a mind map: anything that takes up room. Arrows are its lines; drawings and areas aren't nodes. */
const isNode = (shape: TLShape | undefined): shape is TLShape => !!shape && !['arrow', 'draw', 'line', 'highlight', 'frame'].includes(shape.type);

/** The node under a point, topmost first, leaving out `carried`. A node in an area that stacks what it holds takes no drops. */
function nodeAt(editor: Editor, point: { x: number; y: number }, carried: TLShapeId[]): TLShape | undefined {
	return editor.getCurrentPageShapesSorted().findLast((shape) => isNode(shape) && !carried.includes(shape.id) && !stacks(editor.getShape(shape.parentId as TLShapeId)) && !!editor.getShapePageBounds(shape)?.containsPoint(point));
}

/** Arrows tied at both ends, as [from, to, arrow]. */
function ties(editor: Editor): [TLShapeId, TLShapeId, TLShapeId][] {
	return editor.getCurrentPageShapes().filter((shape): shape is TLArrowShape => shape.type === 'arrow').flatMap((arrow) => {
		const ends = getArrowBindings(editor, arrow);
		return ends.start && ends.end && ends.start.toId !== ends.end.toId ? [[ends.start.toId, ends.end.toId, arrow.id] as [TLShapeId, TLShapeId, TLShapeId]] : [];
	});
}

/** Everything that hangs from these nodes by arrows, to any depth, leaving out the nodes themselves. */
export function descendantsOf(editor: Editor, ids: TLShapeId[]): TLShapeId[] {
	const links = ties(editor), found = new Set(ids), out: TLShapeId[] = [];
	for (let grew = true; grew; ) {
		grew = false;
		for (const [from, to] of links) if (found.has(from) && !found.has(to)) { found.add(to); out.push(to); grew = true; }
	}
	return out;
}

/**
 * Nodes moved under another, as MindNode moves them: the arrows that brought each one in from the
 * node it hung from go, an arrow from the new parent takes their place, and the tree it left and
 * the tree it joined are set out again. What hung from each comes with it.
 */
export function moveUnder(editor: Editor, ids: TLShapeId[], target: TLShapeId, deps: DropLinkDeps): boolean {
	const carried = ids.filter((id) => id !== target && editor.getShape(id));
	// Of several carried together, only the top of each branch is moved: one under another stays under it.
	const moving = carried.filter((id) => !carried.some((other) => other !== id && descendantsOf(editor, [other]).includes(id)));
	if (!moving.length || !editor.getShape(target)) return false;
	const left: TLShapeId[] = [];
	editor.run(() => {
		for (const [from, to, arrow] of ties(editor)) {
			if (!moving.includes(to) || from === target || carried.includes(from)) continue;
			editor.deleteShapes([arrow]);
			left.push(from);
		}
		joinToNote(editor, moving, target, deps);
		for (const parent of new Set(left)) if (editor.getShape(parent)) deps.layOut?.(editor, parent);
	});
	return true;
}

/** Whether an arrow already runs between two things, either way. */
function joined(editor: Editor, a: TLShapeId, b: TLShapeId): boolean {
	return editor.getBindingsToShape(a, 'arrow').some((binding) => {
		const arrow = editor.getShape(binding.fromId);
		const ends = arrow?.type === 'arrow' ? getArrowBindings(editor, arrow as TLArrowShape) : undefined;
		return (ends?.start?.toId === a && ends.end?.toId === b) || (ends?.start?.toId === b && ends.end?.toId === a);
	});
}

/**
 * Things already on the table, lying on a note, joined to it: an arrow from the note to each (unless
 * one runs between them already) and the things moved, together, to the nearest clear place beside it.
 */
export function joinToNote(editor: Editor, ids: TLShapeId[], noteId: TLShapeId, deps: DropLinkDeps): boolean {
	const note = editor.getShape(noteId);
	const things = ids.map((id) => editor.getShape(id)).filter((shape): shape is TLShape => !!shape && shape.id !== noteId);
	const over = note && editor.getShapePageBounds(note), all = editor.getShapesPageBounds(things.map((shape) => shape.id));
	if (!note || !over || !all || !things.length) return false;
	const from = new Map(things.map((shape) => [shape.id, { x: shape.x, y: shape.y }]));
	let moved = false;
	editor.run(() => {
		for (const shape of things) if (!joined(editor, note.id, shape.id)) deps.connect(editor, note.id, shape.id);
		if (deps.layOut?.(editor, note.id)) return;
		const taken: Box[] = editor.getCurrentPageShapes().flatMap((shape) => {
			if (from.has(shape.id) || shape.id === note.id || shape.parentId !== note.parentId || ['arrow', 'draw', 'line', 'highlight', 'frame'].includes(shape.type)) return [];
			const bounds = editor.getShapePageBounds(shape);
			return bounds ? [{ id: short(shape.id), x: bounds.x, y: bounds.y, w: bounds.w, h: bounds.h }] : [];
		});
		const spot = besideSpot(taken, { x: all.x, y: all.y, w: all.w, h: all.h }, { x: over.x, y: over.y, w: over.w, h: over.h });
		const by = { x: spot.x - all.x, y: spot.y - all.y };
		if (!by.x && !by.y) return;
		// (The things share the note's parent or the page; a drag keeps their rotation, so page distances serve.)
		editor.updateShapes(things.map((shape) => ({ id: shape.id, type: shape.type, x: shape.x + by.x, y: shape.y + by.y })));
		moved = true;
	});
	if (moved) deps.glide(editor, from);
	return true;
}

/** Acts on what is dragged onto a block (`dropOnto`); while it is carried over one, that block is outlined. */
export function installDropLinks(editor: Editor, deps: DropLinkDeps): () => void {
	let carried: TLShapeId[] = [], target: TLShapeId | undefined;
	const clear = () => {
		if (target) editor.setHintingShapes([]);
		carried = [];
		target = undefined;
	};
	const onEvent = (info: TLEventInfo) => {
		if (info.type === 'pointer' && info.name === 'pointer_move') {
			const moving = editor.isIn('select.translating') ? editor.getSelectedShapes() : [];
			if (!moving.length) return clear();
			carried = moving.map((shape) => shape.id);
			const over = dropTarget(editor, editor.inputs.getCurrentPagePoint(), carried, deps)?.id;
			// In mind map mode the line to the node it will hang from shows that (`./mindDrag`), not tldraw's outline.
			if (over !== target && !deps.joins?.(editor)) editor.setHintingShapes(over ? [over] : []);
			target = over;
		} else if (info.type === 'pointer' && info.name === 'pointer_up') {
			// In mind map mode the drag decides what it hangs from (`./mindMap`, drawn by `./mindDrag`): only a node it was carried out beside.
			const mind = deps.joins?.(editor) ? mindDragState(editor).get() : undefined;
			const ids = carried, onto = deps.joins?.(editor) ? (mind?.onto ? mind.from : undefined) : target;
			clear();
			if (ids.length && onto) dropOnto(editor, ids, onto, deps);
		} else if (info.type === 'misc' && (info.name === 'cancel' || info.name === 'interrupt')) clear();
	};
	editor.on('event', onEvent);
	return () => { editor.off('event', onEvent); clear(); };
}
