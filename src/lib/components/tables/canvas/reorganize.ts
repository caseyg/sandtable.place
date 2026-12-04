/**
 * Reorganize on the canvas (`$lib/reorganize` has the rules): the selected part of a mind map read
 * as notes and the lines between them, and the model's outline applied to it as one change to undo.
 *
 * What is selected counts with everything that hangs from it, so a branch's top note alone stands
 * for its branch. Only the tree changes: lines are re-tied (keeping how they are drawn), headings
 * are added as plain text nodes, and the part is set out again as a mind map. A line from outside
 * the part (what its top note hung from) stays where it was, and a heading the model put on top
 * hangs from it in turn.
 */
import { getArrowBindings, renderPlaintextFromRichText, createShapeId, toRichText, type Editor, type TLArrowShape, type TLShape, type TLShapeId, type TLTextShape } from 'tldraw';
import type { ReorganizeLine, ReorganizeRequest } from '$lib/reorganize';
import { REORGANIZE_TABLE_MAX } from '$lib/reorganize';
import { GRID } from '$lib/table-layout';

const long = (id: string) => (id.startsWith('shape:') ? id : `shape:${id}`) as TLShapeId;
const short = (id: string) => id.replace(/^shape:/, '');
/** A node of a mind map: anything that takes up room and has words. */
const isNode = (shape: TLShape | undefined): shape is TLShape => !!shape && !['arrow', 'draw', 'line', 'highlight', 'frame', 'group'].includes(shape.type);

/** A node's words; a block's title. */
function wordsOf(editor: Editor, shape: TLShape): string {
	const props = shape.props as { richText?: Parameters<typeof renderPlaintextFromRichText>[1]; title?: string; excerpt?: string };
	if (props.richText) return renderPlaintextFromRichText(editor, props.richText).replace(/\s+/g, ' ').trim();
	return (props.title || props.excerpt || '').replace(/\s+/g, ' ').trim();
}

interface Line { arrow: TLArrowShape; from: TLShapeId; to: TLShapeId }

/** Every arrow tied at both ends, as which node it runs from and to. */
function linesOf(editor: Editor): Line[] {
	return editor.getCurrentPageShapes().filter((shape): shape is TLArrowShape => shape.type === 'arrow').flatMap((arrow) => {
		const ends = getArrowBindings(editor, arrow);
		return ends.start && ends.end && ends.start.toId !== ends.end.toId ? [{ arrow, from: ends.start.toId, to: ends.end.toId }] : [];
	});
}

/** The selected part: the selected nodes with words (or those given), and what hangs from them. */
function partOf(editor: Editor, lines = linesOf(editor), from: TLShape[] = editor.getSelectedShapes()): TLShape[] {
	const below = new Map<TLShapeId, TLShapeId[]>();
	for (const line of lines) below.set(line.from, [...(below.get(line.from) ?? []), line.to]);
	const seen = new Set<TLShapeId>();
	const walk = (id: TLShapeId) => {
		if (seen.has(id) || seen.size >= REORGANIZE_TABLE_MAX) return;
		const shape = editor.getShape(id);
		if (!isNode(shape) || !wordsOf(editor, shape)) return;
		seen.add(id);
		for (const child of below.get(id) ?? []) walk(child);
	};
	for (const shape of from) walk(shape.id);
	// Reading order: top to bottom, then left to right, as the outline is read.
	return [...seen].map((id) => editor.getShape(id)!).sort((a, b) => {
		const one = editor.getShapePageBounds(a)!, other = editor.getShapePageBounds(b)!;
		return one.y - other.y || one.x - other.x;
	});
}

/**
 * Whether Reorganize is offered for the selection: two notes with words, or one that something
 * hangs from (its branch). Cheap, since the table's state is told at every change.
 */
export function reorganizable(editor: Editor): boolean {
	const notes = editor.getSelectedShapes().filter((shape) => isNode(shape) && shape.type !== 'image' && shape.type !== 'video');
	if (notes.length >= 2) return true;
	return notes.length === 1 && editor.getBindingsToShape(notes[0].id, 'arrow').some((binding) => (binding.props as { terminal?: string }).terminal === 'start');
}

/**
 * The selected part of the map as the Worker is asked about it, or the whole table's notes (`all`):
 * its text and stickies, and whatever lines tie into a tree. Null with fewer than two notes.
 */
export function readSection(editor: Editor, options: { all?: boolean } = {}): ReorganizeRequest | null {
	const lines = linesOf(editor);
	const tied = new Set(lines.flatMap((line) => [line.from, line.to]));
	const from = options.all ? editor.getCurrentPageShapes().filter((shape) => shape.type === 'text' || shape.type === 'note' || tied.has(shape.id)) : undefined;
	return requestOf(editor, lines, partOf(editor, lines, from));
}

/** The tree that hangs from one note, as the Worker is asked about it (one part of a whole table, in turn). */
export function readTree(editor: Editor, id: string): ReorganizeRequest | null {
	const shape = editor.getShape(long(id));
	if (!shape) return null;
	const lines = linesOf(editor);
	return requestOf(editor, lines, partOf(editor, lines, [shape]));
}

function requestOf(editor: Editor, lines: Line[], part: TLShape[]): ReorganizeRequest | null {
	if (part.length < 2) return null;
	const inside = new Set(part.map((shape) => shape.id));
	const hung = new Set<TLShapeId>();
	const links = lines.flatMap((line) => {
		if (!inside.has(line.from) || !inside.has(line.to) || hung.has(line.to)) return [];
		hung.add(line.to);
		return [{ from: short(line.from), to: short(line.to) }];
	});
	return { notes: part.map((shape) => ({ id: short(shape.id), text: wordsOf(editor, shape).slice(0, 2000) })), links };
}

export interface ReorganizeDeps {
	/** An arrow from one block to another, drawn as the mind map's lines are. */
	tie(editor: Editor, from: TLShapeId, to: TLShapeId): void;
	/** Sets out the tree a block belongs to again, its root staying where it is (`setOutTreeOf`). */
	setOut(editor: Editor, id: TLShapeId): void;
	/** Finishes at once what the last setting out is still gliding to, so where it ends up can be measured. */
	settle(): void;
}

/**
 * The model's outline applied to the part: one undo takes it all back (with `mark` false, it goes
 * with the changes made since the last, as each part of a whole table does). Answers the ids of
 * the headings made, or null when the part has changed since it was read (a note gone).
 */
export function applySection(editor: Editor, request: ReorganizeRequest, outline: ReorganizeLine[], deps: ReorganizeDeps, options: { mark?: boolean } = {}): string[] | null {
	const inside = new Set(request.notes.map((note) => long(note.id)));
	if ([...inside].some((id) => !isNode(editor.getShape(id)))) return null;
	const lines = linesOf(editor);
	// What the part hung from outside it: the lines into it from elsewhere.
	const outside = lines.filter((line) => inside.has(line.to) && !inside.has(line.from));
	const parents = [...new Set(outside.map((line) => line.from))];
	const tops = outline.filter((line) => line.under === null);
	const first = editor.getShapePageBounds(long(tops.find((line) => !line.text)?.id ?? request.notes[0].id))!;
	const made = new Map<string, TLShapeId>();
	if (options.mark !== false) editor.markHistoryStoppingPoint('reorganize');
	editor.run(() => {
		// Headings first, plain text in the area the part is in, where the first of their notes stands.
		for (const line of outline) {
			if (line.text === undefined) continue;
			const below = outline.find((one) => one.under === line.id && !one.text);
			const near = editor.getShape(long(below?.id ?? request.notes[0].id))!;
			const box = editor.getShapePageBounds(near)!;
			const id = createShapeId();
			const local = editor.getShapeParentTransform(near).clone().invert().applyToPoint({ x: box.x, y: box.y });
			editor.createShape<TLTextShape>({ id, type: 'text', parentId: near.parentId, x: local.x, y: local.y, meta: { mind: true, reorganized: true }, props: { richText: toRichText(line.text), autoSize: true } });
			made.set(line.id, id);
		}
		const real = (id: string) => made.get(id) ?? long(id);
		const into = new Map<TLShapeId, Line>();
		for (const line of lines) if (inside.has(line.to) && inside.has(line.from) && !into.has(line.to)) into.set(line.to, line);
		const spare: TLArrowShape[] = [];
		// Every note in the part hangs from what the outline says: its own line re-tied where it can be, a new one where it had none.
		for (const line of outline) {
			if (line.text !== undefined && line.under === null) continue;
			const to = real(line.id), from = line.under === null ? undefined : real(line.under);
			const had = into.get(to);
			if (had && had.from === from) continue;
			if (had && from) {
				const binding = getArrowBindings(editor, had.arrow).start!;
				const { id: _id, ...rest } = binding;
				editor.deleteBinding(binding);
				editor.createBinding({ ...rest, toId: from });
				continue;
			}
			if (had) spare.push(had.arrow);
			if (from) {
				// A note that hung from outside the part now hangs inside it: one parent each.
				for (const line of outside) if (line.to === to) spare.push(line.arrow);
				deps.tie(editor, from, to);
			}
		}
		// A heading at the top takes the part's place under what it hung from, if that was one note.
		for (const line of tops) if (line.text !== undefined && parents.length === 1) deps.tie(editor, parents[0], made.get(line.id)!);
		if (spare.length) editor.deleteShapes(spare.map((arrow) => arrow.id));
	});
	// Set out again: from what the part hangs from, or tree by tree, one under the other, where the part began.
	const roots = parents.length ? [] : tops.map((line) => made.get(line.id) ?? long(line.id));
	for (const parent of parents) deps.setOut(editor, parent);
	const below = new Map<string, string[]>();
	for (const line of outline) if (line.under) below.set(line.under, [...(below.get(line.under) ?? []), line.id]);
	const treeOf = (id: string): TLShapeId[] => [made.get(id) ?? long(id), ...(below.get(id) ?? []).flatMap(treeOf)];
	let y = first.y;
	for (const [index, root] of roots.entries()) {
		const shape = editor.getShape(root)!;
		const at = editor.getShapeParentTransform(shape).clone().invert().applyToPoint({ x: first.x, y });
		editor.updateShape({ id: root, type: shape.type, x: at.x, y: at.y });
		deps.setOut(editor, root);
		// The tree's own place is known once it has landed: the next starts below it.
		deps.settle();
		// A tree spreads above its root as well as below: one that reaches up into the tree before moves down, whole, clear of it.
		const ids = treeOf(tops[index].id);
		const top = Math.min(...ids.flatMap((id) => editor.getShapePageBounds(id)?.minY ?? []));
		if (index > 0 && top < y) editor.updateShapes(ids.flatMap((id) => { const one = editor.getShape(id); return one ? [{ id, type: one.type, y: one.y + (y - top) }] : []; }));
		y = Math.max(y, ...ids.flatMap((id) => editor.getShapePageBounds(id)?.maxY ?? [])) + GRID * 6;
	}
	return [...made.values()].map(short);
}
