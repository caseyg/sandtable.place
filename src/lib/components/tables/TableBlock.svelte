<script lang="ts">
	import type { Block } from '$lib/tables';
	import type { PictureCrop } from '$lib/table-crop';
	import BlockCard from './BlockCard.svelte';

	interface Props {
		block: Block;
		/** Shows the block's details: its source line and its kind tile. */
		details?: boolean;
		/** The part of a picture block's picture that shows. */
		crop?: PictureCrop | null;
		/** The width of the copy of a whole-page screenshot to show, for how large the block is drawn. */
		pictureWidth?: number;
		/** The block's picture is being made: it is drawn as an empty page until it arrives. */
		arriving?: boolean;
	}

	let { block, details = true, crop = null, pictureWidth, arriving = false }: Props = $props();
</script>

<!-- A block as it sits on a table: its card, filling the size the block was given. -->
<div class="table-block">
	<BlockCard {block} {details} {crop} {pictureWidth} {arriving} />
</div>

<style>
	.table-block {
		position: relative;
		width: 100%;
		height: 100%;
	}
</style>
