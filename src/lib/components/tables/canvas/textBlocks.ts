/**
 * Text blocks that behave like an outline's lines, and the canvas side of voice notes
 * (`$lib/voice-notes`):
 *
 * - dropping one text block on another makes them one (`mergeRich`), arrows and all (not in mind
 *   map mode, where the drop moves the block under the other: `./dropLinks`);
 * - Enter in a text block divides it at the caret into two, the second just below (Shift+Enter
 *   is still a new line);
 * - `voiceCanvas` is what a voice note writes with: a block whose words change as they are
 *   heard, corrected afterwards, and, when asked, joined by an arrow to the block it follows and
 *   set out with its neighbours as a tree;
 * - `addMarkdownTree` sets pasted or dropped Markdown down as an outline: a block per heading and
 *   list item, an arrow from each to what it sits under, set out as a compact outline.
 */
import { createBindingId, createShapeId, getArrowBindings, renderPlaintextFromRichText, startEditingShapeWithRichText, toRichText, type Editor, type TLArrowBinding, type TLArrowShape, type TLEventInfo, type TLNoteShape, type TLShape, type TLShapeId, type TLTextShape } from 'tldraw';
import { BLOCK_SHAPE } from '$lib/tables';
import { bring, cameraOf, follow, worked } from './camera';
import type { TableOp } from '$lib/table-agent';
import { autoLayoutOf, layoutOp } from '$lib/table-menus';
import { mindMapOf, type MindDirection } from '$lib/table-mindmap';
import { childSlot, mindNeighbour } from './mindMap';
import { SLOT, steerState, type SteerState } from './voiceSteer';
import { GRID, freeSpot, onGrid, upToGrid, type Box } from '$lib/table-layout';
import { markdownTree } from '$lib/markdown-tree';
import { VOICE_BLOCK_WIDTH, mergeRich, resolveRefs, trimRich, type RichDoc, type VoiceItem, type VoiceOp } from '$lib/voice-notes';

/** What a voice note asks of the canvas. Ids are the short ones the chat uses, without `shape:`. */
export interface VoiceCanvas {
	/** A block's words as they are heard: made on the first call (below `after`, or in the nearest open place), rewritten after. */
	/** `by`: who said it, when it wasn't the owner (a guest on a call); kept on the block. */
	/** `under`: a node it will hang from in a mind map; it is written in the place a new child of that node takes (`childSlot`), not below `after`. */
	write(id: string | undefined, text: string, after?: string, by?: string, under?: string): string;
	/** A correction, kept only if the block still reads as it was heard: an edit made meanwhile wins. */
	rewrite(id: string, text: string, heard: string): boolean;
	remove(id: string): void;
	/** Whether something on the table is a text block, a sticky, or neither. */
	kind(id: string): 'text' | 'note' | undefined;
	/** A block of this voice note made a sticky, or a text block again, in the same place. Answers the id of what it is now; nothing when it isn't one, or is that already. */
	recast(id: string, as: 'text' | 'note'): string | undefined;
	/** What is selected. */
	selected(): string[];
	/**
	 * Text blocks made stickies, or stickies text blocks, where they stand and with their arrows, as
	 * one change to undo: those named, or without names every one on the table. Answers what each became.
	 */
	convert(as: 'text' | 'note', ids?: string[]): [was: string, now: string][];
	/** Steps back through the table's history, or forward again, a change that shows at a time. Answers how many were taken. */
	history(kind: 'undo' | 'redo', times: number): number;
	/** What is on the table that a new block could follow: ids and first words, in the order they were made. */
	texts(limit?: number): { id: string; text: string }[];
	/**
	 * A finished block set in its place. Arranging joins it by an arrow to the block it follows and
	 * sets it out with the blocks of this voice note it is tied to, as a tree; otherwise whatever it
	 * grew onto moves down.
	 */
	settle(id: string, how: { follows?: string | null; arrange: boolean; session: string[]; quiet?: boolean }): Promise<void>;
	/** Sets out everything tied by arrows to `id`, among `among`, as a mind map. */
	map(id: string, among: string[]): Promise<void>;
	/** A finished block drawn faint while a model considers it, and plainly again after. Not an edit: undo passes over it. */
	pending(id: string, on: boolean): void;
	/** Selects items at once, as "select the pricing note" is heard; `zoom` goes to them ("focus on…"), otherwise they are only brought into view. */
	show(ids: string[], zoom: boolean): void;
	/** What is on the table and what is selected, for a spoken command to act on. */
	read(): Promise<{ items: VoiceItem[]; selected: string[] }>;
	/** Where "up", "down", "left" or "right" go from a node of a mind map, as the arrow keys do. */
	step(id: string, direction: MindDirection): string | undefined;
	/** Whether the table is in mind map mode, where a voice note always builds a tree. */
	mindMap(): boolean;
	/** Shows where the next words will land while listening (`./voiceSteer`), or stops showing it. */
	steer(state: SteerState | undefined): void;
	/** Carries out a spoken command, an operation at a time as the chat's are; resolves with those that were done. */
	run(ops: VoiceOp[]): Promise<(VoiceOp & { made?: string })[]>;
	/** Tells of each edit made by hand to something's words, once the editing ends: what it read before and after. Returns how to stop. */
	edits(heard: (before: string, after: string) => void): () => void;
}

/** What these need of the table's editor module, which owns layout and the chat's operations. */
export interface TextBlockDeps {
	openSpot(editor: Editor, size: { w: number; h: number }): { x: number; y: number };
	/** Moves down whatever the shape lies on. */
	pushAside(editor: Editor, id: TLShapeId): void;
	/**
	 * Sets a tree out as mind map mode does (`./mindMap`): the compact outline, left to right, with
	 * curved lines, `root` staying where it is.
	 */
	layOutTree?(editor: Editor, ids: string[], root: string): void;
	/**
	 * Joins blocks by arrows at once, without the chat's wait for the table to settle, so a block's
	 * line and the layout that curves it land in the same step and the line is never seen straight first.
	 */
	join?(editor: Editor, links: { from: string; to: string }[]): void;
	/** `quiet`: no step to undo of its own, so a note and the arrow and layout it brings undo as one. */
	perform(op: VoiceOp | Extract<TableOp, { op: 'read' }>, quiet?: boolean): Promise<unknown>;
}

/** How wide a block of Markdown is: a few words size themselves, a line wraps, long text gets room to read. */
const MARKDOWN_WIDTH = { line: 280, text: VOICE_BLOCK_WIDTH, long: 480 };

/**
 * Markdown set down as a tree (`$lib/markdown-tree`): headings and list items are text blocks, an
 * arrow runs to each from the heading or item it sits under, and the compact outline layout sets them out
 * from `at` (a place on the page; without one, where there is room in view). One undo takes it
 * all away. Returns the ids of the blocks made.
 */
export async function addMarkdownTree(editor: Editor, deps: Pick<TextBlockDeps, 'openSpot' | 'perform'>, markdown: string, at?: { x: number; y: number }): Promise<string[]> {
	const tree = markdownTree(markdown);
	const parents = new Map(tree.links.map((link) => [link.to, link.from]));
	return addOutline(editor, deps, tree.nodes.map((node) => ({
		id: node.id,
		parent: parents.get(node.id),
		make: (id, x, y) => {
			const short_ = node.text.length <= 32 && !node.text.includes('\n');
			const w = node.kind === 'text' ? (node.text.length > 600 ? MARKDOWN_WIDTH.long : MARKDOWN_WIDTH.text) : node.kind === 'heading' ? MARKDOWN_WIDTH.text : MARKDOWN_WIDTH.line;
			editor.createShape<TLTextShape>({ id, type: 'text', x, y, props: { richText: node.rich as unknown as TLTextShape['props']['richText'], ...(short_ ? { autoSize: true } : { autoSize: false, w }) } });
		}
	})), at, 'markdown tree');
}

/** One block of an outline (`addOutline`): what it hangs from, and how it is drawn at a place. */
export interface OutlineNode {
	id: string;
	parent?: string;
	make(id: TLShapeId, x: number, y: number): void;
}

/**
 * Blocks set down as a tree: an arrow runs to each from the one it hangs from, and the compact
 * outline layout sets them out from `at` (a place on the page; without one, where there is room in
 * view). One undo takes it all away. Returns the ids of the blocks made. A pasted Markdown outline
 * (`addMarkdownTree`) and pasted bookmarks folders are set down so.
 */
export async function addOutline(editor: Editor, deps: Pick<TextBlockDeps, 'openSpot' | 'perform'>, nodes: OutlineNode[], at?: { x: number; y: number }, label = 'outline'): Promise<string[]> {
	if (!nodes.length) return [];
	const ids = new Map(nodes.map((node) => [node.id, createShapeId()]));
	const links = nodes.flatMap((node) => (node.parent && ids.has(node.parent) ? [{ from: short(ids.get(node.parent)!), to: short(ids.get(node.id)!) }] : []));
	const start = at ? { x: onGrid(at.x), y: onGrid(at.y) } : deps.openSpot(editor, { w: MARKDOWN_WIDTH.long, h: GRID * 12 });
	const mark = editor.markHistoryStoppingPoint(label);
	editor.run(() => {
		// The layout keeps siblings in the order their middles stand, top to bottom, so they start out
		// on a slant in reading order, further apart than any of them is tall or wide.
		for (const [index, node] of nodes.entries()) node.make(ids.get(node.id)!, start.x + index * MARKDOWN_WIDTH.long * 1.5, start.y + index * MARKDOWN_WIDTH.long * 1.5);
	});
	const made = [...ids.values()].map(short);
	if (links.length) {
		await deps.perform({ op: 'connect', links });
		await deps.perform({ op: 'arrange', layout: 'outline', ids: made, ordered: true, at: start });
	} else if (made.length > 1) await deps.perform({ op: 'arrange', layout: 'column', ids: made, ordered: true, at: start });
	// Blocks, arrows and layout are one change to undo.
	editor.squashToMark(mark);
	const alive = [...ids.values()].filter((id) => editor.getShape(id));
	editor.setCurrentTool('select');
	editor.select(...alive);
	revealAll(editor, alive);
	return made;
}

const GAP = GRID;
const long = (id: string) => (id.startsWith('shape:') ? id : `shape:${id}`) as TLShapeId;
const short = (id: string) => id.replace(/^shape:/, '');
const isText = (shape: TLShape | undefined): shape is TLTextShape => shape?.type === 'text';
const docOf = (shape: TLTextShape) => shape.props.richText as unknown as RichDoc;
const plain = (editor: Editor, shape: TLShape) => {
	const rich = (shape.props as { richText?: Parameters<typeof renderPlaintextFromRichText>[1] }).richText;
	return rich ? renderPlaintextFromRichText(editor, rich).replace(/\s+/g, ' ').trim() : '';
};

/**
 * Brings a shape into view if any of it lies outside: the view moves only as far as that takes,
 * so what was said before stays on screen. The table's toolbar floats over the bottom of the view.
 */
export function reveal(editor: Editor, id: TLShapeId) {
	worked(editor, [id]);
	if (cameraOf(editor) !== 'follow') return bring(editor, [id]);
	follow(editor, id);
}

/**
 * After a group was set out around `newest`: following, the view goes to the newest block, at the
 * zoom it is at, however large the group has grown; otherwise as the camera is set.
 */
function revealAll(editor: Editor, ids: TLShapeId[], newest?: TLShapeId) {
	worked(editor, ids);
	if (cameraOf(editor) !== 'follow') return bring(editor, ids);
	follow(editor, newest ?? ids.at(-1));
}

const boxes = (editor: Editor, except: TLShapeId[] = []): Box[] =>
	editor.getCurrentPageShapes().flatMap((shape) => {
		if (except.includes(shape.id) || ['arrow', 'draw', 'line', 'highlight'].includes(shape.type)) return [];
		const bounds = editor.getShapePageBounds(shape);
		return bounds ? [{ id: short(shape.id), x: bounds.x, y: bounds.y, w: bounds.w, h: bounds.h }] : [];
	});

/** Moves a shape so its bounds' top-left is at a place on the page. */
function moveTo(editor: Editor, shape: TLShape, to: { x: number; y: number }) {
	const bounds = editor.getShapePageBounds(shape);
	if (bounds) editor.updateShape({ id: shape.id, type: shape.type, x: shape.x + to.x - bounds.x, y: shape.y + to.y - bounds.y });
}

/**
 * A block drawn up under the one spoken before it. A block is set down under words that are still
 * arriving and may yet be corrected, so the room left between them is a guess until both have settled.
 */
function snug(editor: Editor, shape: TLShape, above: TLShape | undefined) {
	const here = editor.getShapePageBounds(shape), over = above && editor.getShapePageBounds(above);
	// Only where it was put: a block Casey has moved meanwhile stays where it is.
	if (!here || !over || Math.abs(here.x - over.x) > 1 || here.y < over.maxY) return;
	const start = { x: onGrid(over.x), y: upToGrid(over.maxY + GAP) };
	const spot = freeSpot(boxes(editor, [shape.id]), here, start);
	if (spot.x === start.x && spot.y < here.y) moveTo(editor, shape, spot);
}

/** What a new tree is given clear of other things where it starts: its note and a few branches beside it. */
const TREE_ROOM = { w: GRID * 32, h: GRID * 6 };

/** Whether an arrow ends at a shape: it hangs from something in a mind map. */
const hangs = (editor: Editor, id: TLShapeId) => editor.getBindingsToShape<TLArrowBinding>(id, 'arrow').some((binding) => binding.props.terminal === 'end');

/**
 * Sets a note that hangs from nothing at the start of a new tree: level with the left edge of the
 * trees the voice note has made, below all of them. Casey, 2026-12-04: when a talk moved on, each
 * new subject was left where its draft had been drawn, as a child of the note said before, so the
 * map stepped down and right like a staircase. False when there is no tree yet to go under, or the
 * note hangs from something after all.
 */
function newRoot(editor: Editor, shape: TLShape, session: string[]): boolean {
	if (hangs(editor, shape.id)) return false;
	const others = session.map(long).filter((one) => one !== shape.id && editor.getShape(one) && !editor.isShapeOfType(editor.getShape(one)!, 'arrow'));
	const bounds = others.flatMap((one) => editor.getShapePageBounds(one) ?? []);
	const roots = others.filter((one) => !hangs(editor, one)).flatMap((one) => editor.getShapePageBounds(one) ?? []);
	const size = editor.getShapePageBounds(shape);
	if (!bounds.length || !roots.length || !size) return false;
	const start = { x: onGrid(Math.min(...roots.map((box) => box.x))), y: upToGrid(Math.max(...bounds.map((box) => box.maxY)) + GAP * 3) };
	// Room for the branches too, to its right: a call's block or anything else beside the place would push them far below their note.
	const room = { w: Math.max(size.w, TREE_ROOM.w), h: Math.max(size.h, TREE_ROOM.h) };
	moveTo(editor, shape, freeSpot(boxes(editor, [shape.id]), room, start));
	return true;
}

/** The blocks of one voice note tied to a block by arrows, itself included. */
function tiedTo(editor: Editor, id: TLShapeId, session: Set<TLShapeId>): TLShapeId[] {
	const ties = editor.getCurrentPageShapes().filter((shape): shape is TLArrowShape => shape.type === 'arrow').flatMap((arrow) => {
		const ends = getArrowBindings(editor, arrow);
		return ends.start && ends.end && session.has(ends.start.toId) && session.has(ends.end.toId) ? [[ends.start.toId, ends.end.toId]] : [];
	});
	const found = new Set([id]);
	for (let grew = true; grew; ) {
		grew = false;
		for (const [a, b] of ties) if (found.has(a) !== found.has(b)) grew = !!found.add(a).add(b);
	}
	return [...found];
}

export function voiceCanvas(editor: Editor, deps: TextBlockDeps): VoiceCanvas {
	const text = (id: string) => { const shape = editor.getShape(long(id)); return isText(shape) ? shape : undefined; };
	/**
	 * Sets a voice note's blocks out. While the table keeps a layout of its own (auto layout), that
	 * one is used, over the whole table, so the two never pull against each other; otherwise the
	 * note alone becomes a mind map.
	 */
	const setOut = (given: TLShapeId[]) => {
		const meta = editor.getDocumentSettings().meta;
		// In mind map mode the whole tree the note grew on is set out, as the keyboard sets it out, not only this note's part.
		const tied = mindMapOf(meta) && given.length ? tiedTo(editor, given[0], new Set(editor.getCurrentPageShapeIds())) : given;
		// Mind map mode keeps the table itself, and holds auto layout off while it is on.
		const kept = mindMapOf(meta) ? undefined : layoutOp(autoLayoutOf(meta) ?? '', 'table', []);
		// Laid out from the note nothing in it hangs from, so the tree keeps its root as it grows:
		// left to choose, the layout centres on whichever note has the most arrows, and the map turns inside out.
		const within = new Set(tied);
		const pointedAt = new Set(editor.getCurrentPageShapes().flatMap((shape) => {
			if (shape.type !== 'arrow') return [];
			const ends = getArrowBindings(editor, shape as TLArrowShape);
			return ends.start && ends.end && within.has(ends.start.toId) && within.has(ends.end.toId) ? [ends.end.toId] : [];
		}));
		const root = tied.find((id) => !pointedAt.has(id));
		// In mind map mode a voice note grows the tree the way the keyboard does, so its lines curve like the rest.
		if (mindMapOf(meta) && deps.layOutTree && root) {
			const layOut = deps.layOutTree;
			editor.run(() => layOut(editor, tied.map(short), short(root)));
			return Promise.resolve();
		}
		return deps.perform(kept ?? { op: 'arrange', layout: 'mindmap', ids: tied.map(short), ...(root ? { root: short(root) } : {}), keepSides: true }, true);
	};
	/**
	 * A text block or sticky made the other, in the same place, keeping its arrows. It is another
	 * shape under another id: one id can't change what kind of thing it is.
	 */
	const swap = (shape: TLTextShape | TLNoteShape, as: 'text' | 'note', meta: TLShape['meta'] = shape.meta): TLShapeId => {
		const made = createShapeId();
		const richText = shape.props.richText;
		const place = { id: made, x: shape.x, y: shape.y, rotation: shape.rotation, parentId: shape.parentId, meta: { ...meta } };
		editor.run(() => {
			if (as === 'note') editor.createShape<TLNoteShape>({ ...place, type: 'note', props: { richText } });
			else editor.createShape<TLTextShape>({ ...place, type: 'text', props: { richText, ...(plain(editor, shape).length <= 48 ? { autoSize: true } : { autoSize: false, w: VOICE_BLOCK_WIDTH }) } });
			// Its arrows are tied to what it is now before it goes, so none is left with an end on nothing.
			for (const binding of editor.getBindingsToShape<TLArrowBinding>(shape.id, 'arrow')) {
				editor.deleteBinding(binding);
				editor.createBinding<TLArrowBinding>({ id: createBindingId(), type: 'arrow', fromId: binding.fromId, toId: made, props: binding.props, meta: binding.meta });
			}
			editor.deleteShapes([shape.id]);
		});
		return made;
	};
	// What shows of the table: a step of history that changes none of it is passed over.
	const stamp = () => JSON.stringify([editor.getCurrentPageShapes().map((shape) => [shape.id, shape.type, shape.parentId, Math.round(shape.x), Math.round(shape.y), shape.rotation, shape.props]), editor.getCurrentPageShapes().flatMap((shape) => (shape.type === 'arrow' ? [editor.getBindingsFromShape(shape.id, 'arrow').map((binding) => binding.toId)] : []))]);
	// A block of a voice note: a text block, or the sticky one was made into.
	const own = (id: string) => { const shape = editor.getShape(long(id)); return isText(shape) || (shape?.type === 'note' && shape.meta.voice) ? (shape as TLTextShape | TLNoteShape) : undefined; };
	return {
		kind(id) {
			const type = editor.getShape(long(id))?.type;
			return type === 'text' || type === 'note' ? type : undefined;
		},
		recast(id, as) {
			const shape = own(id);
			if (!shape || shape.type === as) return undefined;
			return short(swap(shape, as, { voice: true }));
		},
		selected() {
			return editor.getSelectedShapeIds().map(short);
		},
		convert(as, ids) {
			const shapes = (ids ? ids.map((id) => editor.getShape(long(id))) : editor.getCurrentPageShapesSorted()).filter((shape): shape is TLTextShape | TLNoteShape => !!shape && (shape.type === 'text' || shape.type === 'note') && shape.type !== as);
			if (!shapes.length) return [];
			editor.markHistoryStoppingPoint('convert');
			const made: [string, string][] = [];
			const chosen = new Set<string>(editor.getSelectedShapeIds());
			editor.run(() => { for (const shape of shapes) made.push([short(shape.id), short(swap(shape, as))]); });
			const now = made.map(([, id]) => long(id));
			// What was selected stays selected, as what it is now.
			const became = new Map(made.map(([was, id]) => [long(was) as string, long(id)]));
			if (!editor.getEditingShapeId() && shapes.some((shape) => chosen.has(shape.id))) editor.select(...[...chosen].map((id) => became.get(id) ?? (id as TLShapeId)));
			// A sticky is larger than the words it held, and text smaller: whatever one now lies on makes room.
			for (const id of now) deps.pushAside(editor, id);
			return made;
		},
		history(kind, times) {
			let taken = 0;
			for (let step = 0; step < times; step++) {
				const before = stamp();
				let changed = false;
				for (let tries = 0; tries < 12 && !changed && (kind === 'undo' ? editor.getCanUndo() : editor.getCanRedo()); tries++) {
					if (kind === 'undo') editor.undo(); else editor.redo();
					changed = stamp() !== before;
				}
				if (!changed) break;
				taken++;
			}
			return taken;
		},
		write(id, words, after, by, under) {
			const current = id ? text(id) : undefined;
			if (current) {
				// Still where the next note goes: the tree may have grown there since (a passage let go mid-turn, set down after the draft began).
				// Clear of what was there before it (a note not yet hung, another voice's words), but not of what came after: two drafts would leapfrog down.
				const newer = editor.getSortedChildIdsForParent(current.parentId).filter((one) => (editor.getShape(one)?.index ?? '') > current.index);
				const slot = under ? childSlot(editor, under, { w: current.props.w, h: SLOT.h }, [current.id, ...newer]) : undefined;
				const moved = slot && (Math.round(slot.x) !== Math.round(current.x) || Math.round(slot.y) !== Math.round(current.y)) ? { x: Math.round(slot.x), y: Math.round(slot.y) } : {};
				editor.updateShape<TLTextShape>({ id: current.id, type: 'text', ...moved, props: { richText: toRichText(words) } });
				// Following, the words being added stay in view as the draft grows.
				if (cameraOf(editor) === 'follow') follow(editor, current.id);
				return short(current.id);
			}
			const made = createShapeId();
			editor.markHistoryStoppingPoint('voice note');
			editor.run(() => {
				editor.createShape<TLTextShape>({ id: made, type: 'text', x: 0, y: 0, props: { richText: toRichText(words), autoSize: false, w: VOICE_BLOCK_WIDTH }, meta: { voice: true, ...(by ? { by } : {}) } });
				const size = editor.getShapePageBounds(made)!;
				const above = after ? editor.getShapePageBounds(long(after)) : undefined;
				// Under the block before it, in the nearest place nothing else stands; the first goes where there is room in view.
				const room = { w: size.w, h: Math.max(size.h, GRID * 4) };
				// In a mind map, where the node it will hang from shows the next note going.
				const slot = under ? childSlot(editor, under, { w: size.w, h: SLOT.h }, [made]) : undefined;
				// Exactly there, where the place was drawn, so the words land where they were shown going; the tree is set out again at the pause.
				const spot = slot ? { x: Math.round(slot.x), y: Math.round(slot.y) } : above ? freeSpot(boxes(editor, [made]), room, { x: onGrid(above.x), y: upToGrid(above.maxY + GAP) }) : deps.openSpot(editor, room);
				editor.updateShape({ id: made, type: 'text', x: spot.x, y: spot.y });
			});
			reveal(editor, made);
			return short(made);
		},
		rewrite(id, words, heard) {
			const shape = own(id);
			if (!shape || plain(editor, shape) !== heard.replace(/\s+/g, ' ').trim()) return false;
			editor.updateShape({ id: shape.id, type: shape.type, props: { richText: toRichText(words) } });
			return true;
		},
		remove(id) {
			const shape = own(id);
			if (!shape) return;
			// An arrow it was hung by as soon as it was said goes with it, not left pointing at nothing.
			const ties = editor.getBindingsToShape<TLArrowBinding>(shape.id, 'arrow').map((binding) => binding.fromId);
			editor.deleteShapes([shape.id, ...ties]);
		},
		texts(limit = 40) {
			return editor.getCurrentPageShapesSorted().flatMap((shape) => {
				const words = editor.isShapeOfType(shape, BLOCK_SHAPE) ? String((shape.props as { title?: string }).title ?? '') : shape.type === 'arrow' || shape.type === 'frame' ? '' : plain(editor, shape);
				return words ? [{ id: short(shape.id), text: words.slice(0, 160) }] : [];
			}).slice(-limit);
		},
		async settle(id, { follows, arrange, session, quiet }) {
			const shape = own(id);
			if (!shape) return;
			// A mind map's label is as wide as its few words, so arrows meet it where it is.
			if (arrange && isText(shape) && !shape.props.autoSize && plain(editor, shape).length <= 48) editor.updateShape<TLTextShape>({ id: shape.id, type: 'text', props: { autoSize: true } });
			const parent = arrange && follows && follows !== id ? editor.getShape(long(follows)) : undefined;
			if (!arrange) {
				snug(editor, shape, editor.getShape(long(session[session.indexOf(id) - 1] ?? '')));
				return deps.pushAside(editor, shape.id);
			}
			// Hung already (as soon as it was said, or settled before): not joined twice.
			const hung = parent && editor.getBindingsToShape<TLArrowBinding>(shape.id, 'arrow').some((binding) => {
				const ends = getArrowBindings(editor, editor.getShape(binding.fromId) as TLArrowShape);
				return ends.start?.toId === parent.id && ends.end?.toId === shape.id;
			});
			const link = parent && !hung ? { from: short(parent.id), to: id } : undefined;
			// A new subject starts a tree of its own, under the trees this voice note has made, not where its draft was drawn.
			const rooted = !parent && mindMapOf(editor.getDocumentSettings().meta) && newRoot(editor, shape, session);
			// Several set down at once (a passage split up) are set out together, once, by `map`: joined now, in the same step as the rest.
			if (quiet) {
				if (link) await (deps.join ? deps.join(editor, [link]) : deps.perform({ op: 'connect', links: [link] }, true));
				return;
			}
			// What the block hangs from is part of its map, whether or not this voice note made it.
			const tiedAfter = () => tiedTo(editor, shape.id, new Set([...session, ...(parent ? [short(parent.id)] : [])].map(long)));
			// Joined and set out in one step: the line is drawn already curved, where the block lands.
			if (link && deps.join && mindMapOf(editor.getDocumentSettings().meta) && deps.layOutTree) {
				const join = deps.join;
				let tied: TLShapeId[] = [];
				editor.run(() => { join(editor, [link]); tied = tiedAfter(); if (tied.length > 1) void setOut(tied); });
				if (tied.length > 1) return revealAll(editor, tied, shape.id);
			} else if (link) await (deps.join ? deps.join(editor, [link]) : deps.perform({ op: 'connect', links: [link] }, true));
			const tied = tiedAfter();
			if (tied.length > 1) {
				await setOut(tied);
				return revealAll(editor, tied, shape.id);
			} else if (parent) {
				// The first block said about something already on the table goes beside it.
				const beside = editor.getShapePageBounds(parent)!, size = editor.getShapePageBounds(shape)!;
				moveTo(editor, shape, freeSpot(boxes(editor, [shape.id]), size, { x: onGrid(beside.maxX + GAP * 4), y: onGrid(beside.y) }));
			} else if (!rooted) deps.pushAside(editor, shape.id);
			reveal(editor, shape.id);
		},
		async map(id, among) {
			if (!editor.getShape(long(id))) return;
			const tied = tiedTo(editor, long(id), new Set(among.map(long)));
			if (tied.length > 1) await setOut(tied);
			revealAll(editor, tied, long(id));
		},
		pending(id, on) {
			const shape = own(id);
			if (shape) editor.run(() => editor.updateShape({ id: shape.id, type: shape.type, opacity: on ? 0.45 : 1 }), { history: 'ignore' });
		},
		show(ids, zoom) {
			const found = ids.map(long).filter((id) => editor.getShape(id));
			// Words being typed by hand are not interrupted by a selection.
			if (editor.getEditingShapeId()) return;
			// Nothing to show: the selection is let go ("new topic").
			if (!found.length) return void (ids.length ? undefined : editor.selectNone());
			editor.select(...found);
			if (zoom) editor.zoomToSelection({ animation: { duration: 320 } });
			else revealAll(editor, found);
		},
		async read() {
			const table = (await deps.perform({ op: 'read' })) as { items?: (VoiceItem & { title?: string })[]; selected?: string[] } | undefined;
			return { items: (table?.items ?? []).filter((item) => !['draw', 'line', 'highlight'].includes(item.type)).map(({ id, type, title, text, x, y, w, h, from, to, parent }) => ({ id, type, ...(title || text ? { text: title || text } : {}), x, y, w, h, ...(from ? { from } : {}), ...(to ? { to } : {}), ...(parent ? { parent } : {}) })), selected: table?.selected ?? [] };
		},
		step(id, direction) {
			return mindNeighbour(editor, id, direction);
		},
		mindMap() {
			return mindMapOf(editor.getDocumentSettings().meta);
		},
		steer(state) {
			steerState(editor).set(state);
		},
		async run(ops) {
			const done: (VoiceOp & { made?: string })[] = [];
			// What a command makes gets its id here; later operations that named it are told the id.
			const made = new Map<string, string>();
			for (const op of ops) {
				try {
					const { as: name, ...rest } = resolveRefs(op, made) as VoiceOp & { as?: string };
					const result = (await deps.perform(rest as VoiceOp)) as { added?: { id?: string }[] } | undefined;
					const added = result?.added?.[0]?.id;
					if (name && added) made.set(name, added);
					done.push(added ? { ...op, made: added } : op);
				} catch (error) { console.error('Voice command failed:', op.op, error); }
			}
			return done;
		},
		edits(heard) {
			let was: { id: TLShapeId; text: string } | undefined;
			return editor.sideEffects.registerAfterChangeHandler('instance_page_state', (prev, next) => {
				if (prev.editingShapeId === next.editingShapeId) return;
				const ended = was && editor.getShape(was.id);
				if (was && ended) heard(was.text, plain(editor, ended));
				const begun = next.editingShapeId ? editor.getShape(next.editingShapeId) : undefined;
				was = begun ? { id: begun.id, text: plain(editor, begun) } : undefined;
			});
		}
	};
}

/**
 * One text block made part of another: its words follow the other's, arrows tied to it are tied
 * to the other instead (one that ran between the two goes, as does one that would double an arrow
 * the other already has with the same thing), and it is removed. One undo divides them again.
 */
export function mergeTextBlocks(editor: Editor, fromId: TLShapeId, intoId: TLShapeId): boolean {
	const from = editor.getShape(fromId), into = editor.getShape(intoId);
	if (!isText(from) || !isText(into) || from.id === into.id) return false;
	editor.markHistoryStoppingPoint('combine text');
	editor.run(() => {
		editor.updateShape<TLTextShape>({ id: into.id, type: 'text', props: { richText: mergeRich(docOf(into), docOf(from)) as unknown as TLTextShape['props']['richText'] }, meta: { ...into.meta, ...(from.meta.voice ? { voice: true } : {}) } });
		// An arrow as the block sees it: which of its ends is here, and what its other end is tied to.
		const tie = (binding: TLArrowBinding) => {
			const arrow = editor.getShape(binding.fromId);
			const ends = arrow?.type === 'arrow' ? getArrowBindings(editor, arrow as TLArrowShape) : undefined;
			const other = ends?.start?.id === binding.id ? ends.end : ends?.start;
			return { arrow, other: other?.toId, key: other ? `${binding.props.terminal}:${other.toId}` : undefined };
		};
		const bindingsTo = (id: TLShapeId) => editor.getBindingsToShape(id, 'arrow') as TLArrowBinding[];
		const held = new Set(bindingsTo(into.id).flatMap((binding) => tie(binding).key ?? []));
		for (const binding of bindingsTo(from.id)) {
			const { arrow, other, key } = tie(binding);
			// One that ran between the two goes, and so does one the other block already has: the same
			// thing pointing at both (or pointed at by both) is left with a single arrow.
			if (!arrow || other === into.id || (key && held.has(key))) { if (arrow) editor.deleteShapes([arrow.id]); continue; }
			if (key) held.add(key);
			const { id: _id, ...rest } = binding;
			editor.deleteBinding(binding);
			editor.createBinding({ ...rest, toId: into.id });
		}
		editor.deleteShapes([from.id]);
	});
	editor.select(into.id);
	return true;
}

/**
 * A sticky note opened for writing with all it says selected, so that typing replaces it. Called
 * from the tap or key that asked: a phone only raises its keyboard for a focus begun there.
 */
export function writeOver(editor: Editor, id: TLShapeId): void {
	const shape = editor.getShape(id);
	if (!shape || shape.type !== 'note' || !editor.canEditShape(shape)) return;
	startEditingShapeWithRichText(editor, shape, { selectAll: true });
	// tldraw's own select-all is heard only by a note already drawn; one made this instant is not, so
	// its words are selected once its writing surface is there. It is asked again then too: tldraw
	// puts the caret at the end a moment after a note opens, unless it was asked to select.
	let tries = 0;
	const select = () => {
		if (editor.getEditingShapeId() !== id) return;
		const writing = editor.getRichTextEditor();
		if (!writing || writing.isDestroyed) { if (++tries < 30) editor.timers.requestAnimationFrame(select); return; }
		editor.emit('select-all-text', { shapeId: id });
		writing.chain().focus().selectAll().run();
	};
	editor.timers.requestAnimationFrame(select);
}

/** The text block under a point other than the one being carried, topmost first. */
function textBlockAt(editor: Editor, point: { x: number; y: number }, carried: TLShapeId): TLTextShape | undefined {
	return editor.getCurrentPageShapesSorted().findLast((shape): shape is TLTextShape => isText(shape) && shape.id !== carried && !!editor.getShapePageBounds(shape)?.containsPoint(point));
}

/**
 * A text block divided at the caret: what comes before stays, what comes after becomes a new
 * block just below, which takes the caret. Returns whether it divided (Enter is left alone at the
 * very start of a block, inside a list, and while an input method is composing).
 */
export function splitTextBlock(editor: Editor, deps: Pick<TextBlockDeps, 'pushAside'>): boolean {
	const shape = editor.getEditingShape();
	const writing = editor.getRichTextEditor();
	if (!isText(shape) || !writing) return false;
	const { doc, selection } = writing.state;
	// Only between the lines of plain paragraphs: a list keeps Enter for its next item.
	if (selection.$from.depth !== 1 || selection.$from.parent.type.name !== 'paragraph') return false;
	const before = trimRich(doc.cut(0, selection.from).toJSON() as RichDoc), after = trimRich(doc.cut(selection.to).toJSON() as RichDoc);
	if (!renderPlaintextFromRichText(editor, before as never).trim()) return false;
	const made = createShapeId();
	editor.markHistoryStoppingPoint('divide text');
	editor.run(() => {
		// Its width is kept: a block that sized itself to one line would otherwise shrink to the words left.
		const width = editor.getShapeGeometry(shape).bounds.w;
		const { richText: _richText, ...look } = shape.props;
		editor.updateShape<TLTextShape>({ id: shape.id, type: 'text', props: { richText: before as never } });
		const height = editor.getShapeGeometry(shape.id).bounds.h * shape.props.scale;
		editor.createShape<TLTextShape>({ id: made, type: 'text', parentId: shape.parentId, x: shape.x, y: shape.y + Math.ceil((height + GAP) / GRID) * GRID, rotation: shape.rotation, props: { ...look, ...(look.autoSize ? {} : { w: width }), richText: after as never }, meta: shape.meta.voice ? { voice: true } : {} });
	});
	deps.pushAside(editor, made);
	startEditingShapeWithRichText(editor, made);
	// The caret goes to the start of what was carried down, as in any outline. tldraw puts it at the
	// end of a block it starts editing unless told where the pointer was, so it is told: the first line.
	requestAnimationFrame(() => {
		const bounds = editor.getShapePageBounds(made);
		if (bounds && editor.getEditingShapeId() === made) editor.emit('place-caret', { shapeId: made, point: editor.pageToScreen({ x: bounds.x + 1, y: bounds.y + 8 }) });
	});
	return true;
}

/**
 * Makes the table's text blocks combine when one is dropped on another, and divide on Enter.
 * While a lone text block is dragged over another, that one is outlined as where it will land.
 */
export function installTextBlocks(editor: Editor, deps: Pick<TextBlockDeps, 'pushAside'>): () => void {
	let carried: TLShapeId | undefined, target: TLShapeId | undefined;
	const clear = () => {
		if (target) editor.setHintingShapes([]);
		carried = target = undefined;
	};
	const onEvent = (info: TLEventInfo) => {
		if (info.type === 'pointer' && info.name === 'pointer_move') {
			// In mind map mode a drop on a node moves the block under it instead (`./dropLinks`).
			const only = editor.isIn('select.translating') && !mindMapOf(editor.getDocumentSettings().meta) ? editor.getOnlySelectedShape() : undefined;
			if (!isText(only ?? undefined)) return clear();
			carried = only!.id;
			const over = textBlockAt(editor, editor.inputs.getCurrentPagePoint(), carried)?.id;
			if (over !== target) editor.setHintingShapes(over ? [over] : []);
			target = over;
		} else if (info.type === 'pointer' && info.name === 'pointer_up') {
			const from = carried, into = target;
			clear();
			if (from && into) mergeTextBlocks(editor, from, into);
		} else if (info.type === 'misc' && (info.name === 'cancel' || info.name === 'interrupt')) clear();
	};
	const onKey = (event: KeyboardEvent) => {
		if (event.key !== 'Enter' || event.shiftKey || event.metaKey || event.ctrlKey || event.altKey || event.isComposing) return;
		if (!splitTextBlock(editor, deps)) return;
		event.preventDefault();
		event.stopPropagation();
	};
	const container = editor.getContainer();
	editor.on('event', onEvent);
	container.addEventListener('keydown', onKey, true);
	return () => {
		editor.off('event', onEvent);
		container.removeEventListener('keydown', onKey, true);
		clear();
	};
}
