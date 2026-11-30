/**
 * Says when the table itself has changed: a thing or a tie made, changed or removed. Moving the
 * view, the pointer or the selection are changes to tldraw's store too, and on a large table the
 * work that keeps it in order (areas, arrows) is too much to do again for each of those.
 */
import type { Editor } from 'tldraw';

const marks = new WeakMap<Editor, Set<() => void>>();

/** Calls `mark` at each change to the table's things and ties, as it is made; answers the way to stop. */
export function onTableChange(editor: Editor, mark: () => void): () => void {
	const offs = (['shape', 'binding'] as const).flatMap((type) => [
		editor.sideEffects.registerAfterCreateHandler(type, mark),
		editor.sideEffects.registerAfterChangeHandler(type, mark),
		editor.sideEffects.registerAfterDeleteHandler(type, mark)
	]);
	const held = marks.get(editor) ?? new Set();
	marks.set(editor, held.add(mark));
	return () => {
		offs.forEach((off) => off());
		held.delete(mark);
	};
}

/** For a change made past tldraw's side effects: a whole canvas loaded in place of the one shown. */
export function tableChanged(editor: Editor) {
	marks.get(editor)?.forEach((mark) => mark());
}
