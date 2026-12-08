<script lang="ts">
	import type { Snippet } from 'svelte';
	import Spinner from '../ui/Spinner.svelte';

	interface Props {
		/** Where the clipping's picture is served from (`clippingSrc`). */
		src: string;
		/** The words it shows, for anyone who can't see the picture. */
		alt: string;
		/** What stands in until the picture has arrived, and for good when it can't be taken: the quote as plain text. */
		fallback?: Snippet;
		/** Shown as still being taken whatever the picture says: stories pass it. */
		taking?: boolean;
		/** No spinner while it is taken: in a list, the words simply give way to the picture when it is here. */
		quiet?: boolean;
		class?: string;
	}

	let { src, alt, fallback, taking = false, quiet = false, class: className = '' }: Props = $props();

	let loaded = $state<'waiting' | 'ready' | 'failed'>('waiting');
	$effect(() => {
		void src;
		loaded = 'waiting';
	});
	const arrived = $derived(taking ? 'waiting' : loaded);

	/** A picture the browser already holds shows at once. */
	function held(img: HTMLImageElement) {
		if (img.complete && img.naturalWidth) loaded = 'ready';
	}
</script>

<!-- A quote as its page prints it: a picture of the words, cut to their shape, and nothing around it. -->
<figure class="clipping clipping--{arrived} {className}">
	{#if arrived !== 'failed'}
		<img class="clipping-picture" {src} {alt} loading="lazy" decoding="async" draggable="false" use:held onload={() => (loaded = 'ready')} onerror={() => (loaded = 'failed')} />
	{/if}
	{#if arrived !== 'ready' && fallback}<div class="clipping-words">{@render fallback()}</div>{/if}
	{#if arrived === 'waiting' && !quiet}<Spinner over label="Taking the clipping" class="clipping-taking" />{/if}
</figure>

<style>
	.clipping {
		position: relative;
		width: 100%;
		height: 100%;
		margin: 0;
	}

	/* The picture keeps its shape and sits in the block's top-left corner, where its first word is. */
	.clipping-picture {
		display: block;
		width: 100%;
		height: 100%;
		object-fit: contain;
		object-position: left top;
	}

	/* Until it has arrived it takes no room, so the plain quote shows in its place. */
	.clipping--waiting .clipping-picture {
		position: absolute;
		inset: 0;
		opacity: 0;
		pointer-events: none;
	}

	.clipping-words {
		width: 100%;
		height: 100%;
	}

	/* While it is being taken the words step back under the spinner. A picture already kept arrives before either shows. */
	.clipping--waiting .clipping-words {
		animation: step-back 200ms 300ms both;
	}

	.clipping--waiting :global(.clipping-taking) {
		animation: step-in 200ms 300ms both;
	}

	@keyframes step-back {
		to { opacity: 0.4; }
	}

	@keyframes step-in {
		from { opacity: 0; }
	}
</style>
