/**
 * Keeps each arrow's own place where the arrow is drawn (`$lib/table-arrows` says why). Run as a
 * table opens, for tables saved before this, and after every change that isn't a drag in hand.
 */
import type { Editor, TLArrowShape, TLShapePartial } from 'tldraw';
import { arrowHome } from '$lib/table-arrows';
import { onTableChange } from './tableChanges';

/** Brings home every arrow tied at both ends whose place has been left behind; says how many. */
export function homeArrows(editor: Editor): number {
	const moves: TLShapePartial<TLArrowShape>[] = [];
	for (const shape of editor.getCurrentPageShapes()) {
		if (shape.type !== 'arrow' || shape.rotation) continue;
		const arrow = shape as TLArrowShape;
		// An arrow with a loose end is drawn from its own place: moving that would move the arrow.
		if (editor.getBindingsFromShape(arrow.id, 'arrow').length < 2) continue;
		const drawn = editor.getShapePageBounds(arrow.id);
		const at = editor.getShapePageTransform(arrow.id)?.point();
		if (!drawn || !at) continue;
		const home = arrowHome(at, drawn);
		if (!home) continue;
		const to = editor.getPointInParentSpace(arrow.id, home);
		const dx = to.x - arrow.x, dy = to.y - arrow.y;
		// Its ends, read only when an end comes loose, keep pointing at the same places.
		moves.push({ id: arrow.id, type: 'arrow', x: to.x, y: to.y, props: { start: { x: arrow.props.start.x - dx, y: arrow.props.start.y - dy }, end: { x: arrow.props.end.x - dx, y: arrow.props.end.y - dy } } });
	}
	if (moves.length) editor.run(() => editor.updateShapes(moves), { history: 'ignore', ignoreShapeLock: true });
	return moves.length;
}

/** Arrows are brought home after each change, but not under a drag: the arrow would be chased across the table. */
export function installArrowHomes(editor: Editor): () => void {
	let busy = false;
	// Only a change to the table's things leaves an arrow behind: moving the view or the pointer can't.
	let changed = true;
	const offMark = onTableChange(editor, () => { changed = true; });
	const offChange = editor.sideEffects.registerOperationCompleteHandler(() => {
		if (!changed || busy || editor.isInAny('select.translating', 'select.resizing', 'select.rotating', 'select.dragging_handle', 'arrow.dragging')) return;
		changed = false;
		busy = true;
		try { homeArrows(editor); } finally { busy = false; }
	});
	return () => { offMark(); offChange(); };
}
