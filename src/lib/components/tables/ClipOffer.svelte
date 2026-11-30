<script lang="ts">
	import Button from '../ui/Button.svelte';
	import FloatingBar from '../ui/FloatingBar.svelte';

	interface Props {
		/** Where the block holding the selected words is in the window: the middle of its bottom edge, and its top edge. */
		x: number;
		y: number;
		top?: number;
		onclip: () => void;
	}

	let { x, y, top = y, onclip }: Props = $props();

	let height = $state(0);
	let innerHeight = $state(0);
	let innerWidth = $state(0);
	const GAP = 10;
	/** Under the block, clear of its words and of the device's own selection menu; above it when there is no room under. */
	const under = $derived(!innerHeight || y + GAP + (height || 40) + GAP <= innerHeight);
	const left = $derived(innerWidth ? Math.max(48, Math.min(innerWidth - 48, x)) : x);
</script>

<svelte:window bind:innerHeight bind:innerWidth />

<!--
	Offered beside words selected in a quote: sets them down on the table as a clipping of their own.
	Pressing it must not take the selection away before it is read, so the press itself is held back.
-->
<div
	class="clip-offer"
	class:above={!under}
	style:left="{left}px"
	style:top="{under ? y + GAP : top - GAP}px"
	bind:clientHeight={height}
	onpointerdown={(event) => event.preventDefault()}
	onmousedown={(event) => event.preventDefault()}
	role="presentation"
>
	<FloatingBar label="Selected words" size="sm">
		<Button variant="quiet" size="sm" icon="scissors" onclick={onclip}>Clip</Button>
	</FloatingBar>
</div>

<style>
	.clip-offer {
		position: fixed;
		z-index: var(--z-menu);
		transform: translateX(-50%);
		pointer-events: auto;
	}

	.clip-offer.above {
		transform: translate(-50%, -100%);
	}
</style>
