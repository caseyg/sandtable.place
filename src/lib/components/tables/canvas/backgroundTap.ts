/**
 * A tap on the bare table, with nothing selected, asks for the quick-add ring (`QuickAdd.svelte`):
 * a text, a sticky note or a link, set down where the tap was.
 *
 * Only a tap that would otherwise do nothing opens it, so what a press on the background already
 * does is kept: a tap that clears a selection only clears it, a drag still draws a selection box (or
 * pans, with space, the middle button or two fingers), and a double-click still writes a text there
 * (the ring closes at its second press). Not on a read-only table, with another tool taken up, or
 * while something is being written.
 */
import type { Editor, TLEventInfo } from 'tldraw';

/** Where the tap was, in the window; null when the ring should close (another press, a wheel, a pinch). */
export type BackgroundTap = { x: number; y: number } | null;

export function installBackgroundTap(editor: Editor, tell: (tap: BackgroundTap) => void) {
	// Whether the press now down began as a tap on the bare table with nothing selected.
	let armed = false;
	// Whether, as it came up, it was still a press on the canvas (not a selection box, not a pinch).
	let still = false;
	const before = (info: TLEventInfo) => {
		if (info.type === 'wheel' || (info.type === 'pinch' && info.name === 'pinch_start')) {
			armed = false;
			tell(null);
			return;
		}
		if (info.type !== 'pointer') return;
		if (info.name === 'pointer_down') {
			tell(null);
			armed =
				info.target === 'canvas' &&
				info.button === 0 &&
				!info.shiftKey &&
				!info.accelKey &&
				!editor.getIsReadonly() &&
				editor.isIn('select.idle') &&
				!editor.getEditingShapeId() &&
				!editor.getSelectedShapeIds().length &&
				!editor.inputs.getIsPanning() &&
				!editor.inputs.getIsSpacebarPanning();
		} else if (info.name === 'pointer_up') {
			still = armed && editor.isIn('select.pointing_canvas');
		}
	};
	const after = (info: TLEventInfo) => {
		if (info.type !== 'pointer' || info.name !== 'pointer_up') return;
		const tapped = still;
		armed = still = false;
		// tldraw may select something on the way up (a hollow shape's inside): then it was no bare tap.
		if (!tapped || editor.getSelectedShapeIds().length || editor.getEditingShapeId()) return;
		tell({ x: info.point.x, y: info.point.y });
	};
	editor.on('before-event', before);
	editor.on('event', after);
	return () => {
		editor.off('before-event', before);
		editor.off('event', after);
	};
}
