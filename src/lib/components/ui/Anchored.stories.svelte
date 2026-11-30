<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import Anchored from './Anchored.svelte';
	import Button from './Button.svelte';
	import FloatingBar from './FloatingBar.svelte';

	const { Story } = defineMeta({ title: 'Primitives/Anchored', parameters: { layout: 'fullscreen' } });

	const bounds = { top: 16, right: 360, bottom: 420, left: 16 };
</script>

{#snippet bar()}
	<FloatingBar label="Selection" size="sm">
		<Button variant="icon" size="sm" icon="duplicate" label="Duplicate" />
		<Button variant="icon" size="sm" icon="trash" label="Delete" />
		<Button variant="icon" size="sm" icon="more" label="More" />
	</FloatingBar>
{/snippet}

{#snippet scene(box: { x: number; y: number; w: number; h: number }, wide = false)}
	<div class="edges" style:left="{bounds.left}px" style:top="{bounds.top}px" style:width="{bounds.right - bounds.left}px" style:height="{bounds.bottom - bounds.top}px"></div>
	<div class="box" style:left="{box.x}px" style:top="{box.y}px" style:width="{box.w}px" style:height="{box.h}px"></div>
	<Anchored {box} {bounds}>
		{#if wide}
			<FloatingBar label="Selection" size="sm">
				{#each ['Details', 'Clipping', 'Crop', 'Screenshot', 'Tags', 'Duplicate', 'Delete'] as label (label)}<Button variant="quiet">{label}</Button>{/each}
			</FloatingBar>
		{:else}
			{@render bar()}
		{/if}
	</Anchored>
{/snippet}

<!-- Centred above the box it belongs to. The dashed line is the edge it stays inside. -->
<Story name="Above" asChild>{@render scene({ x: 110, y: 200, w: 160, h: 120 })}</Story>

<!-- No room above: under the box. -->
<Story name="Under" asChild>{@render scene({ x: 110, y: 30, w: 160, h: 120 })}</Story>

<!-- The box fills the space: over it, at the top. -->
<Story name="Over" asChild>{@render scene({ x: 0, y: 0, w: 380, h: 440 })}</Story>

<!-- A box at the edge: the bar stays inside. -->
<Story name="At the edge" asChild>{@render scene({ x: 300, y: 200, w: 160, h: 120 })}</Story>

<!-- Wider than the space: as wide as the space, and its content scrolls. -->
<Story name="Too wide" asChild>{@render scene({ x: 110, y: 200, w: 160, h: 120 }, true)}</Story>

<style>
	.edges,
	.box {
		position: fixed;
		box-sizing: border-box;
	}

	.edges {
		border: 1px dashed var(--border);
	}

	.box {
		border: 2px solid var(--accent);
	}
</style>
