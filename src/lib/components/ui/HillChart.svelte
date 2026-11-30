<script module lang="ts">
	export interface HillChartDot {
		key: string;
		label: string;
		/** 0 (just started) to 100 (done); 50 is the top of the hill. */
		x: number;
		/** Where pressing the dot goes, when the chart is editable. */
		href?: string;
		/** The one this page is about: drawn larger, its label stronger. */
		current?: boolean;
	}
</script>

<script lang="ts">
	import { onDestroy } from 'svelte';
	import { bindDrag, dragThreshold } from '@ui-sdk/core';
	import { clampX, hillHeight, hillSide, stackLevels } from '$lib/draft-hill';

	interface Props {
		dots: HillChartDot[];
		/** Names the chart for assistive technology. */
		label: string;
		/** Dots can be dragged along the hill (or moved with the arrow keys), and each dot and its label is a link. */
		editable?: boolean;
		/** `always` writes each dot's label beside it; `hover` shows it on hover, focus or a tap. Editable charts default to `always`. */
		labels?: 'always' | 'hover';
		/** What the two sides of the hill mean. */
		uphill?: string;
		downhill?: string;
		/** Less height, for a panel. */
		compact?: boolean;
		/** A dot was let go at a new place, or moved by a key. */
		onmove?: (key: string, x: number) => void;
		/** A dot was right-clicked (or its menu key pressed), at this point in the window. */
		onmenu?: (key: string, point: { x: number; y: number }) => void;
	}

	let { dots, label, editable = false, labels, uphill = 'Figuring it out', downhill = 'Getting it done', compact = false, onmove, onmenu }: Props = $props();

	const uid = $props.id();
	let plot: HTMLElement | undefined = $state();
	let dragging = $state<{ key: string; x: number } | null>(null);
	/** The dot whose label a tap brought up, where there is no hover. */
	let shown = $state<string | null>(null);
	let stop: (() => void) | undefined;
	onDestroy(() => stop?.());

	const placed = $derived.by(() => {
		const xs = dots.map((dot) => (dragging?.key === dot.key ? dragging.x : dot.x));
		const levels = stackLevels(xs);
		return dots.map((dot, index) => ({ ...dot, x: xs[index], level: levels[index] }));
	});

	// The hill as a path in a 100 by 100 box that is stretched to the plot, so a dot at x% sits on the line.
	const path = Array.from({ length: 51 }, (_, step) => `${step ? 'L' : 'M'}${step * 2} ${(100 - hillHeight(step * 2) * 100).toFixed(2)}`).join(' ');

	function press(event: PointerEvent, key: string) {
		if (!editable || event.button !== 0 || !plot) return;
		const box = plot.getBoundingClientRect();
		const rtl = getComputedStyle(plot).direction === 'rtl';
		stop?.();
		stop = bindDrag(event.currentTarget as HTMLElement, event, {
			threshold: dragThreshold,
			cancelOnEscape: true,
			onMove: ({ x }) => {
				const along = ((x - box.left) / box.width) * 100;
				dragging = { key, x: clampX(rtl ? 100 - along : along) };
			},
			onEnd: (_event, canceled) => {
				const drop = dragging;
				dragging = null;
				if (drop && !canceled) onmove?.(drop.key, drop.x);
			}
		});
	}

	function keydown(event: KeyboardEvent, dot: HillChartDot) {
		if (!editable || event.metaKey || event.ctrlKey || event.altKey) return;
		const step = event.shiftKey ? 10 : 1;
		const to = { ArrowRight: dot.x + step, ArrowUp: dot.x + step, ArrowLeft: dot.x - step, ArrowDown: dot.x - step, Home: 0, End: 100 }[event.key];
		if (to === undefined) return;
		event.preventDefault();
		onmove?.(dot.key, clampX(Math.round(to)));
	}

	function menu(event: MouseEvent, key: string) {
		if (!onmenu) return;
		event.preventDefault();
		// A menu key reports no pointer: open at the dot.
		const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
		onmenu(key, event.clientX || event.clientY ? { x: event.clientX, y: event.clientY } : { x: box.left + box.width / 2, y: box.bottom });
	}

	const name = (dot: { label: string; x: number }) => `${dot.label}: ${hillSide(dot.x)}, ${Math.round(dot.x)} of 100`;
</script>

<!--
	A hill chart, as Basecamp draws progress: the climb is working out what to do, the top is
	knowing, and the way down is doing it. Dots are positioned over a stretched curve, so the
	chart takes any width.
-->
<figure class="hill" class:compact class:editable data-labels={labels ?? (editable ? 'always' : 'hover')} aria-label={label}>
	<div class="plot" bind:this={plot}>
		<svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
			<line class="middle" x1="50" y1="0" x2="50" y2="100" />
			<path class="curve" d={path} />
		</svg>
		<ul class="dots">
			{#each placed as dot (dot.key)}
				<li
					class="place"
					class:end={dot.x > 55}
					class:current={dot.current}
					class:dragging={dragging?.key === dot.key}
					class:shown={shown === dot.key}
					style:--x="{dot.x}%"
					style:--y="{hillHeight(dot.x) * 100}%"
					style:--level={dot.level}
				>
					{#if editable}
						<a
							class="dot"
							href={dot.href ?? '#'}
							draggable="false"
							data-no-pull
							aria-label={name(dot)}
							aria-describedby="{uid}-keys"
							aria-current={dot.current ? 'true' : undefined}
							onpointerdown={(event) => press(event, dot.key)}
							onkeydown={(event) => keydown(event, dot)}
							oncontextmenu={(event) => menu(event, dot.key)}
						></a>
					{:else}
						<button class="dot" type="button" aria-label={dot.label} onclick={() => (shown = shown === dot.key ? null : dot.key)} onblur={() => (shown = null)}></button>
					{/if}
					{#if editable}
						<!-- The same link as the dot, for a pointer: the dot is the one a keyboard and a screen reader meet. -->
						<a class="label" href={dot.href ?? '#'} draggable="false" data-no-pull tabindex="-1" aria-hidden="true" onpointerdown={(event) => press(event, dot.key)} oncontextmenu={(event) => menu(event, dot.key)}>{dot.label}</a>
					{:else}
						<span class="label" aria-hidden="true">{dot.label}</span>
					{/if}
				</li>
			{/each}
		</ul>
	</div>
	<figcaption class="sides" aria-hidden="true"><span>{uphill}</span><span>{downhill}</span></figcaption>
	{#if editable}<p id="{uid}-keys" class="visually-hidden">Left and Right move it along the hill, Shift for bigger steps. Right-click for more.</p>{/if}
</figure>

<style>
	.hill {
		--dot: 0.875rem;
		--height: 7rem;
		margin: 0;
		/* Room for a dot at either foot of the hill, and for dots stacked at the top. */
		padding: calc(var(--dot) * 2) calc(var(--dot) / 2 + 2px) 0;
	}
	.compact { --height: 5rem; }

	.plot {
		position: relative;
		height: var(--height);
		border-bottom: 1px solid var(--border-strong);
	}

	svg {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		overflow: visible;
	}
	.curve, .middle {
		fill: none;
		stroke: var(--border-strong);
		stroke-width: 1.5;
		vector-effect: non-scaling-stroke;
	}
	.middle {
		stroke: var(--border);
		stroke-width: 1;
		stroke-dasharray: 3 4;
	}

	.dots {
		position: absolute;
		inset: 0;
		margin: 0;
		padding: 0;
		list-style: none;
	}

	.place {
		position: absolute;
		inset-inline-start: var(--x);
		bottom: calc(var(--y) + var(--level) * (var(--dot) + 3px));
		display: flex;
		align-items: center;
		width: 0;
		height: 0;
		transition: inset-inline-start 200ms var(--ease-out), bottom 200ms var(--ease-out);
	}
	.place.dragging { transition: none; z-index: 2; }
	.place:hover, .place:focus-within, .place.shown { z-index: 1; }

	.dot {
		box-sizing: border-box;
		flex: none;
		width: var(--dot);
		height: var(--dot);
		margin-inline-start: calc(var(--dot) / -2);
		padding: 0;
		border: 2px solid var(--bg-primary);
		border-radius: var(--radius-full);
		background: var(--text-primary);
		cursor: default;
		touch-action: none;
		-webkit-touch-callout: none;
		user-select: none;
		transition: scale var(--duration) var(--ease-out);
	}
	/* A dot is small; its hit area is not. */
	.dot::after {
		content: '';
		position: absolute;
		inset: calc(var(--dot) * -0.9) auto auto calc(var(--dot) * -1.4);
		width: calc(var(--dot) * 2.8);
		height: calc(var(--dot) * 1.8);
	}
	.editable .dot { cursor: grab; }
	.dragging .dot, .current.dragging .dot { cursor: grabbing; scale: 1.5; }
	.dot:focus-visible { outline: 2px solid var(--text-primary); outline-offset: 2px; }
	.current .dot { scale: 1.4; }
	@media (hover: hover) {
		.place:not(.current, .dragging) .dot:hover { scale: 1.15; }
	}

	.label {
		flex: none;
		max-width: min(14rem, 42vw);
		margin-inline-start: var(--space-1);
		padding: 1px var(--space-1);
		overflow: hidden;
		border-radius: var(--radius-sm);
		color: var(--text-secondary);
		font-size: var(--fs-xs);
		line-height: var(--lh-snug);
		text-overflow: ellipsis;
		white-space: nowrap;
		pointer-events: none;
		text-decoration: none;
	}
	a.label { pointer-events: auto; cursor: pointer; touch-action: none; user-select: none; -webkit-touch-callout: none; }
	.dragging a.label { cursor: grabbing; }
	@media (hover: hover) {
		a.label:hover { color: var(--text-primary); text-decoration: underline; text-underline-offset: var(--underline-offset); }
	}
	/* Raised to sit on the ground line rather than across it, with a halo where the hill's line passes behind. */
	[data-labels='always'] .label {
		translate: 0 -45%;
		text-shadow: 0 0 2px var(--bg-primary), 0 0 3px var(--bg-primary), 0 0 4px var(--bg-primary), 0 0 5px var(--bg-primary);
	}
	.current .label { color: var(--text-primary); font-weight: var(--fw-medium); }
	/* Past the top, a label reads back toward the middle so it stays inside the chart. */
	.place.end { flex-direction: row-reverse; }
	.place.end .dot { margin-inline-start: 0; margin-inline-end: calc(var(--dot) / -2); }
	.place.end .label { margin-inline: 0 var(--space-1); }

	[data-labels='hover'] .label {
		background: var(--surface-sunken);
		color: var(--text-primary);
		opacity: 0;
		transition: opacity var(--duration) var(--ease-out);
	}
	[data-labels='hover'] .place:hover .label,
	[data-labels='hover'] .place:focus-within .label,
	[data-labels='hover'] .place.shown .label { opacity: 1; }

	.sides {
		display: grid;
		grid-template-columns: 1fr 1fr;
		margin-top: var(--space-1);
		color: var(--text-muted);
		font-size: var(--fs-2xs);
		letter-spacing: var(--tracking-wide);
		text-align: center;
		text-transform: uppercase;
	}

	@media (prefers-reduced-motion: reduce) {
		.place, .dot, .label { transition: none; }
	}
</style>
