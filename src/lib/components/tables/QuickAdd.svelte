<script lang="ts" module>
	export type QuickAddKind = 'text' | 'note' | 'search' | 'recent';
</script>

<script lang="ts">
	/*
	 * PROTOTYPE. The quick-add ring: tap the bare table with nothing selected and icons fan out above
	 * the tap, for a text, a sticky note, a search (the Add menu, where a link can be pasted too) or
	 * what was saved lately (its Recent). What is chosen is set down where the tap was. Typing while
	 * the ring is open starts the search with what is typed. Any other press, a scroll or Escape puts
	 * the ring away.
	 */
	import { onMount } from 'svelte';
	import Icon from '../ui/Icon.svelte';
	import type { IconName } from '../ui/Icon.svelte';

	interface Props {
		/** Where the table was tapped, in the window. */
		at: { x: number; y: number };
		/** Whether Search is offered, and typing starts one: the Add drawer is only for someone signed in. */
		search?: boolean;
		/** Whether Recent is offered (it lists the signed-in person's own saves). */
		recent?: boolean;
		/** A choice; for a search begun by typing, `typed` is what was typed. */
		onpick: (kind: QuickAddKind, typed?: string) => void;
		onclose: () => void;
	}

	let { at, search = true, recent = false, onpick, onclose }: Props = $props();

	const ALL: { kind: QuickAddKind; icon: IconName; label: string }[] = [
		{ kind: 'text', icon: 'type', label: 'Text' },
		{ kind: 'note', icon: 'sticky', label: 'Sticky note' },
		{ kind: 'search', icon: 'search', label: 'Search or paste a link (or just start typing)' },
		{ kind: 'recent', icon: 'history', label: 'Recent saves' }
	];
	const items = $derived(ALL.filter((item) => (item.kind !== 'recent' || recent) && (item.kind !== 'search' || search)));
	const RADIUS = 64;
	const BUTTON = 46;

	let width = $state(1200);
	let ring = $state<HTMLDivElement>();
	// Close to the top of the window the icons fan out below the tap instead.
	const below = $derived(at.y < RADIUS + BUTTON + 12);
	// Kept inside the window at its sides.
	const x = $derived(Math.max(RADIUS + BUTTON / 2 + 6, Math.min(width - RADIUS - BUTTON / 2 - 6, at.x)));
	const spots = $derived(
		items.map((item, index) => {
			// An even fan over 120 degrees, above the tap (or below it).
			const step = items.length > 1 ? 120 / (items.length - 1) : 0;
			const angle = ((below ? 150 - index * step : -150 + index * step) * Math.PI) / 180;
			return { ...item, dx: Math.round(Math.cos(angle) * RADIUS), dy: Math.round(Math.sin(angle) * RADIUS) };
		})
	);

	onMount(() => {
		const measure = () => (width = window.innerWidth);
		measure();
		const onkey = (event: KeyboardEvent) => {
			if (event.metaKey || event.ctrlKey || event.altKey) return;
			if (event.key === 'Escape') {
				event.preventDefault();
				onclose();
				return;
			}
			// A letter or the like starts the search with it.
			if (!search || event.key.length !== 1 || event.key === ' ') return;
			event.preventDefault();
			event.stopPropagation();
			onpick('search', event.key);
		};
		// A press anywhere off the ring puts it away (the canvas says so itself; this is for the rest of the page).
		const ondown = (event: PointerEvent) => {
			if (ring && !ring.contains(event.target as Node)) onclose();
		};
		window.addEventListener('resize', measure);
		window.addEventListener('keydown', onkey, true);
		window.addEventListener('pointerdown', ondown, true);
		return () => {
			window.removeEventListener('resize', measure);
			window.removeEventListener('keydown', onkey, true);
			window.removeEventListener('pointerdown', ondown, true);
		};
	});
</script>

<div class="quick-add" bind:this={ring} style:left="{x}px" style:top="{at.y}px" role="menu" aria-label="Add here">
	<span class="dot" aria-hidden="true"></span>
	{#each spots as spot, index (spot.kind)}
		<button
			type="button"
			class="spot"
			role="menuitem"
			style:--dx="{spot.dx}px"
			style:--dy="{spot.dy}px"
			style:--delay="{index * 25}ms"
			style:--size="{BUTTON}px"
			aria-label={spot.label}
			title={spot.label}
			onclick={() => onpick(spot.kind)}
		>
			<Icon name={spot.icon} size={20} />
		</button>
	{/each}
</div>

<style>
	.quick-add {
		position: fixed;
		z-index: var(--z-sticky);
		width: 0;
		height: 0;
		pointer-events: none;
	}
	.dot {
		position: absolute;
		left: -4px;
		top: -4px;
		width: 8px;
		height: 8px;
		border-radius: 50%;
		background: white;
		opacity: 0.7;
		animation: dot 160ms ease-out both;
	}
	.spot {
		position: absolute;
		left: calc(var(--size) / -2);
		top: calc(var(--size) / -2);
		width: var(--size);
		height: var(--size);
		display: inline-flex;
		align-items: center;
		justify-content: center;
		padding: 0;
		border: 1px solid var(--border);
		border-radius: 50%;
		background: rgb(118 118 118 / 0.94);
		color: var(--text-primary);
		cursor: pointer;
		pointer-events: auto;
		backdrop-filter: blur(6px);
		box-shadow: 0 4px 14px rgb(0 0 0 / 0.25);
		transform: translate(var(--dx), var(--dy));
		animation: out 170ms ease-out var(--delay) both;
	}
	.spot:hover,
	.spot:focus-visible {
		background: white;
		color: rgb(40 40 40);
		border-color: white;
	}
	@keyframes out {
		/* Out from near the tap, never over it: a button that starts under the pointer would show as hovered. */
		from {
			opacity: 0;
			transform: translate(calc(var(--dx) * 0.6), calc(var(--dy) * 0.6)) scale(0.7);
		}
		to {
			opacity: 1;
			transform: translate(var(--dx), var(--dy)) scale(1);
		}
	}
	@keyframes dot {
		from {
			transform: scale(0);
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.spot,
		.dot {
			animation-duration: 1ms;
		}
	}
</style>
