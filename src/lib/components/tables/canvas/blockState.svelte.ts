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
