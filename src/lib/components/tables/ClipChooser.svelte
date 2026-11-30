<script lang="ts">
	import Button from '../ui/Button.svelte';
	import ClipWords from './ClipWords.svelte';

	interface Props {
		/** Where the block whose words are being chosen is in the window: its left and top edges. */
		left: number;
		top: number;
		/** The paragraphs to choose from, and the words chosen to begin with. */
		paragraphs: string[];
		selected: string;
		onchange?: (words: string) => void;
		onclip: () => void;
	}

	let { left, top, paragraphs, selected, onchange, onclip }: Props = $props();

	let width = $state(0);
	let height = $state(0);
	let innerWidth = $state(0);
	let innerHeight = $state(0);
	const EDGE = 8;
	/** Over its block, and wholly in the window however near an edge the block is. */
	const x = $derived(Math.max(EDGE, Math.min(left, (innerWidth || Infinity) - width - EDGE)));
	const y = $derived(Math.max(EDGE, Math.min(top, (innerHeight || Infinity) - height - EDGE)));
</script>

<svelte:window bind:innerWidth bind:innerHeight />

<!--
	A quote or clipping opened to choose its words: laid over the block, outside the canvas, so
	presses in it are its own. The words, and under them the one thing to do with those chosen.
-->
<section class="clip-chooser" style:left="{x}px" style:top="{y}px" bind:clientWidth={width} bind:clientHeight={height} aria-label="Words to clip">
	<div class="words"><ClipWords {paragraphs} {selected} {onchange} /></div>
	<div class="actions"><Button variant="quiet" size="sm" icon="scissors" onclick={onclip}>Clip</Button></div>
</section>

<style>
	.clip-chooser {
		position: fixed;
		z-index: var(--z-menu);
		display: flex;
		flex-direction: column;
		box-sizing: border-box;
		width: min(24rem, calc(100vw - 16px));
		max-height: min(26rem, calc(100dvh - 16px));
		border: 1px solid var(--border-strong);
		border-radius: var(--radius-md);
		background: var(--bg-primary);
		box-shadow: 0 6px 24px rgb(0 0 0 / 0.3);
		pointer-events: auto;
	}

	.words {
		flex: 1 1 auto;
		min-height: 0;
		overflow-y: auto;
		overscroll-behavior: contain;
		/* Room over the first line and under the last for the handles' grips. */
		padding: var(--space-6) var(--space-4);
	}

	.actions {
		display: flex;
		justify-content: flex-end;
		padding: var(--space-1) var(--space-2);
		border-top: 1px solid var(--border);
	}
</style>
