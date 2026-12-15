<script lang="ts">
	/**
	 * The wide hourglass for a pile that is really there: a layer of grains for each account looked
	 * up, and one grain through the neck for each save that is processed, with what processing made
	 * of it on a card beside the neck. Processing moves it: the grain waits in the neck while the
	 * request runs, and goes on past the marks and down to the heap when the answer comes.
	 */
	import { onMount } from 'svelte';
	import { GRAIN_COLORS, type PileSource } from './Hourglass.svelte';
	import GrainCard, { vectorBars, type GrainRow } from './GrainCard.svelte';
	import { createGlass, glassOutline, Sand, POUR_LENGTH, type Glass } from './glass';

	export interface LiveSave {
		title: string;
		url: string;
		/** What processing gave, once it has. */
		facts: { words: number; screenshot: string | null; tags: string[]; dimensions: number | null; vector: number[] } | null;
	}

	let { sources, runs, busy, save, label = 'Your pile' }: {
		sources: PileSource[];
		/** The source of each save sent to be processed, in order. The last is the one `save` describes. */
		runs: string[];
		/** Whether the last one is still being processed. */
		busy: boolean;
		save: LiveSave | null;
		label?: string;
	} = $props();

	const STEPS = ['Text', 'Screenshot', 'Tags', 'Meaning'];
	const total = $derived(sources.reduce((sum, one) => sum + Math.max(0, one.total), 0));
	const done = $derived(sources.reduce((sum, one) => sum + Math.min(one.processed, one.total), 0));
	const number = (n: number) => n.toLocaleString('en-US');
	const short = (url: string) => url.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '');

	let frame: HTMLElement | undefined = $state();
	let rest: HTMLCanvasElement | undefined = $state();
	let moving: HTMLCanvasElement | undefined = $state();
	let mark: HTMLElement | undefined = $state();
	let card: HTMLElement | undefined = $state();
	let shape = $state<{ width: number; height: number; path: string; marks: number[]; rimTop: number; floor: number; rimHalf: number; cx: number; tubeHalf: number; cell: number } | null>(null);
	let steps = $state(0);
	let landed = $state(false);
	let per = $state(1);

	const current = $derived(runs.length ? sources.find((one) => one.id === runs[runs.length - 1]) : undefined);
	const facts = $derived(busy ? null : save?.facts ?? null);
	const rows = $derived<GrainRow[]>([
		{ label: 'Text', value: facts && steps >= 1 ? `${number(facts.words)} words, as Markdown` : null },
		{ label: 'Screenshot', value: facts && steps >= 2 ? (facts.screenshot ? 'Kept' : 'Not taken this time') : null },
		{ label: 'Tags', value: facts && steps >= 3 ? (facts.tags.length ? { tags: facts.tags } : 'None this time') : null },
		{ label: 'Meaning', value: facts && steps >= 4 ? (facts.dimensions ? { vector: vectorBars(facts.vector), note: `${facts.dimensions} numbers` } : 'Not made this time') : null }
	]);

	/** Set when the page is there; the effects below call them. */
	let wake: () => void = () => {};
	let relay: () => void = () => {};
	/** What the sand was last laid out for: only a change in it lays it out again. */
	let laid = '';

	onMount(() => {
		if (!rest || !moving || !frame) return;
		const still = window.matchMedia('(prefers-reduced-motion: reduce)');
		let glass: Glass | null = null;
		let sand: Sand | null = null;
		let lead: { x: number; top: number; bottom: number } | null = null;
		let stale = true;
		let pour = 0;
		let had = 0;
		/** How many of the runs have a grain at rest in the heap. */
		let finished = 0;
		let last = 0;
		let raf = 0;

		function build() {
			if (!rest || !moving || !frame) return;
			const box = frame.getBoundingClientRect();
			if (box.width < 40 || box.height < 40) return;
			glass = createGlass({
				width: box.width, height: box.height, stations: STEPS.length, neck: 0.3,
				sources: sources.map((one) => ({ id: one.id, total: Math.max(0, one.total), color: GRAIN_COLORS[one.id] ?? '#cccccc' }))
			});
			for (const canvas of [rest, moving]) {
				canvas.width = glass.width;
				canvas.height = glass.height;
				canvas.style.width = `${glass.width}px`;
				canvas.style.height = `${glass.height}px`;
			}
			shape = { width: glass.width, height: glass.height, ...glassOutline(glass), rimTop: glass.rimTop, floor: glass.floor, rimHalf: glass.rimHalf, cx: glass.cx, tubeHalf: glass.tubeHalf, cell: glass.cell };
			per = glass.per;
			if (sand) pour = sand.pour;
			sand = new Sand(glass, rest.getContext('2d')!, moving.getContext('2d')!);
			// What was there already stays put; only what is new pours in.
			if (total !== had) { pour = still.matches ? 1 : Math.min(pour, had / Math.max(1, total)) * (1 - POUR_LENGTH); had = total; }
			sand.pour = pour;
			sand.pouring = 1 / 2.4;
			// The saves processed before this: their grains are in the heap already.
			const known = runs.filter((id) => sources.some((one) => one.id === id && one.total > 0)).map((id) => sources.findIndex((one) => one.id === id));
			finished = Math.min(finished, known.length);
			sand.instant = true;
			sand.goal = STEPS.length + 1;
			for (let turn = 0; turn < finished; turn++) {
				if (!sand.feature(known[turn])) break;
				for (let n = 0; n < 3; n++) sand.advance(0);
			}
			sand.instant = still.matches;
			sand.paint();
			if (known.length > finished) { sand.goal = 0; sand.feature(known[finished]); }
			stale = true;
			wake();
		}

		/** Puts the mark on the grain being processed, and a line from it to its card. */
		function point() {
			if (!mark || !sand || !glass || !frame) return;
			if (!sand.stage) { mark.style.opacity = '0'; return; }
			if (stale) {
				stale = false;
				lead = null;
				if (card) {
					const box = frame.getBoundingClientRect();
					const at = card.getBoundingClientRect();
					if (at.left > box.left + glass.cx + glass.tubeHalf && at.top < box.bottom && at.bottom > box.top) lead = { x: at.left - box.left, top: at.top - box.top + 14, bottom: at.bottom - box.top - 14 };
				}
			}
			mark.style.opacity = '1';
			mark.style.transform = `translate(${sand.x.toFixed(1)}px, ${sand.y.toFixed(1)}px)`;
			mark.style.setProperty('--tint', GRAIN_COLORS[sources[sand.featuredSource]?.id] ?? '#ccc');
			const reach = lead && sand.x < lead.x && sand.y > lead.top && sand.y < lead.bottom ? lead.x - sand.x : 0;
			mark.style.setProperty('--reach', `${reach.toFixed(1)}px`);
		}

		function tick(now: number) {
			raf = 0;
			if (!glass || !sand) return;
			const passed = Math.min(64, last ? now - last : 16) / 1000;
			last = now;
			// While the request runs the grain goes into the neck and waits short of the first mark.
			sand.goal = busy ? 0.8 : STEPS.length + 1;
			sand.rate = busy ? 1.2 : 1 / 0.7;
			const going = sand.stage !== null;
			sand.advance(passed);
			if (going && !sand.stage) finished++;
			point();
			if (sand.steps !== steps) steps = sand.steps;
			const down = !sand.stage;
			if (down !== landed) landed = down;
			if (sand.busy) raf = requestAnimationFrame(tick); else last = 0;
		}
		wake = () => { if (!raf) raf = requestAnimationFrame(tick); };
		relay = build;

		const resize = new ResizeObserver(() => { stale = true; build(); });
		resize.observe(frame);
		if (card) resize.observe(card);
		build();
		return () => { cancelAnimationFrame(raf); resize.disconnect(); wake = relay = () => {}; };
	});

	$effect(() => {
		// The pile or the runs changed: lay the sand out again.
		const now = `${sources.map((one) => `${one.id}:${one.total}`).join()} ${runs.join()} ${card ? 1 : 0}`;
		if (now === laid) return;
		laid = now;
		relay();
	});
	$effect(() => {
		void busy;
		wake();
	});
</script>

<figure class="live" aria-label="{label}: {number(total)} saves, {number(done)} processed">
	<figcaption>
		<p class="sum"><strong>{number(done)}</strong> of {number(total)} {total === 1 ? 'save' : 'saves'} processed</p>
		<ul class="legend">
			{#each sources.filter((one) => one.total > 0) as one (one.id)}
				<li><span class="dot" style:background={GRAIN_COLORS[one.id] ?? '#ccc'}></span>{one.name} <span class="muted">{number(one.processed)} / {number(one.total)}</span></li>
			{/each}
		</ul>
	</figcaption>
	<div class="stage">
		<div class="glass" bind:this={frame} style:--cell="{shape?.cell ?? 6}px">
			{#if shape}
				<svg class="shape" width={shape.width} height={shape.height} viewBox="0 0 {shape.width} {shape.height}" aria-hidden="true">
					<path d={shape.path} />
					<rect x={shape.cx - shape.rimHalf - 6} y={shape.rimTop - 6} width={shape.rimHalf * 2 + 12} height="6" />
					<rect x={shape.cx - shape.rimHalf - 6} y={shape.floor} width={shape.rimHalf * 2 + 12} height="6" />
					{#each shape.marks as y, at (at)}
						{@const on = !!facts && steps > at}
						<line class:on x1={shape.cx - shape.tubeHalf - (on ? 10 : 6)} x2={shape.cx - shape.tubeHalf - 2} y1={y} y2={y} />
						<line class:on x1={shape.cx + shape.tubeHalf + 2} x2={shape.cx + shape.tubeHalf + (on ? 10 : 6)} y1={y} y2={y} />
					{/each}
				</svg>
			{/if}
			<canvas bind:this={rest} aria-hidden="true"></canvas>
			<canvas bind:this={moving} aria-hidden="true"></canvas>
			<i class="mark" bind:this={mark} aria-hidden="true"></i>
		</div>
		{#if save && current}
			<article class="card" bind:this={card} aria-live="polite">
				<GrainCard
					color={GRAIN_COLORS[current.id] ?? '#ccc'}
					from={current.name}
					title={save.title}
					url={short(save.url)}
					status={busy ? 'Processing… about 10 seconds' : landed ? 'Processed, and in your pile' : steps < STEPS.length ? 'Done. Here’s what it made…' : 'Done. Falling into place…'}
					{rows}
					shot={!!facts && steps >= 2 && !!facts.screenshot}
					image={facts?.screenshot}
				/>
			</article>
		{/if}
	</div>
	{#if per >= 1.5}<p class="muted note">One grain is about {number(Math.round(per))} saves.</p>{/if}
</figure>

<style>
	.live { margin: 0; display: grid; gap: var(--space-3); }
	p, ul { margin: 0; }
	figcaption { display: grid; gap: var(--space-1); }
	.sum { font-size: var(--fs-md); font-variant-numeric: tabular-nums; }
	.legend { list-style: none; padding: 0; display: flex; flex-wrap: wrap; gap: var(--space-1) var(--space-4); font-size: var(--fs-sm); }
	.legend li { display: flex; align-items: center; gap: var(--space-2); }
	.dot { width: 0.7rem; height: 0.7rem; border-radius: 3px; flex: none; }
	.muted { color: var(--text-muted); }
	.note { font-size: var(--fs-xs); }

	/* The glass is as wide as the page, whatever column it sits in. */
	.stage { position: relative; width: 100vw; margin-inline: calc(50% - 50vw); height: clamp(22rem, 60svh, 30rem); display: grid; grid-template-columns: calc(50vw + 2.75rem) minmax(0, 21rem) minmax(0, 1fr); align-items: center; }
	.glass { position: absolute; inset: 0; overflow: clip; }
	.shape, canvas { position: absolute; left: 0; top: 0; }
	.shape path { fill: rgb(255 255 255 / 0.07); stroke: rgb(255 255 255 / 0.5); stroke-width: 1.5; stroke-linejoin: round; }
	.shape rect { fill: rgb(255 255 255 / 0.6); }
	.shape line { stroke: rgb(255 255 255 / 0.4); stroke-width: 1.5; }
	.shape line.on { stroke: rgb(255 255 255 / 0.95); }
	/* Each grain is a whole number of pixels, so the canvas is one pixel to a pixel and scaled up sharp. */
	canvas { image-rendering: pixelated; }
	/* The save being processed: its grain, larger, in a ring, with a line to its card. */
	.mark { --ring: calc(var(--cell) * 5.4); --reach: 0px; position: absolute; left: 0; top: 0; width: var(--ring); height: var(--ring); margin: calc(var(--ring) / -2) 0 0 calc(var(--ring) / -2); box-sizing: border-box; border-radius: 50%; border: 1.5px solid rgb(255 255 255 / 0.95); background: rgb(0 0 0 / 0.28); opacity: 0; transition: opacity 0.25s var(--ease-out); will-change: transform; pointer-events: none; }
	.mark::before { content: ''; position: absolute; inset: 0; margin: auto; width: calc(var(--cell) * 1.9); height: calc(var(--cell) * 1.9); background: var(--tint, #ccc); outline: 1px solid rgb(255 255 255 / 0.9); }
	.mark::after { content: ''; position: absolute; left: 100%; top: 50%; height: 1px; width: max(0px, calc(var(--reach) - var(--ring) / 2)); background: rgb(255 255 255 / 0.75); }
	.card { grid-column: 2; position: relative; display: grid; gap: var(--space-2); padding: var(--space-3); border-radius: var(--radius-lg); background: rgb(0 0 0 / 0.3); border: 1px solid var(--border); font-size: var(--fs-xs); line-height: 1.4; }

	@media (max-width: 760px) {
		.stage { height: auto; grid-template-columns: minmax(0, 1fr); gap: var(--space-3); }
		.glass { position: relative; inset: auto; height: 20rem; grid-column: 1; }
		.card { grid-column: 1; margin-inline: var(--space-4); }
	}
</style>
