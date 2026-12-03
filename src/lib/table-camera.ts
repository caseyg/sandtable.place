import type { Choice } from './components/ui/ChoiceMenu.svelte';

/**
 * What the view does while the chat or a voice note works on a table: takes in the whole table
 * after each change, goes to what was just changed, or stays where it was left. A person's own
 * moves (Fit to screen, going to a block, "focus on" said aloud) are never held back.
 */
export type TableCamera = 'fit' | 'follow' | 'stay';

export const CAMERA_CHOICES: (Choice & { value: TableCamera })[] = [
	{ value: 'fit', label: 'Fit to view', icon: 'fit-all' },
	{ value: 'follow', label: 'Follow', icon: 'locate' },
	{ value: 'stay', label: 'Stay put', icon: 'lock' }
];

export const DEFAULT_CAMERA: TableCamera = 'follow';
const KEY = 'tables-camera';
const isCamera = (value: unknown): value is TableCamera => CAMERA_CHOICES.some((choice) => choice.value === value);

/** What was chosen the last time, on this device. */
export function keptCamera(storage: Pick<Storage, 'getItem'> | undefined = safeStorage()): TableCamera {
	try {
		const kept = storage?.getItem(KEY);
		return isCamera(kept) ? kept : DEFAULT_CAMERA;
	} catch {
		return DEFAULT_CAMERA;
	}
}

export function keepCamera(camera: TableCamera, storage: Pick<Storage, 'setItem' | 'removeItem'> | undefined = safeStorage()) {
	try {
		if (camera === DEFAULT_CAMERA) storage?.removeItem(KEY);
		else storage?.setItem(KEY, camera);
	} catch {
		/* private window */
	}
}

export interface Rect { minX: number; minY: number; maxX: number; maxY: number }

/**
 * Following: how the view should move to show `bounds`. Nothing when it is all in view already; a
 * pan no longer than it takes when it fits the view at this zoom, so what was there stays on
 * screen; `'zoom'` when it has outgrown the view. `edge` is kept clear all round, `foot` at the
 * bottom, where the table's bars float.
 */
export function followStep(view: Rect, bounds: Rect, edge: number, foot: number): { dx: number; dy: number } | 'zoom' | null {
	const room = { minX: view.minX + edge, minY: view.minY + edge, maxX: view.maxX - edge, maxY: view.maxY - foot };
	if (bounds.maxX - bounds.minX > room.maxX - room.minX || bounds.maxY - bounds.minY > room.maxY - room.minY) return 'zoom';
	const dx = bounds.maxX > room.maxX ? bounds.maxX - room.maxX : bounds.minX < room.minX ? bounds.minX - room.minX : 0;
	const dy = bounds.maxY > room.maxY ? bounds.maxY - room.maxY : bounds.minY < room.minY ? bounds.minY - room.minY : 0;
	return dx || dy ? { dx, dy } : null;
}

/**
 * Following one block, the newest: how far to pan to show it, never zooming. Nothing when it is in
 * view. A block larger than the view shows its start across and its end down, where the words
 * being added are.
 */
export function panTo(view: Rect, bounds: Rect, edge: number, foot: number): { dx: number; dy: number } | null {
	const room = { minX: view.minX + edge, minY: view.minY + edge, maxX: view.maxX - edge, maxY: view.maxY - foot };
	const wide = bounds.maxX - bounds.minX > room.maxX - room.minX, tall = bounds.maxY - bounds.minY > room.maxY - room.minY;
	const dx = wide ? bounds.minX - room.minX : bounds.maxX > room.maxX ? bounds.maxX - room.maxX : bounds.minX < room.minX ? bounds.minX - room.minX : 0;
	const dy = tall ? bounds.maxY - room.maxY : bounds.maxY > room.maxY ? bounds.maxY - room.maxY : bounds.minY < room.minY ? bounds.minY - room.minY : 0;
	return Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5 ? { dx, dy } : null;
}

function safeStorage(): Storage | undefined {
	try {
		return typeof localStorage === 'undefined' ? undefined : localStorage;
	} catch {
		return undefined;
	}
}
