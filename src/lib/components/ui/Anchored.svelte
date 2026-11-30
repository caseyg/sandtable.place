<script lang="ts">
	import type { Snippet } from 'svelte';
	import { anchorPlace, type AnchorBounds, type ScreenBox } from '$lib/anchor-place';

	interface Props {
		/** The box it floats beside, in the window. */
		box: ScreenBox;
		/** The edges of the window it stays inside. */
		bounds: AnchorBounds;
		/** How far from the box it floats. */
		gap?: number;
		class?: string;
		children: Snippet;
	}

	let { box, bounds, gap = 12, class: className = '', children }: Props = $props();

	let w = $state(0);
	let h = $state(0);
	const room = $derived(Math.max(0, bounds.right - bounds.left));
	const place = $derived(anchorPlace(box, { w: Math.min(w, room), h }, bounds, gap));
</script>

<!--
	Floats its content beside a box on the screen (`anchorPlace`): above it, under it when there is
	no room above, and always inside `bounds`. It is never wider than the bounds; content that is
	wider scrolls inside it. For a box no element stands for, such as a selection on a canvas.
-->
<div class="anchored {className}" data-side={place.side} style:left="{place.x}px" style:top="{place.y}px" style:max-width="{room}px" style:visibility={w ? 'visible' : 'hidden'} bind:offsetWidth={w} bind:offsetHeight={h}>
	{@render children()}
</div>

<style>
	.anchored {
		position: fixed;
		z-index: var(--z-sticky);
		display: flex;
		width: max-content;
		pointer-events: auto;
	}
</style>
