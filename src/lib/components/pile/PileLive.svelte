<script lang="ts">
	/**
	 * The wide hourglass for a pile that is really there: a layer of grains for each account looked
	 * up, and one grain through the neck for each save that is processed, with what processing made
	 * of it on a card beside the neck. Time moves this one, not scrolling: the grain waits in the
	 * neck while the request runs, and goes through when the answer comes.
	 */
	import { onMount } from 'svelte';
	import { GRAIN_COLORS, type PileSource } from './Hourglass.svelte';
	import GrainCard, { vectorBars, type GrainRow } from './GrainCard.svelte';
	import { createGlass, drawGlass, featuredState, FEATURED, POUR_LENGTH, type Glass } from './glass';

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
	let canvas: HTMLCanvasElement | undefined = $state();
	let card: HTMLElement | undefined = $state();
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

	/** Set by the effect below; the drawing loop reads them. */
	let wake: () => void = () => {};
	let relay: () => void = () => {};

	onMount(() => {
		if (!canvas || !frame) return;
		const context = canvas.getContext('2d');
		if (!context) return;
		const still = window.matchMedia('(prefers-reduced-motion: reduce)');
		let glass: Glass | null = null;
		let lead: { x: number; top: number; bottom: number } | null = null;
		let ratio = 1;
		let pour = 0;
		let had = 0;
		let turn = -1;
		let u = 0;
		let last = 0;
		let raf = 0;

		function build() {
			if (!canvas || !frame) return;
			const box = frame.getBoundingClientRect();
			if (box.width < 40 || box.height < 40) return;
			ratio = Math.min(2, window.devicePixelRatio || 1);
			canvas.width = Math.round(box.width * ratio);
			canvas.height = Math.round(box.height * ratio);
			const known = runs.filter((id) => sources.some((one) => one.id === id && one.total > 0));
			glass = createGlass({
				width: box.width, height: box.height, batch: false, stations: STEPS.length,
				sources: sources.map((one) => ({ id: one.id, total: Math.max(0, one.total), color: GRAIN_COLORS[one.id] ?? '#cccccc' })),
				featured: known
			});
			per = glass.per;
			// What was there already stays put; only what is new pours in.
			if (total !== had) { pour = still.matches ? 1 : Math.min(pour, had / Math.max(1, total)) * (1 - POUR_LENGTH); had = total; }
			if (known.length - 1 !== turn) { turn = known.length - 1; u = 0; }
			lead = null;
			if (card && turn >= 0) {
				const at = card.getBoundingClientRect();
				const neck = box.top + (glass.neckTop + glass.neckBottom) / 2;
				if (at.left > box.left + glass.cx + glass.tubeHalf && at.top < neck && at.bottom > neck) lead = { x: at.left - box.left, top: at.top - box.top + 14, bottom: at.bottom - box.top - 14 };
			}
			wake();
		}

		function tick(now: number) {
			raf = 0;
			if (!glass || !context) return;
			const passed = Math.min(64, last ? now - last : 16) / 1000;
			last = now;
			let more = false;
			if (pour < 1) { pour = Math.min(1, pour + passed / 2.4); more = true; }
			if (turn >= 0) {
				// While the request runs the grain goes into the neck and waits short of the first mark.
				const wait = FEATURED.enter + ((FEATURED.leave - FEATURED.enter) / (STEPS.length + 1)) * 0.8;
				const to = busy ? wait : 1;
				if (still.matches) u = to;
				else if (busy) u += (to - u) * Math.min(1, passed * 1.6);
				else u = Math.min(1, u + passed / 3.2);
				if (Math.abs(to - u) > 0.001) more = true; else u = to;
			}
			const progress = turn >= 0 ? (turn + u * FEATURED.length) * glass.turn + (u >= 1 ? 1e-6 : 0) : 0;
			drawGlass(context, glass, { progress, pour, ratio, lead, mark: turn >= 0 });
			const state = featuredState(glass, progress);
			if (state.steps !== steps) steps = state.steps;
			if (state.landed !== landed) landed = state.landed;
			if (more) raf = requestAnimationFrame(tick); else last = 0;
		}
		wake = () => { if (!raf) raf = requestAnimationFrame(tick); };
		relay = build;

		const resize = new ResizeObserver(build);
		resize.observe(frame);
		if (card) resize.observe(card);
		build();
		return () => { cancelAnimationFrame(raf); resize.disconnect(); wake = relay = () => {}; };
	});

	$effect(() => {
		// The pile or the runs changed: lay the sand out again.
		void sources.map((one) => `${one.id}:${one.total}`).join();
		void runs.join();
		void card;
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
		<div class="glass" bind:this={frame}><canvas bind:this={canvas} aria-hidden="true"></canvas></div>
		{#if save && current}
			<article class="card" bind:this={card} aria-live="polite">
				<GrainCard
					color={GRAIN_COLORS[current.id] ?? '#ccc'}
					from={current.name}
					title={save.title}
					url={short(save.url)}
					status={busy ? 'Processing… about 10 seconds' : landed ? 'Processed, and in your pile' : 'Done. Falling into place…'}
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
	.glass { position: absolute; inset: 0; }
	canvas { position: absolute; inset: 0; width: 100%; height: 100%; }
	.card { grid-column: 2; position: relative; display: grid; gap: var(--space-2); padding: var(--space-3); border-radius: var(--radius-lg); background: rgb(0 0 0 / 0.3); border: 1px solid var(--border); font-size: var(--fs-xs); line-height: 1.4; }

	@media (max-width: 760px) {
		.stage { height: auto; grid-template-columns: minmax(0, 1fr); gap: var(--space-3); }
		.glass { position: relative; inset: auto; height: 20rem; grid-column: 1; }
		.card { grid-column: 1; margin-inline: var(--space-4); }
	}
</style>
