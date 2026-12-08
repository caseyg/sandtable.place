<script lang="ts" module>
	export type NextKind = 'text' | 'note' | 'pieces' | 'similar' | 'recent' | 'search' | 'screenshot';
</script>

<script lang="ts">
	/*
	 * PROTOTYPE. The next-node buttons: with a link selected on its own, a column of buttons stands
	 * beside it, one for each kind of thing that can come next, each joined to the link by a line:
	 * 📝 a text, 🟨 a sticky note, 🧩 pieces of its page, 🧲 things like it, 🆕 what was saved lately,
	 * 🔍 a search, 📷 a screenshot of its page. They stand on the side mind maps grow to, the right,
	 * past the mind map's "+"; with no room there, on the left.
	 */
	import { onMount } from 'svelte';
	import type { ScreenBox } from '$lib/anchor-place';

	interface Props {
		/** Where the link is in the window; null while it is being moved. */
		box: ScreenBox | null;
		/** The kinds offered, in order. */
		kinds: NextKind[];
		/** A screenshot is being taken: 📷 waits. */
		shooting?: boolean;
		onpick: (kind: NextKind) => void;
	}

	let { box, kinds, shooting = false, onpick }: Props = $props();

	const ALL: Record<NextKind, { emoji: string; label: string }> = {
		text: { emoji: '📝', label: 'Next: a text' },
		note: { emoji: '🟨', label: 'Next: a sticky note' },
		pieces: { emoji: '🧩', label: 'Next: pieces of this page' },
		similar: { emoji: '🧲', label: 'Next: things like this' },
		recent: { emoji: '🆕', label: 'Next: something saved lately' },
		search: { emoji: '🔍', label: 'Next: search your saves, or paste a link' },
		screenshot: { emoji: '📷', label: 'Next: a screenshot of this page' }
	};

	const BUTTON = 38, GAP = 6, MARGIN = 8;
	/** Clear of the mind map's "+", which stands 26 px out from the node's side. */
	const OUT = 48;

	let width = $state(1200), height = $state(800);
	const long = $derived(kinds.length * BUTTON + (kinds.length - 1) * GAP);
	const place = $derived.by(() => {
		if (!box) return null;
		const top = Math.max(MARGIN + 56, Math.min(height - long - MARGIN, box.y + box.h / 2 - long / 2));
		const right = box.x + box.w + OUT;
		if (right + BUTTON + MARGIN <= width) return { x: right, y: top, row: false };
		const left = box.x - OUT - BUTTON;
		if (left >= MARGIN) return { x: left, y: top, row: false };
		// No room on either side (a wide link on a phone): a row under it, kept above the table's bars.
		const x = Math.max(MARGIN, Math.min(width - long - MARGIN, box.x + box.w / 2 - long / 2));
		return { x, y: Math.max(MARGIN + 56, Math.min(height - BUTTON - 170, box.y + box.h + OUT - BUTTON / 2)), row: true };
	});

	onMount(() => {
		const measure = () => ((width = window.innerWidth), (height = window.innerHeight));
		measure();
		window.addEventListener('resize', measure);
		return () => window.removeEventListener('resize', measure);
	});
</script>

{#if place && kinds.length}
	<div class="next" class:row={place.row} style:left="{place.x}px" style:top="{place.y}px" style:--size="{BUTTON}px" style:--gap="{GAP}px" role="toolbar" aria-label="Add the next thing after this link" aria-orientation={place.row ? 'horizontal' : 'vertical'}>
		{#each kinds as kind, index (kind)}
			<button
				type="button"
				class="spot"
				style:--delay="{index * 18}ms"
				aria-label={ALL[kind].label}
				title={ALL[kind].label}
				disabled={kind === 'screenshot' && shooting}
				aria-busy={kind === 'screenshot' && shooting ? 'true' : undefined}
				onpointerdown={(event) => event.stopPropagation()}
				onclick={() => onpick(kind)}
			>
				<span aria-hidden="true">{ALL[kind].emoji}</span>
			</button>
		{/each}
	</div>
{/if}

<style>
	.next {
		position: fixed;
		z-index: var(--z-sticky);
		display: flex;
		flex-direction: column;
		gap: var(--gap);
		pointer-events: none;
	}
	.next.row {
		flex-direction: row;
	}
	.spot {
		width: var(--size);
		height: var(--size);
		display: inline-flex;
		align-items: center;
		justify-content: center;
		padding: 0;
		border: 1px solid var(--border);
		border-radius: 50%;
		background: rgb(118 118 118 / 0.94);
		font-size: 18px;
		line-height: 1;
		cursor: pointer;
		pointer-events: auto;
		backdrop-filter: blur(6px);
		box-shadow: 0 3px 10px rgb(0 0 0 / 0.22);
		animation: out 150ms ease-out var(--delay) both;
	}
	.spot:hover,
	.spot:focus-visible {
		background: white;
		border-color: white;
		transform: scale(1.08);
	}
	.spot:disabled {
		cursor: progress;
		opacity: 0.55;
	}
	@keyframes out {
		from {
			opacity: 0;
			transform: translateX(-8px) scale(0.8);
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.spot {
			animation-duration: 1ms;
		}
	}
</style>
