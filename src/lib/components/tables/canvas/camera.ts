import type { Editor, TLShape, TLShapeId } from 'tldraw';
import { DEFAULT_CAMERA, followStep, panTo, type TableCamera } from '$lib/table-camera';

/**
 * The table's camera while the chat or a voice note works on it (`TableCamera`). Everything they
 * do goes through `attend`, which moves the view once, afterwards, as the setting says; the
 * operations themselves leave the view alone.
 */
const modes = new WeakMap<Editor, TableCamera>();
const depth = new WeakMap<Editor, number>();
const last = new WeakMap<Editor, { ids: TLShapeId[]; at: number }>();

export const cameraOf = (editor: Editor): TableCamera => modes.get(editor) ?? DEFAULT_CAMERA;
export const setCamera = (editor: Editor, camera: TableCamera) => void modes.set(editor, camera);
/** Inside `attend`: the view is moved when the work is done, not by the work. */
export const attending = (editor: Editor) => (depth.get(editor) ?? 0) > 0;

/** Moves the view for these shapes as the setting says: the whole table, just as far as shows them, or not at all. */
export function bring(editor: Editor, ids: TLShapeId[], duration = 220) {
	const camera = cameraOf(editor);
	if (camera === 'stay') return;
	// Words being typed by hand stay where they are: the view waits until the typing ends.
	if (editor.getEditingShapeId()) return;
	if (camera === 'fit') return void (editor.getCurrentPageShapeIds().size && editor.zoomToFit({ animation: { duration } }));
	const bounds = editor.getShapesPageBounds(ids.filter((id) => editor.getShape(id)));
	if (!bounds) return;
	const zoom = editor.getZoomLevel();
	const step = followStep(editor.getViewportPageBounds(), bounds, 40 / zoom, 140 / zoom);
	if (!step) return;
	// Following never zooms: grown past the view, it goes to the newest of them.
	if (step === 'zoom') return follow(editor, ids.filter((id) => editor.getShape(id)).at(-1), duration);
	const at = editor.getCamera();
	editor.setCamera({ x: at.x - step.dx, y: at.y - step.dy, z: at.z }, { animation: { duration } });
}

/**
 * Following the newest block: the view pans just as far as shows it, at the zoom it is at. A block
 * taller than the view shows its end, where words are being added. Held while someone types.
 */
export function follow(editor: Editor, id: TLShapeId | undefined, duration = 220) {
	if (!id || editor.getEditingShapeId()) return;
	const bounds = editor.getShapePageBounds(id);
	if (!bounds) return;
	const zoom = editor.getZoomLevel();
	const step = panTo(editor.getViewportPageBounds(), bounds, 40 / zoom, 140 / zoom);
	if (!step) return;
	const at = editor.getCamera();
	editor.setCamera({ x: at.x - step.dx, y: at.y - step.dy, z: at.z }, { animation: { duration } });
}

/** What the chat or a voice note last changed, if only just: auto layout moves it, and the view goes with it. */
export function bringLast(editor: Editor, within = 4000) {
	const kept = last.get(editor);
	if (kept && Date.now() - kept.at < within) bring(editor, kept.ids);
}

/** Says what was just worked on, for `bringLast`. */
export const worked = (editor: Editor, ids: TLShapeId[]) => void last.set(editor, { ids, at: Date.now() });

/**
 * Runs a piece of work on the table and then moves the view for what it changed. `still` leaves
 * the view where it is whatever the setting (a layout picked by hand). Work inside other work is
 * left to the outermost.
 */
export async function attend<T>(editor: Editor, still: boolean, work: () => T | Promise<T>): Promise<T> {
	if (attending(editor)) return work();
	const before = new Map<TLShapeId, TLShape>(editor.getCurrentPageShapes().map((shape) => [shape.id, shape]));
	depth.set(editor, 1);
	let result: T;
	try { result = await work(); } finally { depth.set(editor, 0); }
	const shapes = editor.getCurrentPageShapes();
	const ids = shapes.filter((shape) => before.get(shape.id) !== shape).map((shape) => shape.id);
	if (still || (!ids.length && shapes.length === before.size)) return result;
	worked(editor, ids);
	bring(editor, ids);
	return result;
}
