import type { Block } from '$lib/tables';
import type { PictureCrop } from '$lib/table-crop';

/**
 * A block's props as the canvas (React) hands them to its Svelte card: state, so a prop that changes
 * many times a second (the crop, while its handles are dragged) updates the card in place instead
 * of drawing it again from nothing.
 */
export function blockState(initial: { block: Block; details: boolean; crop: PictureCrop | null; pictureWidth?: number; arriving?: boolean }) {
	const state = $state(initial);
	return state;
}

/** Any card's props kept as state the same way, for a card that changes as it is written into (a transcript). */
export function liveProps<T extends Record<string, unknown>>(initial: T): T {
	const state = $state(initial);
	return state;
}
