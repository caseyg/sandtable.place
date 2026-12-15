<script lang="ts">
	/**
	 * Sandpile's hourglass, the full width of the page, worked by scrolling. Saves collect in the
	 * top, a layer for each linked source. Then, while the stage stays put and the page scrolls
	 * under it, saves are processed one at a time: the grain goes down the neck past a mark for each
	 * step, and its card beside the neck fills in as it goes. Between them the rest stream through.
	 *
	 * Where everything is depends only on how far the page is scrolled (`./glass`), so scrolling
	 * back undoes it. With reduced motion there is no pinned stage: a still glass and a list.
	 */
	import { onMount } from 'svelte';
	import { GRAIN_COLORS } from './Hourglass.svelte';
	import GrainCard, { vectorBars, type GrainRow } from './GrainCard.svelte';
	import { createGlass, drawGlass, featuredState, progressAt, type Glass } from './glass';
	import type { PileSample } from '$lib/pile-samples';

	let { sources, items, after = '' }: {
		sources: { id: string; name: string; total: number }[];
		items: PileSample[];
		/** The id of what follows, for the link that skips the hourglass. */
		after?: string;
	} = $props();

	const STEPS = ['Text', 'Screenshot', 'Summary', 'Meaning', 'Tags'] as const;
	const DOING = ['Reading the page…', 'Taking a screenshot…', 'Writing a summary…', 'Working out its meaning…', 'Tagging it…'];
	const VECTOR = 256;

	const total = $derived(sources.reduce((sum, one) => sum + one.total, 0));
	const number = (n: number) => n.toLocaleString('en-US');

	let track: HTMLElement | undefined = $state();
	let frame: HTMLElement | undefined = $state();
	let canvas: HTMLCanvasElement | undefined = $state();
	let card: HTMLElement | undefined = $state();

	/** What the words show; set from the drawing loop, only when it changes. */
	let index = $state(0);
	let steps = $state(0);
	let landed = $state(false);
	let linked = $state(0);
	let collected = $state(false);
	let done = $state(0);
	let doneBy = $state<number[]>([]);

	const item = $derived(items[Math.min(index, items.length - 1)]);
	const stepsOf = (at: number) => (at < index ? STEPS.length + 1 : at > index ? -1 : landed ? STEPS.length + 1 : steps);
	const rows = $derived<GrainRow[]>(item ? [
		{ label: 'Text', value: steps >= 1 ? `${number(item.words)} words, as Markdown` : null },
		{ label: 'Screenshot', value: steps >= 2 ? 'Kept, with a copy of the page' : null },
		{ label: 'Summary', value: steps >= 3 ? item.summary : null, long: true },
		{ label: 'Meaning', value: steps >= 4 ? { vector: vectorBars(item.id), note: `${VECTOR} numbers` } : null },
		{ label: 'Tags', value: steps >= 5 ? { tags: item.tags } : null }
	] : []);
	const short = (url: string) => url.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '');

	onMount(() => {
		if (!canvas || !track || !frame) return;
		const context = canvas.getContext('2d');
		if (!context) return;
		const still = window.matchMedia('(prefers-reduced-motion: reduce)');
		let glass: Glass | null = null;
		let lead: { x: number; top: number; bottom: number } | null = null;
		let ratio = 1;
		let target = 0;
		let shown = 0;
		let pour = 0;
		let pourFrom = 0;
		let raf = 0;

		function measure() {
			if (!canvas || !frame) return;
			const box = frame.getBoundingClientRect();
			if (box.width < 40 || box.height < 40) return;
			ratio = Math.min(2, window.devicePixelRatio || 1);
			canvas.width = Math.round(box.width * ratio);
			canvas.height = Math.round(box.height * ratio);
			glass = createGlass({
				width: box.width, height: box.height,
				sources: sources.map((one) => ({ id: one.id, total: one.total, color: GRAIN_COLORS[one.id] ?? '#cccccc' })),
				featured: items.map((one) => one.source), stations: STEPS.length
			});
			// A line from the grain to its card, when the card stands beside the neck.
			lead = null;
			if (card && !still.matches) {
				const at = card.getBoundingClientRect();
				const neck = box.top + (glass.neckTop + glass.neckBottom) / 2;
				if (at.left > box.left + glass.cx + glass.tubeHalf && at.top < neck && at.bottom > neck) lead = { x: at.left - box.left, top: at.top - box.top + 18, bottom: at.bottom - box.top - 18 };
			}
			read();
		}

		/** How far the page is scrolled through the track, 0 to 1. */
		function read() {
			if (!track || !glass) return;
			if (still.matches) {
				// A still picture: two saves done, a third part way.
				target = shown = progressAt(glass, Math.min(2, items.length - 1), 3);
				pour = 1;
			} else {
				const box = track.getBoundingClientRect();
				const room = box.height - window.innerHeight;
				target = room > 0 ? Math.min(1, Math.max(0, -box.top / room)) : 0;
				// The saves start collecting when the top of the glass comes into view.
				if (!pourFrom && box.top < window.innerHeight * 0.8) pourFrom = performance.now();
			}
			if (!raf) raf = requestAnimationFrame(tick);
		}

		function tick(now: number) {
			raf = 0;
			if (!glass || !context) return;
			let more = false;
			if (pour < 1 && pourFrom) {
				// About four seconds, or at once when someone has already scrolled on.
				pour = Math.min(1, (now - pourFrom) / (target > 0.01 ? 700 : 4200));
				more = pour < 1;
			}
			const gap = target - shown;
			if (Math.abs(gap) < 0.0004) shown = target;
			else { shown += gap * 0.22; more = true; }
			const counts = drawGlass(context, glass, { progress: shown, pour, ratio, lead });
			const state = featuredState(glass, shown);
			if (state.index !== index) index = state.index;
			if (state.steps !== steps) steps = state.steps;
			if (state.landed !== landed) landed = state.landed;
			const nowLinked = glass.linkedAt.filter((at) => pour > at || pour >= 1).length;
			if (nowLinked !== linked) linked = nowLinked;
			if ((pour >= 1) !== collected) collected = pour >= 1;
			const saves = counts.done >= glass.count ? total : Math.round(counts.done * glass.per);
			if (saves !== done) {
				done = saves;
				doneBy = counts.bySource.map((grains, at) => (counts.done >= glass!.count ? sources[at].total : Math.min(sources[at].total, Math.round(grains * glass!.per))));
			}
			if (more) raf = requestAnimationFrame(tick);
		}

		const resize = new ResizeObserver(measure);
		resize.observe(frame);
		if (card) resize.observe(card);
		window.addEventListener('scroll', read, { passive: true });
		still.addEventListener('change', measure);
		measure();
		return () => {
			cancelAnimationFrame(raf);
			resize.disconnect();
			window.removeEventListener('scroll', read);
			still.removeEventListener('change', measure);
		};
	});
</script>

<section class="track" bind:this={track} style:--turns={items.length} aria-labelledby="pile-scroll-title">
	<div class="stage">
		<div class="glass" bind:this={frame}><canvas bind:this={canvas} aria-hidden="true"></canvas></div>

		<div class="about">
			<p class="kicker">Your pile</p>
			<h2 id="pile-scroll-title">Every save is a grain of sand.</h2>
			<p class="how moving">Link a place you save things and its saves pour in. Scroll, and they’re processed, one by one.</p>
			<p class="how still">Link a place you save things and its saves pour in. Then they’re processed, one by one.</p>
			<p class="sum"><strong>{number(done)}</strong> of {number(total)} saves processed</p>
			<ul class="legend">
				{#each sources as one, at (one.id)}
					<li class:on={at < linked}><span class="dot" style:background={GRAIN_COLORS[one.id] ?? '#ccc'}></span><span class="name">{one.name}</span> <span class="count">{number(doneBy[at] ?? 0)} / {number(one.total)}</span></li>
				{/each}
			</ul>
		</div>

		{#if item}
			<article class="card" class:ready={collected} class:landed bind:this={card} aria-hidden="true">
				<GrainCard
					color={GRAIN_COLORS[item.source] ?? '#ccc'}
					from="{item.sourceName}{item.place ? ` · ${item.place}` : ''}"
					title={item.title}
					url={short(item.url)}
					status={landed ? 'Processed, and in your pile' : steps >= STEPS.length ? 'Done. Falling into place…' : DOING[steps]}
					nth="{index + 1} of {items.length}"
					{rows}
					shot={steps >= 2}
				/>
			</article>
		{/if}

		{#if after}<a class="skip" href="#{after}">Skip <span>the hourglass</span> ↓</a>{/if}
		<div class="bar" aria-hidden="true"><i></i></div>
	</div>

	<ol class="list" aria-label="Saves being processed">
		{#each items as one, at (one.id)}
			{@const has = stepsOf(at)}
			<li class:waiting={has < 0}>
				<p class="from"><span class="dot" style:background={GRAIN_COLORS[one.source] ?? '#ccc'}></span>{one.sourceName}{one.place ? ` · ${one.place}` : ''}</p>
				<h3>{one.title}</h3>
				<p class="url">{short(one.url)}</p>
				{#if has > STEPS.length}
					<p class="state"><strong>Processed.</strong> {number(one.words)} words of text, a screenshot, a summary, {VECTOR} numbers for its meaning, and tags: {one.tags.join(', ')}.</p>
					<p class="summary">{one.summary}</p>
				{:else if has >= 0}
					<p class="state"><strong>Being processed.</strong> {#if has === 0}Nothing yet.{:else}So far: {STEPS.slice(0, has).join(', ').toLowerCase()}.{/if} Still to come: {STEPS.slice(has).join(', ').toLowerCase()}.</p>
				{:else}
					<p class="state">Waiting in the top of the glass.</p>
				{/if}
			</li>
		{/each}
	</ol>
</section>

<style>
	.track {
		/* The page's column is narrower than the page: break out to the full width. */
		width: 100vw;
		margin-inline: calc(50% - 50vw);
		height: calc(100svh + var(--turns) * 85svh);
		font-size: var(--fs-base);
		view-timeline: --pile-track block;
	}
	.stage {
		position: sticky;
		top: 0;
		height: 100svh;
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(0, 21rem) 9rem minmax(0, 24rem) minmax(0, 1fr);
		align-items: center;
		overflow: clip;
		box-sizing: border-box;
	}
	.glass { position: absolute; inset: var(--space-3) 0; }
	canvas { position: absolute; inset: 0; width: 100%; height: 100%; }
	p, h2, h3, ul, ol { margin: 0; }

	.about { grid-column: 2; position: relative; display: grid; gap: var(--space-2); }
	.kicker { font-size: var(--fs-xs); text-transform: uppercase; letter-spacing: 0.1em; color: var(--text-muted); }
	h2 { font-size: var(--fs-2xl); line-height: 1.15; }
	.how { color: var(--text-secondary); }
	.how.still { display: none; }
	.sum { margin-top: var(--space-2); font-size: var(--fs-md); font-variant-numeric: tabular-nums; }
	.legend { list-style: none; padding: 0; display: grid; grid-template-columns: 1fr 1fr; gap: 0 var(--space-4); font-size: var(--fs-sm); }
	.legend li { display: grid; grid-template-columns: auto 1fr; column-gap: var(--space-2); align-items: center; opacity: 0.35; transition: opacity 0.3s var(--ease-out); padding: 2px 0; }
	.legend li.on { opacity: 1; }
	.legend .count { grid-column: 2; color: var(--text-muted); font-size: var(--fs-xs); font-variant-numeric: tabular-nums; line-height: 1.2; }
	.dot { width: 0.7rem; height: 0.7rem; border-radius: 3px; flex: none; display: inline-block; }

	.card {
		grid-column: 4;
		position: relative;
		display: grid;
		gap: var(--space-3);
		padding: var(--space-4);
		border-radius: var(--radius-lg);
		background: rgb(0 0 0 / 0.3);
		border: 1px solid var(--border);
		font-size: var(--fs-sm);
		line-height: 1.4;
		opacity: 0;
		transition: opacity 0.3s var(--ease-out), border-color 0.3s var(--ease-out);
	}
	.card.ready { opacity: 1; }
	.card.landed { border-color: var(--border-strong); }
	.from { display: flex; align-items: center; gap: var(--space-2); font-size: var(--fs-xs); color: var(--text-secondary); }
	.from, h3, .url { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
	h3 { font-size: var(--fs-md); line-height: 1.25; font-weight: 600; }
	.url { font-family: var(--font-mono); font-size: var(--fs-2xs); color: var(--text-muted); }

	.skip { position: absolute; right: var(--space-4); bottom: var(--space-5); font-size: var(--fs-xs); color: var(--text-secondary); padding: 2px var(--space-3); border-radius: 999px; background: rgb(0 0 0 / 0.3); text-decoration: none; }
	.skip:hover { color: var(--text-primary); text-decoration: underline; }
	.bar { display: none; }

	/* The same saves as a list: for a screen reader here, and for everyone with reduced motion. */
	.list { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); list-style: none; padding: 0; }

	/* How far through the hourglass the page is: a line along the bottom, moved by the scroll itself. */
	@supports ((animation-timeline: view()) and (animation-range: 0% 100%)) {
		.bar { display: block; position: absolute; inset: auto 0 0 0; height: 3px; background: rgb(255 255 255 / 0.12); }
		.bar i { display: block; height: 100%; background: rgb(255 255 255 / 0.7); transform-origin: left; animation: pile-through linear both; animation-timeline: --pile-track; animation-range: contain 0% contain 100%; }
		@keyframes pile-through { from { transform: scaleX(0); } to { transform: scaleX(1); } }
	}

	/* Narrower: the words above the glass, the card below it. */
	@media (max-width: 900px) {
		.stage { grid-template-columns: minmax(0, 1fr); grid-template-rows: auto minmax(0, 1fr) auto; padding: var(--space-3) var(--space-4) var(--space-4); gap: var(--space-2); align-items: stretch; }
		.glass { position: relative; inset: auto; grid-row: 2; margin-inline: calc(var(--space-4) * -1); min-height: 0; }
		.about { grid-column: 1; grid-row: 1; gap: 2px; }
		.kicker, .how { display: none !important; }
		h2 { font-size: var(--fs-lg); }
		.sum { margin: 0; font-size: var(--fs-sm); }
		.legend { display: flex; flex-wrap: wrap; gap: 0 var(--space-3); font-size: var(--fs-xs); }
		.legend li { display: flex; gap: var(--space-1); padding: 0; }
		.legend .count { display: none; }
		.legend .dot { width: 0.55rem; height: 0.55rem; }
		.card { grid-column: 1; grid-row: 3; padding: var(--space-3); gap: var(--space-2); font-size: var(--fs-xs); }
		.skip { top: 2.6rem; bottom: auto; }
		.skip span { display: none; }
	}

	/* Reduced motion: nothing pinned and nothing moving. A still glass, and the saves as a list. */
	@media (prefers-reduced-motion: reduce) {
		.track { height: auto; width: auto; margin-inline: 0; display: grid; gap: var(--space-5); }
		.stage { position: static; height: auto; display: grid; grid-template-columns: minmax(0, 1fr); grid-template-rows: auto auto; gap: var(--space-4); padding: 0; overflow: visible; }
		.glass { position: relative; inset: auto; grid-row: 2; height: min(70svh, 34rem); width: 100vw; margin-inline: calc(50% - 50vw); }
		.about { grid-column: 1; grid-row: 1; gap: var(--space-2); }
		.how.moving, .card, .skip, .bar { display: none !important; }
		.how.still { display: block !important; }
		.legend { display: flex; flex-wrap: wrap; gap: var(--space-1) var(--space-4); }
		.legend li { display: flex; gap: var(--space-2); opacity: 1; }
		.legend .count { display: inline; }
		.list { position: static; width: auto; height: auto; overflow: visible; clip-path: none; display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 17rem), 1fr)); gap: var(--space-4) var(--space-5); font-size: var(--fs-sm); }
		.list li { display: grid; gap: 2px; align-content: start; padding-top: var(--space-3); border-top: 1px solid var(--border-strong); }
		.list li.waiting { border-top-color: var(--border); }
		.list .state { margin-top: var(--space-2); }
		.list .summary { color: var(--text-secondary); }
	}
</style>
