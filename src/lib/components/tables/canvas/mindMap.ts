/**
 * Mind map mode, the canvas side (`$lib/table-mindmap` holds the rules): while a table's document
 * asks for it, the keyboard builds and walks a tree of text blocks joined by arrows, the same
 * blocks and arrows pasted Markdown makes, and the tree is set out again as an outline after
 * every change to its shape.
 *
 * Keys are taken only from the select tool at rest. While words are being typed the text editor
 * keeps every key but Enter, which ends the editing (Shift+Enter is still a new line, and a list
 * keeps Enter for its next item). With the mode off nothing here listens.
 */
import { createShapeId, getArrowBindings, type TLEventInfo, renderPlaintextFromRichText, startEditingShapeWithRichText, toRichText, type Editor, type TLArrowShape, type TLNoteShape, type TLShape, type TLShapeId, type TLTextShape } from 'tldraw';
import { GRID, type Box } from '$lib/table-layout';
import { steerState } from './voiceSteer';
import { provideSprout } from './mindSprout';
import { mindDragState } from './mindDrag';
import { descendantsOf } from './dropLinks';
import { MIND_WRAP } from './TableTextShapeUtil';
import { afterSibling, lastChild, mindGraph, mindMove, mindRemoval, mindStep, type MindDirection, type MindGraph, type MindLink } from '$lib/table-mindmap';

/** What the mode needs of the table's editor module, which owns layout and arrows. */
export interface MindMapDeps {
	/** Whether the table is in mind map mode now. */
	on(): boolean;
	/**
	 * Sets these blocks out as an outline, `anchor` staying where it is. `middles` says where a
	 * block's middle counts as standing when siblings are put in order (see `MindMove.middle`): a
	 * height, or a point, when it also moves to the other side of a root.
	 */
	layOut(editor: Editor, ids: string[], anchor: string, middles?: Map<string, number | { x: number; y: number }>): void;
	/** An arrow from one block to another, tied to both; returns the arrow. */
	tie(editor: Editor, from: TLShapeId, to: TLShapeId): TLShapeId | undefined;
	openSpot(editor: Editor, size: { w: number; h: number }): { x: number; y: number };
	/** Brings a block into view, moving the view no further than that takes. */
	reveal(editor: Editor, id: TLShapeId): void;
}

/** A node the mode made is one line until it has more words than this; then it wraps at `WRAP_WIDTH` (as it is typed, once it is that wide: `TableTextShapeUtil`). */
const ONE_LINE = 32;
const WRAP_WIDTH = MIND_WRAP;

const long = (id: string) => (id.startsWith('shape:') ? id : `shape:${id}`) as TLShapeId;
const short = (id: string) => id.replace(/^shape:/, '');
/** What can be a node: anything that takes up room. Arrows are the tree's lines; drawings run over things. */
const isNode = (shape: TLShape | undefined): shape is TLShape => !!shape && !['arrow', 'draw', 'line', 'highlight'].includes(shape.type);
const ARROWS: Record<string, MindDirection> = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' };

/** A block's siblings on the table (or in its area) and the arrows among them, as trees. */
function read(editor: Editor, parentId: TLShape['parentId']): MindGraph {
	const nodes = editor.getSortedChildIdsForParent(parentId).map((id) => editor.getShape(id)).filter(isNode);
	const ids = new Set(nodes.map((shape) => shape.id));
	const boxes: Box[] = nodes.flatMap((shape) => {
		const bounds = editor.getShapePageBounds(shape);
		return bounds ? [{ id: short(shape.id), x: bounds.x, y: bounds.y, w: bounds.w, h: bounds.h }] : [];
	});
	const links: MindLink[] = editor.getCurrentPageShapes().filter((shape): shape is TLArrowShape => shape.type === 'arrow').flatMap((arrow) => {
		const ends = getArrowBindings(editor, arrow);
		return ends.start && ends.end && ids.has(ends.start.toId) && ids.has(ends.end.toId) ? [{ id: short(arrow.id), from: short(ends.start.toId), to: short(ends.end.toId) }] : [];
	});
	return mindGraph(boxes, links);
}

/** The tree a block belongs to set out again by `layOut`, its root staying put. Answers whether there was a tree to set out. */
export function setOutTreeOf(editor: Editor, id: TLShapeId, layOut: MindMapDeps['layOut']): boolean {
	const shape = editor.getShape(id);
	if (!shape) return false;
	const graph = read(editor, shape.parentId), tree = graph.tree(short(id));
	if (tree.length < 2) return false;
	layOut(editor, tree, graph.roots(short(id))[0]);
	return true;
}

/** Where an arrow key would go from a node (`mindStep`), as a voice note's "up", "left"… do. */
export function mindNeighbour(editor: Editor, id: string, direction: MindDirection): string | undefined {
	const shape = editor.getShape(long(id));
	return isNode(shape) ? mindStep(read(editor, shape.parentId), short(shape.id), direction) : undefined;
}

/**
 * Where a new node hung from this one would first stand, on the page: beside it on the side the
 * mind map layout will put it (the way its branch runs; off a root, the right side until it holds
 * half the height), under the last of what already hangs on that side. A voice note writes its words there
 * while they arrive, and shows the place before they do.
 *
 * Nothing already standing there is covered: words still arriving in someone else's voice (the
 * computer's sound, a guest) or a note not yet hung lie where the place was, so it moves down past
 * them. `ignore` is what is being placed, which is no obstacle to itself.
 */
export function childSlot(editor: Editor, id: string, size: { w: number; h: number }, ignore: string[] = []): { x: number; y: number } | undefined {
	const shape = editor.getShape(long(id));
	const bounds = isNode(shape) ? editor.getShapePageBounds(shape) : undefined;
	if (!shape || !bounds) return undefined;
	const graph = read(editor, shape.parentId);
	// A child lying over the node itself (not yet set out) says nothing about where the next one goes.
	const children = graph.children(short(shape.id)).flatMap((child) => editor.getShapePageBounds(long(child)) ?? []).filter((child) => child.maxX <= bounds.minX || child.minX >= bounds.maxX);
	const lefts = children.filter((child) => child.midX < bounds.midX), rights = children.filter((child) => child.midX >= bounds.midX);
	const left = growsLeft(graph, short(shape.id), bounds.midX, lefts.length, rights.length);
	const side = left ? lefts : rights;
	const spot = !side.length
		? { x: left ? bounds.minX - GRID * 4 - size.w : bounds.maxX + GRID * 4, y: bounds.midY - size.h / 2 }
		: { x: left ? Math.max(...side.map((child) => child.maxX)) - size.w : Math.min(...side.map((child) => child.minX)), y: Math.max(...side.map((child) => child.maxY)) + GRID };
	return clearOf(editor, shape.parentId, spot, size, ignore);
}

/** A place moved down, a step at a time, until no block of that table (or area) stands in it. */
export function clearOf(editor: Editor, parentId: TLShape['parentId'], spot: { x: number; y: number }, size: { w: number; h: number }, ignore: string[] = []): { x: number; y: number } {
	const skip = new Set(ignore.map(long));
	const blocks = editor.getSortedChildIdsForParent(parentId).filter((one) => !skip.has(one)).map((one) => editor.getShape(one)).filter(isNode).flatMap((one) => editor.getShapePageBounds(one) ?? []);
	let { x, y } = spot;
	for (let tries = 0; tries < 50; tries++) {
		const over = blocks.filter((one) => one.minX < x + size.w && one.maxX > x && one.minY < y + size.h && one.maxY > y);
		if (!over.length) break;
		y = Math.max(...over.map((one) => one.maxY)) + GRID;
	}
	return { x, y };
}

/**
 * Whether what hangs from a node goes on its left. Off a branch, children go the way the branch
 * already runs: away from what it hangs from. Off a root, to the right, where reading runs and the
 * rest of what was said is: a note set out on the left read as an orphan (Casey, testing voice).
 * Left only when that is all the root has.
 */
function growsLeft(graph: MindGraph, id: string, midX: number, lefts: number, rights: number): boolean {
	const parent = graph.parents(id)[0];
	return parent !== undefined ? graph.middle(parent).x > midX : rights === 0 && lefts > 0;
}

/** The side of a node new children are added on (`childSlot`'s side), for the "+" handle (`./mindSprout`). */
export function growSide(editor: Editor, id: TLShapeId): 'left' | 'right' {
	const shape = editor.getShape(id);
	const bounds = isNode(shape) ? editor.getShapePageBounds(shape) : undefined;
	if (!shape || !bounds) return 'right';
	const graph = read(editor, shape.parentId);
	const children = graph.children(short(shape.id)).flatMap((child) => editor.getShapePageBounds(long(child)) ?? []).filter((child) => child.maxX <= bounds.minX || child.minX >= bounds.maxX);
	const lefts = children.filter((child) => child.midX < bounds.midX).length;
	return growsLeft(graph, short(shape.id), bounds.midX, lefts, children.length - lefts) ? 'left' : 'right';
}

/** An arrow's end tied to another block instead. */
function retie(editor: Editor, arrowId: string, terminal: 'start' | 'end', to: string) {
	const arrow = editor.getShape(long(arrowId));
	const binding = arrow?.type === 'arrow' ? getArrowBindings(editor, arrow as TLArrowShape)[terminal] : undefined;
	if (!binding) return;
	const { id: _id, ...rest } = binding;
	editor.deleteBinding(binding);
	editor.createBinding({ ...rest, toId: long(to) });
}

export function installMindMap(editor: Editor, deps: MindMapDeps): () => void {
	const container = editor.getContainer();
	/** The node Shift+arrow reaches on from: the one selected last. */
	let lead: TLShapeId | undefined;

	/** The node keys act on: the one selected, or of several, the one reached last. */
	const current = (): TLShape | undefined => {
		const selected = editor.getSelectedShapes().filter(isNode);
		return selected.find((shape) => shape.id === lead) ?? selected[selected.length - 1];
	};

	/** The tree a node belongs to is set out again, its root staying put. */
	const layOut = (graph: MindGraph, id: string, anchor?: string, middles?: Map<string, number | { x: number; y: number }>) => {
		const tree = graph.tree(id);
		if (tree.length > 1) deps.layOut(editor, tree, anchor && tree.includes(anchor) ? anchor : graph.roots(id)[0], middles);
	};

	/** An empty block of the kind it is made from, for now beside the node it will be joined to, or where there is room. */
	const make = (beside: TLShape | undefined, under?: { x: number; y: number }): TLShapeId => {
		const id = createShapeId();
		const bounds = beside && editor.getShapePageBounds(beside);
		const spot = under ?? (bounds ? { x: bounds.maxX + GRID * 3, y: bounds.y } : deps.openSpot(editor, { w: WRAP_WIDTH, h: GRID * 2 }));
		// A node in an area keeps its place from the area's corner.
		const local = beside ? editor.getShapeParentTransform(beside).clone().invert().applyToPoint(spot) : spot;
		const base = { id, ...(beside ? { parentId: beside.parentId } : {}), x: local.x, y: local.y, meta: { mind: true } };
		// A node made from a sticky note is a sticky note of the same colour; from anything else, plain text.
		if (beside?.type === 'note') editor.createShape<TLNoteShape>({ ...base, type: 'note', props: { richText: toRichText(''), color: (beside as TLNoteShape).props.color } });
		else editor.createShape<TLTextShape>({ ...base, type: 'text', props: { richText: toRichText(''), autoSize: true } });
		return id;
	};

	/** The new node is selected and takes the caret. */
	const write = (id: TLShapeId) => {
		lead = id;
		editor.select(id);
		startEditingShapeWithRichText(editor, id);
		deps.reveal(editor, id);
	};

	/** One change to the tree: one step to undo. */
	const change = (work: () => TLShapeId | void) => {
		editor.markHistoryStoppingPoint('mind map');
		const made: { id?: TLShapeId } = {};
		editor.run(() => { made.id = work() ?? undefined; });
		if (made.id) write(made.id);
	};

	/**
	 * A new node hung from this one, last of its children. Let go at a point (the "+" handle dragged
	 * out, `./mindSprout`), it starts there and takes its place among the children by how high it was let go.
	 */
	const addChild = (node: TLShape, at?: { x: number; y: number }) => change(() => {
		const before = read(editor, node.parentId), anchor = before.roots(short(node.id))[0];
		const id = make(node, at && { x: at.x, y: at.y - GRID });
		deps.tie(editor, node.id, id);
		layOut(read(editor, node.parentId), short(node.id), anchor, new Map([[short(id), at ? at.y : lastChild(before, short(node.id))]]));
		return id;
	});

	/**
	 * A node hung from another instead of what it hung from (the "+" handle let go on it): the arrow
	 * that brought it in now starts at the new parent, any other way in goes, and what hung from it
	 * comes along. The tree it left and the tree it joined are set out again.
	 */
	const hang = (node: TLShape, onto: TLShape) => {
		change(() => {
			const before = read(editor, node.parentId), anchor = before.roots(short(node.id))[0];
			const into = before.into(short(onto.id)), left = before.parents(short(onto.id));
			if (into.length) {
				retie(editor, into[0].id, 'start', short(node.id));
				editor.deleteShapes(into.slice(1).map((link) => long(link.id)));
			} else deps.tie(editor, node.id, onto.id);
			const after = read(editor, node.parentId), joinedTree = after.tree(short(node.id));
			for (const parent of left) if (parent !== short(node.id) && !joinedTree.includes(parent)) layOut(after, parent);
			layOut(after, short(node.id), anchor);
		});
		lead = onto.id;
		editor.select(onto.id);
		deps.reveal(editor, onto.id);
	};

	/** Whether a node can be hung from another: beside it, not already its child, and not above it (that would be a loop). */
	const canHang = (node: TLShape, onto: TLShape) => {
		if (onto.id === node.id || !isNode(onto) || onto.type === 'frame' || onto.parentId !== node.parentId || editor.isShapeOrAncestorLocked(onto)) return false;
		const graph = read(editor, node.parentId);
		return !graph.children(short(node.id)).includes(short(onto.id)) && !descendantsOf(editor, [onto.id]).includes(node.id);
	};

	const addSibling = (node: TLShape) => change(() => {
		const before = read(editor, node.parentId), anchor = before.roots(short(node.id))[0];
		const parent = before.parents(short(node.id))[0];
		if (!parent) {
			// Beside a root there is nothing to hang from: a new tree starts under this one.
			const tree = editor.getShapesPageBounds(before.tree(short(node.id)).map(long)) ?? editor.getShapePageBounds(node)!;
			return make(node, { x: editor.getShapePageBounds(node)!.x, y: tree.maxY + GRID * 2 });
		}
		// Made under it, on its side of what they hang from (a root's branches can be on both).
		const bounds = editor.getShapePageBounds(node)!;
		const id = make(node, { x: bounds.x, y: bounds.maxY });
		deps.tie(editor, long(parent), id);
		layOut(read(editor, node.parentId), short(node.id), anchor, new Map([[short(id), afterSibling(before, short(node.id))]]));
		return id;
	});

	/**
	 * A new node above this one, standing in the line so the tree stays a tree. `all` takes over
	 * every arrow that arrived here (Knotend's "between a node and its parents"). Otherwise it takes
	 * this node from its parent, and with it any of its siblings selected along with it, which
	 * gathers several branches under one new node.
	 */
	const addParent = (node: TLShape, all: boolean) => change(() => {
		const before = read(editor, node.parentId), anchor = before.roots(short(node.id))[0];
		const parent = before.parents(short(node.id))[0];
		const id = make(node);
		if (all) {
			for (const link of before.into(short(node.id))) retie(editor, link.id, 'end', id);
			deps.tie(editor, id, node.id);
		} else {
			const together = editor.getSelectedShapes().filter((shape) => isNode(shape) && shape.parentId === node.parentId && before.parents(short(shape.id))[0] === parent);
			for (const one of together.some((shape) => shape.id === node.id) ? together : [node]) {
				const link = parent && before.into(short(one.id)).find((arrow) => arrow.from === parent);
				if (link) retie(editor, link.id, 'start', id);
				else deps.tie(editor, id, one.id);
			}
			if (parent) deps.tie(editor, long(parent), id);
		}
		layOut(read(editor, node.parentId), short(node.id), anchor, new Map([[short(id), before.middle(short(node.id)).y]]));
		return id;
	});

	/** A new node between this one and everything that hung from it. */
	const insertBelow = (node: TLShape) => change(() => {
		const before = read(editor, node.parentId), anchor = before.roots(short(node.id))[0];
		const id = make(node);
		for (const link of before.out(short(node.id))) retie(editor, link.id, 'start', id);
		deps.tie(editor, node.id, id);
		layOut(read(editor, node.parentId), short(node.id), anchor, new Map([[short(id), before.middle(short(node.id)).y]]));
		return id;
	});

	const move = (node: TLShape, direction: MindDirection) => {
		const graph = read(editor, node.parentId);
		const plan = mindMove(graph, short(node.id), direction);
		if (!plan) return;
		change(() => {
			const anchor = graph.roots(short(node.id))[0];
			if (plan.retie) retie(editor, plan.retie.link, 'start', plan.retie.from);
			layOut(read(editor, node.parentId), short(node.id), anchor, new Map([[short(node.id), plan.x === undefined ? plan.middle : { x: plan.x, y: plan.middle }]]));
		});
		deps.reveal(editor, node.id);
	};

	const remove = () => {
		const selected = editor.getSelectedShapes();
		const nodes = selected.filter(isNode);
		const after: { next?: { id: string; parentId: TLShape['parentId'] } } = {};
		change(() => {
			for (const node of nodes) {
				const plan = mindRemoval(read(editor, node.parentId), short(node.id));
				for (const tie of plan.retie) retie(editor, tie.link, 'start', tie.from);
				editor.deleteShapes(plan.drop.map(long));
				if (plan.next && !nodes.some((other) => short(other.id) === plan.next)) after.next = { id: plan.next, parentId: node.parentId };
			}
			// Arrows tied to them at one end only go too, and any arrows selected along with them.
			editor.deleteShapes(nodes.flatMap((node) => editor.getBindingsToShape(node.id, 'arrow').map((binding) => binding.fromId)));
			editor.deleteShapes(selected.map((shape) => shape.id));
			if (after.next && editor.getShape(long(after.next.id))) layOut(read(editor, after.next.parentId), after.next.id);
		});
		const to = after.next && editor.getShape(long(after.next.id));
		lead = to?.id;
		if (to) { editor.select(to.id); deps.reveal(editor, to.id); }
	};

	const step = (direction: MindDirection, extend: boolean) => {
		const from = current();
		if (!from) {
			// Nothing selected: the walk starts at whatever is nearest the middle of the view.
			const centre = editor.getViewportPageBounds().center;
			const nearest = editor.getCurrentPageShapes().filter(isNode).map((shape) => ({ shape, bounds: editor.getShapePageBounds(shape) })).filter((one) => one.bounds).sort((a, b) => Math.hypot(a.bounds!.center.x - centre.x, a.bounds!.center.y - centre.y) - Math.hypot(b.bounds!.center.x - centre.x, b.bounds!.center.y - centre.y))[0];
			if (nearest) { lead = nearest.shape.id; editor.select(nearest.shape.id); deps.reveal(editor, nearest.shape.id); }
			return;
		}
		const to = mindStep(read(editor, from.parentId), short(from.id), direction);
		if (!to) return;
		const id = long(to);
		const selected = editor.getSelectedShapeIds();
		// Reaching back onto something already selected lets go of the one it was reached from.
		if (extend) editor.select(...(selected.includes(id) ? selected.filter((one) => one !== from.id) : [...selected, id]));
		else editor.select(id);
		lead = id;
		deps.reveal(editor, id);
	};

	const take = (event: KeyboardEvent) => {
		event.preventDefault();
		event.stopImmediatePropagation();
		if (!container.contains(event.target as Node | null)) editor.focus();
	};

	const onKey = (event: KeyboardEvent) => {
		// While a voice note listens, the arrow keys move its ring from node to node, mind map mode or not,
		// and from the microphone's button too: it keeps the focus after it is pressed.
		const plainArrow = !!ARROWS[event.key] && !event.altKey && !event.shiftKey && !event.metaKey && !event.ctrlKey;
		const steering = plainArrow && !!steerState(editor).get();
		if (!(deps.on() || steering) || event.isComposing || editor.getIsReadonly()) return;
		const target = event.target as HTMLElement | null;
		const inside = !!target && container.contains(target);
		const onButton = steering && !inside && !!target?.closest('button') && !target.closest('[role="menu"], [role="radiogroup"], [popover], dialog');
		// The canvas, or nothing in particular: never a menu, a field or a button somewhere else on the page.
		if (!inside && !onButton && target !== document.body && target !== document.documentElement) return;
		const command = event.metaKey || event.ctrlKey;
		if (editor.getEditingShapeId()) {
			// The keys that build the tree work from inside a node too: they end the edit, then build from
			// it. (tldraw's sticky notes would otherwise answer Tab and ⌘Enter with a note joined to nothing.)
			const ends = event.key === 'Enter' && !event.shiftKey && !command;
			const sibling = event.key === 'Enter' && !event.shiftKey && command;
			const tab = event.key === 'Tab' && !command;
			if (!(ends || sibling || tab) || event.altKey || !inside) return;
			// Inside a list, Enter is the next item and Tab its level.
			const writing = editor.getRichTextEditor();
			if (writing && writing.state.selection.$from.depth > 1) return;
			const id = editor.getEditingShapeId()!;
			const filled = !!writing?.state.doc.textContent.trim();
			take(event);
			editor.complete();
			// A node left empty goes when its edit ends; there is nothing to build from.
			const edited = filled ? editor.getShape(id) : undefined;
			if (ends || !edited || !isNode(edited)) return;
			if (sibling) addSibling(edited);
			else if (event.shiftKey) addParent(edited, false);
			else addChild(edited);
			return;
		}
		if (!editor.isIn('select.idle') || target?.closest('input, textarea, [contenteditable="true"]')) return;
		const node = current();
		const direction = ARROWS[event.key];
		if (direction) {
			if (command) return;
			take(event);
			if (event.altKey && event.shiftKey) {
				if (node && direction === 'right') insertBelow(node);
				else if (node && direction === 'left') addParent(node, true);
			} else if (event.altKey) { if (node) move(node, direction); }
			else step(direction, event.shiftKey);
		} else if (event.key === 'Enter' && !event.altKey && !event.shiftKey) {
			// As in MindNode: Enter adds a sibling, ⌘Enter edits the node. With nothing selected, Enter starts one.
			if (!editor.getSelectedShapeIds().length) { if (!command) { take(event); change(() => make(undefined)); } }
			else if (!command) { if (node) { take(event); addSibling(node); } }
			else if (node && 'richText' in node.props) { take(event); lead = node.id; editor.select(node.id); startEditingShapeWithRichText(editor, node.id); }
		} else if (event.key === 'Tab' && !command && !event.altKey) {
			// With nothing selected Tab is the browser's, so the keyboard can still leave the canvas.
			if (!node) return;
			take(event);
			if (event.shiftKey) addParent(node, false);
			else addChild(node);
		} else if ((event.key === 'Backspace' || event.key === 'Delete') && !command && !event.altKey) {
			if (!editor.getSelectedShapeIds().length) return;
			take(event);
			remove();
		}
	};

	// When editing ends: a node left empty is gone (tldraw removes it), and its arrows with it; one
	// with new words may have changed size, so its tree is set out again.
	let was: { id: TLShapeId; parentId: TLShape['parentId']; parent?: string; arrows: TLShapeId[] } | undefined;
	const offEdit = editor.sideEffects.registerAfterChangeHandler('instance_page_state', (prev, next) => {
		if (prev.editingShapeId === next.editingShapeId) return;
		const ended = was;
		const begun = next.editingShapeId ? editor.getShape(next.editingShapeId) : undefined;
		was = begun && deps.on() ? { id: begun.id, parentId: begun.parentId, parent: read(editor, begun.parentId).parents(short(begun.id))[0], arrows: editor.getBindingsToShape(begun.id, 'arrow').map((binding) => binding.fromId) } : undefined;
		if (!ended || !deps.on()) return;
		// After tldraw has finished ending the edit, in the same step to undo.
		setTimeout(() => {
			let shape = editor.getShape(ended.id);
			// tldraw removes a text block left empty; a sticky note made here goes the same way.
			const blank = shape?.type === 'note' && shape.meta.mind && !renderPlaintextFromRichText(editor, (shape as TLNoteShape).props.richText).trim() ? shape.id : undefined;
			if (blank) shape = undefined;
			if (!shape) {
				editor.run(() => {
					if (blank) editor.deleteShapes([blank]);
					editor.deleteShapes(ended.arrows.filter((id) => editor.getShape(id)));
					if (ended.parent && editor.getShape(long(ended.parent))) layOut(read(editor, ended.parentId), ended.parent);
				});
				if (ended.parent && editor.getShape(long(ended.parent)) && !editor.getEditingShapeId() && !editor.getSelectedShapeIds().length) { lead = long(ended.parent); editor.select(lead); }
				return;
			}
			editor.run(() => {
				// A node made here that has grown past a few words wraps, as a pasted one does.
				if (shape.type === 'text' && shape.meta.mind && (shape as TLTextShape).props.autoSize) {
					const words = renderPlaintextFromRichText(editor, (shape as TLTextShape).props.richText);
					if (words.length > ONE_LINE || words.includes('\n')) editor.updateShape<TLTextShape>({ id: shape.id, type: 'text', props: { autoSize: false, w: WRAP_WIDTH } });
				}
				layOut(read(editor, shape.parentId), short(shape.id));
			});
		});
	});

	// A node dragged takes everything that hangs from it along, as in MindNode. Only a drag by hand:
	// the layout's own moves and changes from others at the table are left as they are.
	let carrying = false;
	let carried = new Set<TLShapeId>();
	const offDrag = editor.sideEffects.registerAfterChangeHandler('shape', (prev, next, source) => {
		if (carrying || source !== 'user' || !deps.on() || !editor.isIn('select.translating') || !isNode(next)) return;
		const dx = next.x - prev.x, dy = next.y - prev.y;
		const selected = editor.getSelectedShapeIds();
		if ((!dx && !dy) || next.parentId !== prev.parentId || !selected.includes(next.id)) return;
		// A node under two that move together moves once.
		if (!carried.size) queueMicrotask(() => { carried = new Set(); });
		const along = descendantsOf(editor, [next.id]).map((id) => editor.getShape(id)).filter((shape): shape is TLShape => !!shape && shape.parentId === next.parentId && !selected.includes(shape.id) && !carried.has(shape.id) && !editor.isShapeOrAncestorLocked(shape));
		if (!along.length) return;
		for (const shape of along) carried.add(shape.id);
		carrying = true;
		try { editor.updateShapes(along.map((shape) => ({ id: shape.id, type: shape.type, x: shape.x + dx, y: shape.y + dy }))); }
		finally { carrying = false; }
	});

	// The "+" handle on the selected node, for a finger: tap for a child, drag one out, or onto another node to hang it there.
	const offSprout = provideSprout(editor, {
		on: () => deps.on() && !editor.getIsReadonly(),
		grow: (id, at) => {
			const node = editor.getShape(id);
			if (isNode(node)) addChild(node, at);
		},
		hang: (id, onto) => {
			const node = editor.getShape(id), other = editor.getShape(onto);
			if (isNode(node) && isNode(other) && canHang(node, other)) hang(node, other);
		},
		canHang: (id, onto) => {
			const node = editor.getShape(id), other = editor.getShape(onto);
			return isNode(node) && isNode(other) && canHang(node, other);
		},
		isNode: (shape) => isNode(shape) && shape.type !== 'frame'
	});

	// A node dragged by hand, as MindNode draws it (`./mindDrag`): the line from its parent follows it, and
	// let go its siblings settle around the place it was let go (nothing else moves while it is carried).
	// Let go on another node, it hangs from that one instead (`./dropLinks` does that part); let go away from
	// everything, it comes off the tree.
	//
	// Several nodes selected and dragged together go as one: each keeps what hangs from it, and the node
	// taken hold of (its branch's top) decides for them all. Carried onto another node, the top of every
	// branch in the group hangs from that node; kept by its own parent, each settles back among its own
	// siblings; carried away from everything, each comes off its tree and stays where it was let go.
	interface Branch { node: TLShapeId; parent?: string; anchor?: string; lines: TLShapeId[] }
	let dragging: { node: TLShapeId; parentId: TLShape['parentId']; parent?: string; anchor?: string; held: Set<string>; loose?: boolean; others: Branch[]; key: string } | undefined;
	const endDrag = () => {
		dragging = undefined;
		mindDragState(editor).set(undefined);
	};
	const linesInto = (id: TLShapeId) => editor.getBindingsToShape(id, 'arrow').filter((binding) => (binding.props as { terminal?: string }).terminal === 'end').map((binding) => binding.fromId);
	/** The nodes a drag carries, by the tops of their branches: a selected node under another selected one goes with that one. */
	const topsOf = (nodes: TLShape[]): TLShape[] => {
		const ids = nodes.map((shape) => shape.id), under = new Set<TLShapeId>();
		for (const id of ids) for (const below of descendantsOf(editor, [id])) if (ids.includes(below)) under.add(below);
		return nodes.filter((shape) => !under.has(shape.id));
	};
	const startDrag = (lead: TLShape, tops: TLShape[], key: string) => {
		const graph = read(editor, lead.parentId);
		const branch = (shape: TLShape): Branch => ({ node: shape.id, parent: graph.parents(short(shape.id))[0], anchor: graph.roots(short(shape.id))[0], lines: linesInto(shape.id) });
		const own = branch(lead), others = tops.filter((shape) => shape.id !== lead.id).map(branch);
		const arrow = own.lines.map((one) => editor.getShape(one)).find((one): one is TLArrowShape => one?.type === 'arrow') ?? others.flatMap((one) => one.lines).map((one) => editor.getShape(one)).find((one): one is TLArrowShape => one?.type === 'arrow');
		const held = new Set([...tops.map((shape) => short(shape.id)), ...descendantsOf(editor, tops.map((shape) => shape.id)).map(short)]);
		dragging = { node: lead.id, parentId: lead.parentId, parent: own.parent, anchor: own.anchor, held, others, key };
		const hidden = [own, ...others].flatMap((one) => one.lines);
		mindDragState(editor).set(own.parent || others.length ? { node: lead.id, from: own.parent ? long(own.parent) : undefined, onto: false, hidden, color: arrow?.props.color, size: arrow?.props.size, also: others.map((one) => ({ node: one.node, from: one.parent ? long(one.parent) : undefined })) } : undefined);
	};
	/** Where the dragged node would go now: onto the node under the finger, or back among its siblings, in the order their middles stand. */
	const followDrag = () => {
		const drag = dragging, node = drag && editor.getShape(drag.node);
		if (!drag || !node) return;
		const at = editor.getShapePageBounds(node);
		if (!at) return;
		const carried = [node, ...drag.others.flatMap((one) => editor.getShape(one.node) ?? [])];
		// What it would hang from is the node its near end is carried out beside, as in MindNode: right of
		// that node's middle and close to it, level with the node or with the column of children it already
		// has. Its own parent counts too, so that moving it about among its siblings keeps it there.
		const graph = read(editor, drag.parentId);
		// How near counts as near, on the page or on the screen, whichever is more: zoomed out, a few
		// grid squares are only a finger's width.
		const zoom = editor.getZoomLevel(), near = (page: number, screen: number) => Math.max(page, screen / zoom);
		const reach = { own: { across: near(GRID * 12, 120), down: near(GRID * 3, 60) }, other: { across: near(GRID * 8, 80), down: near(GRID * 2, 32) } };
		let best: { shape: TLShape; far: number } | undefined;
		for (const shape of editor.getSortedChildIdsForParent(drag.parentId).map((id) => editor.getShape(id))) {
			if (!isNode(shape) || shape.type === 'frame' || drag.held.has(short(shape.id))) continue;
			const over = editor.getShapePageBounds(shape);
			// Its own parent keeps it for longer: it comes off only once it is plainly away.
			const own = short(shape.id) === drag.parent;
			if (!over) continue;
			// On the left of a node whose tree grows leftward (a root's left side, or a branch there), it is
			// the same seen in a mirror: its near end is its right one, carried out beside the node's left.
			const above = graph.parents(short(shape.id))[0];
			const mirrored = at.midX < over.midX && (above === undefined || graph.middle(above).x > over.midX);
			const end = { x: mirrored ? at.maxX : at.minX, y: at.midY };
			if (mirrored ? end.x >= (own ? over.maxX + GRID * 2 : over.midX) : end.x <= (own ? over.minX - GRID * 2 : over.midX)) continue;
			let top = over.minY, bottom = over.maxY;
			for (const child of graph.children(short(shape.id))) {
				const box = drag.held.has(child) ? undefined : editor.getShapePageBounds(long(child));
				if (box) { top = Math.min(top, box.minY); bottom = Math.max(bottom, box.maxY); }
			}
			const across = Math.max(0, mirrored ? over.minX - end.x : end.x - over.maxX), down = end.y < top ? top - end.y : end.y > bottom ? end.y - bottom : 0;
			if (across > (own ? reach.own.across : reach.other.across) || down > (own ? reach.own.down : reach.other.down)) continue;
			const far = across + down * 2;
			if ((!best || far < best.far) && (short(shape.id) === drag.parent || carried.every((one) => canHang(shape, one)))) best = { shape, far };
		}
		const onto = best && short(best.shape.id) !== drag.parent ? best.shape : undefined;
		const state = mindDragState(editor).get();
		const also = (from: (one: Branch) => string | undefined) => drag.others.map((one) => ({ node: one.node, from: from(one) ? long(from(one)!) : undefined }));
		if (onto) {
			if (state) mindDragState(editor).set({ ...state, from: onto.id, onto: true, slot: undefined, also: also(() => undefined) });
			else mindDragState(editor).set({ node: node.id, from: onto.id, onto: true, hidden: [], also: also(() => undefined) });
			return;
		}
		if (!drag.parent && !drag.others.length) return mindDragState(editor).set(undefined);
		// Carried away from everything, its own parent too: it comes off the tree, its line gone, and let go
		// it stays where it is, a tree of its own. A group taken by a node that hangs from nothing comes off too.
		drag.loose = !best;
		if (drag.loose) {
			if (state) mindDragState(editor).set({ ...state, from: undefined, onto: false, slot: undefined, also: also(() => undefined) });
			return;
		}
		// Where it will land among its siblings, marked between the two it would go between.
		// Only the siblings on its side count: a root's branches can stand on both.
		const parentMid = graph.middle(drag.parent!).x, onLeft = at.midX < parentMid;
		const column = graph.children(drag.parent!).filter((id) => !drag.held.has(id)).flatMap((id) => editor.getShapePageBounds(long(id)) ?? []).filter((one) => one.midX < parentMid === onLeft).sort((a, b) => a.midY - b.midY);
		const after = column.findIndex((one) => one.midY > at.midY), above = after < 0 ? column.at(-1) : column[after - 1], below = after < 0 ? undefined : column[after];
		const width = Math.max(GRID * 3, Math.min(at.w, Math.max(...column.map((one) => one.w))));
		const slot = column.length
			? { x: onLeft ? Math.max(...column.map((one) => one.maxX)) - width : Math.min(...column.map((one) => one.minX)), w: width, y: above && below ? (above.maxY + below.minY) / 2 : above ? above.maxY + GRID / 2 : below!.minY - GRID / 2 }
			: undefined;
		mindDragState(editor).set({ ...(state ?? { node: node.id, hidden: [] }), from: long(drag.parent!), onto: false, slot, also: also((one) => one.parent) });
	};
	const onDragEvent = (info: TLEventInfo) => {
		if (info.type === 'misc' && (info.name === 'cancel' || info.name === 'interrupt')) return endDrag();
		if (info.type !== 'pointer') return;
		if (info.name === 'pointer_move') {
			if (!deps.on() || !editor.isIn('select.translating')) { if (dragging) endDrag(); return; }
			const ids = editor.getSelectedShapeIds(), key = ids.join(' ');
			if (dragging?.key !== key) {
				// What is carried: the selected nodes, all on one table or in one area (the lines picked up with them go as they would).
				const nodes = ids.map((id) => editor.getShape(id)).filter(isNode);
				if (!nodes.length || nodes.some((shape) => shape.type === 'frame' || shape.parentId !== nodes[0].parentId || editor.isShapeOrAncestorLocked(shape))) return;
				const tops = topsOf(nodes);
				// The node taken hold of decides for the group: the top of the branch under the finger.
				const grabbed = editor.inputs.getOriginPagePoint();
				const lead = tops.find((top) => [top.id, ...descendantsOf(editor, [top.id])].some((id) => editor.getShapePageBounds(id)?.containsPoint(grabbed))) ?? tops[0];
				startDrag(lead, tops, key);
			}
			// After tldraw has moved it for this same move.
			queueMicrotask(followDrag);
		} else if (info.name === 'pointer_up' && dragging) {
			const drag = dragging, onto = mindDragState(editor).get()?.onto;
			dragging = undefined;
			// `./dropLinks` reads where it was let go from the same state, after this.
			queueMicrotask(() => { if (!dragging) mindDragState(editor).set(undefined); });
			if (onto) return;
			const branches: Branch[] = [{ node: drag.node, parent: drag.parent, anchor: drag.anchor, lines: [] }, ...drag.others].filter((one) => one.parent && editor.getShape(one.node));
			// Let go away from everything: the lines into it go, and the tree it left closes up.
			if (drag.loose || !drag.parent) {
				editor.run(() => {
					editor.deleteShapes(branches.flatMap((one) => linesInto(one.node)).filter((id) => editor.getShape(id)));
					const settled = new Set<string>();
					for (const one of branches) {
						if (!editor.getShape(long(one.parent!))) continue;
						const graph = read(editor, drag.parentId), root = graph.roots(one.parent!)[0];
						if (settled.has(root)) continue;
						settled.add(root);
						layOut(graph, one.parent!, one.anchor && !drag.held.has(one.anchor) ? one.anchor : undefined);
					}
				});
				return;
			}
			// Let go among its siblings: it takes the place it was shown, in the same step to undo as the drag;
			// the rest of a group settle back among theirs.
			const settled = new Set<string>();
			for (const one of branches) {
				if (!editor.getShape(long(one.parent!))) continue;
				const graph = read(editor, drag.parentId), root = graph.roots(one.parent!)[0];
				if (settled.has(root)) continue;
				settled.add(root);
				layOut(graph, one.parent!, one.anchor);
			}
		}
	};
	editor.on('event', onDragEvent);

	// A line ends right at the node it leads to, and tldraw finds lines before the blocks under them, with
	// room to spare for a finger: a touch at the near end of a short word took the line instead of the node,
	// so the node would not drag. In a mind map the lines are the tree's and are not handled on their own,
	// so a touch that lands inside a node takes the node.
	const findShape = editor.getShapeAtPoint;
	editor.getShapeAtPoint = function (point, opts = {}) {
		const hit = findShape.call(this, point, opts);
		if (!hit || hit.type !== 'arrow' || !deps.on()) return hit;
		const margin = editor.getHitTestMargin();
		let near: TLShape | undefined, nearest = Infinity;
		for (const shape of editor.getCurrentPageShapes()) {
			if (!isNode(shape) || shape.type === 'frame' || (opts.filter && !opts.filter(shape))) continue;
			const box = editor.getShapePageBounds(shape);
			if (!box || !box.containsPoint(point, margin)) continue;
			const far = Math.hypot(Math.max(box.minX - point.x, 0, point.x - box.maxX), Math.max(box.minY - point.y, 0, point.y - box.maxY));
			if (far < nearest) { near = shape; nearest = far; }
		}
		return near ?? hit;
	};

	window.addEventListener('keydown', onKey, true);
	return () => {
		editor.off('event', onDragEvent);
		editor.getShapeAtPoint = findShape;
		endDrag();
		offSprout();
		window.removeEventListener('keydown', onKey, true);
		offEdit();
		offDrag();
	};
}
