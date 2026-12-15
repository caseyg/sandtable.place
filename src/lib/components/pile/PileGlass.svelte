<script lang="ts">
	import SourceLogo from '$lib/components/SourceLogo.svelte';
	/**
	 * Sandpile's hourglass on its front page: as wide as the page and taller than the window, lying
	 * in the page like anything else. Scrolling only shows more of it. What moves the sand is
	 * processing: here, a loop over a few sample saves. One at a time a save's grain leaves the pile
	 * for the neck, its card beside the neck fills in as each step is done, and it falls to the heap;
	 * then some of the rest follow it down.
	 *
	 * The loop stops while the glass is out of sight or the tab is hidden, and starts over when the
	 * top is empty. With reduced motion there is a still glass and the saves as a list.
	 */
	import { onMount } from 'svelte';
	import { GRAIN_COLORS } from './Hourglass.svelte';
	import GrainCard, { vectorBars, type GrainRow } from './GrainCard.svelte';
	import { createGlass, glassOutline, Sand, type Glass } from './glass';
	import type { PileSample } from '$lib/pile-samples';

	let { sources, items, after = '' }: {
		sources: { id: string; name: string; total: number }[];
		items: PileSample[];
		/** The id of what follows, for the link that skips the hourglass. */
		after?: string;
	} = $props();

	const STEPS = ['Text', 'Screenshot', 'Summary', 'Meaning', 'Tags'] as const;
	const DOING = ['Reading the page…', 'Taking a screenshot…', 'Writing a summary…', 'Working out its meaning…', 'Tagging it…'];
	/** How long each step takes here, and the way out of the neck after the last. */
	const SECONDS = [1, 1.3, 1.5, 1, 0.9, 0.7];
	const VECTOR = 256;
	/** How many times round the samples it takes to empty the top. */
	const ROUNDS = 3;

	const total = $derived(sources.reduce((sum, one) => sum + one.total, 0));
	const number = (n: number) => n.toLocaleString('en-US');

	let frame: HTMLElement | undefined = $state();
	let rest: HTMLCanvasElement | undefined = $state();
	let moving: HTMLCanvasElement | undefined = $state();
	let mark: HTMLElement | undefined = $state();
	let card: HTMLElement | undefined = $state();

	/** The glass's outline, once it is measured. */
	let shape = $state<{ width: number; height: number; path: string; marks: number[]; rimTop: number; floor: number; rimHalf: number; cx: number; tubeHalf: number; cell: number } | null>(null);
	/** What the words show; set from the loop, only when it changes. */
	let index = $state(0);
	let steps = $state(0);
	let stage = $state<'waiting' | 'lift' | 'neck' | 'fall' | 'landed'>('waiting');
	let linked = $state(0);
	let done = $state(0);
	let doneBy = $state<number[]>([]);
	let waiting = $state(0);
	let fading = $state(false);

	const item = $derived(items[index % Math.max(1, items.length)]);
	const landed = $derived(stage === 'landed');
	const shown = $derived(stage === 'waiting' || stage === 'lift' ? 0 : stage === 'neck' ? steps : STEPS.length);
	const stepsOf = (at: number) => (at < index % items.length ? STEPS.length + 1 : at > index % items.length ? -1 : landed ? STEPS.length + 1 : shown);
	const rows = $derived<GrainRow[]>(item ? [
		{ label: 'Text', value: shown >= 1 ? `${number(item.words)} words, as Markdown` : null },
		{ label: 'Screenshot', value: shown >= 2 ? 'Kept, with a copy of the page' : null },
		{ label: 'Summary', value: shown >= 3 ? item.summary : null, long: true },
		{ label: 'Meaning', value: shown >= 4 ? { vector: vectorBars(item.id), note: `${VECTOR} numbers` } : null },
		{ label: 'Tags', value: shown >= 5 ? { tags: item.tags } : null }
	] : []);
	const status = $derived(
		stage === 'waiting' ? 'Next, from the top of the pile' : stage === 'lift' ? 'Leaving the pile…' : stage === 'landed' ? 'Processed, and in your pile'
			: stage === 'neck' && steps < STEPS.length ? DOING[steps] : 'Done. Falling into place…'
	);
	const short = (url: string) => url.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '');

	onMount(() => {
		if (!rest || !moving || !frame) return;
		const still = window.matchMedia('(prefers-reduced-motion: reduce)');
		let glass: Glass | null = null;
		let sand: Sand | null = null;
		/** Where the loop is: nothing yet, saves collecting, between saves, a save going through, the top empty. */
		let phase: 'unseen' | 'pour' | 'gap' | 'item' | 'end' = 'unseen';
		let timer = 0;
		let sent = false;
		let turn = 0;
		let seen = false;
		let raf = 0;
		let last = 0;
		let told = 0;
		/** The card's near edge and its top and bottom, in the glass's own pixels; null when it isn't beside the neck. */
		let lead: { x: number; top: number; bottom: number } | null = null;
		let stale = true;

		const sourceOf = (at: number) => Math.max(0, sources.findIndex((one) => one.id === items[at % items.length]?.source));

		function build() {
			if (!rest || !moving || !frame) return;
			const box = frame.getBoundingClientRect();
			if (box.width < 40 || box.height < 40) return;
			if (glass && glass.width === Math.floor(box.width) && glass.height === Math.floor(box.height) && sand?.instant === still.matches) return;
			const gone = sand && phase !== 'unseen' && phase !== 'pour' ? sand.left : 0;
			glass = createGlass({
				width: box.width, height: box.height, stations: STEPS.length,
				sources: sources.map((one) => ({ id: one.id, total: one.total, color: GRAIN_COLORS[one.id] ?? '#cccccc' }))
			});
			for (const canvas of [rest, moving]) {
				canvas.width = glass.width;
				canvas.height = glass.height;
				canvas.style.width = `${glass.width}px`;
				canvas.style.height = `${glass.height}px`;
			}
			const outline = glassOutline(glass);
			shape = { width: glass.width, height: glass.height, ...outline, rimTop: glass.rimTop, floor: glass.floor, rimHalf: glass.rimHalf, cx: glass.cx, tubeHalf: glass.tubeHalf, cell: glass.cell };
			sand = new Sand(glass, rest.getContext('2d')!, moving.getContext('2d')!);
			sand.instant = still.matches;
			if (still.matches) {
				// A still picture: two saves done and some of the rest with them, a third part way.
				phase = 'item';
				turn = Math.min(2, items.length - 1);
				sand.settle(Math.round(glass.count * 0.3));
				sand.feature(sourceOf(turn));
				sand.goal = 3;
				sand.paint();
				sand.advance(0);
				sand.advance(0);
			} else if (gone) {
				// Measured again part way through: the sand that had fallen stays fallen, and the next save starts.
				sand.settle(gone);
				sand.paint();
				phase = 'gap';
				timer = 0.4;
			} else {
				sand.pour = 0;
				sand.paint();
				phase = seen ? 'pour' : 'unseen';
			}
			stale = true;
			tell(true);
			run();
		}

		/** Tells the words what the sand is doing. */
		function tell(now = false) {
			if (!sand || !glass) return;
			const next = phase === 'item' ? (sand.stage ?? 'landed') : stage === 'landed' && (phase === 'gap' || phase === 'end') ? 'landed' : 'waiting';
			if (next !== stage) stage = next;
			if (turn !== index) index = turn;
			if (sand.steps !== steps) steps = sand.steps;
			const nowLinked = glass.linkedAt.filter((at) => sand!.pour > at || sand!.pour >= 1).length;
			if (nowLinked !== linked) linked = nowLinked;
			// The counts change with every grain: a few times a second is enough.
			if (!now && sand.landed + sand.left === told) return;
			if (!now && performance.now() - toldAt < 150) return;
			toldAt = performance.now();
			told = sand.landed + sand.left;
			const all = sand.landed >= glass.count;
			done = all ? total : Math.round(sand.landed * glass.per);
			doneBy = sand.landedBy.map((grains, at) => (all ? sources[at].total : Math.min(sources[at].total, Math.round(grains * glass!.per))));
			waiting = sand.left >= glass.count ? 0 : total - Math.round(sand.left * glass.per);
		}
		let toldAt = 0;

		/** Puts the mark on the featured grain, and a line from it to its card. */
		function point() {
			if (!mark || !sand || !frame) return;
			if (!sand.stage) { mark.style.opacity = '0'; return; }
			if (stale) {
				stale = false;
				lead = null;
				if (card && glass && !still.matches) {
					const box = frame.getBoundingClientRect();
					const at = card.getBoundingClientRect();
					if (at.left > box.left + glass.cx + glass.tubeHalf && at.top < box.top + glass.floor && at.bottom > box.top) lead = { x: at.left - box.left, top: at.top - box.top + 16, bottom: at.bottom - box.top - 16 };
				}
			}
			mark.style.opacity = '1';
			mark.style.transform = `translate(${sand.x.toFixed(1)}px, ${sand.y.toFixed(1)}px)`;
			mark.style.setProperty('--tint', GRAIN_COLORS[sources[sand.featuredSource]?.id] ?? '#ccc');
			const reach = lead && sand.x < lead.x && sand.y > lead.top && sand.y < lead.bottom ? lead.x - sand.x : 0;
			mark.style.setProperty('--reach', `${Math.max(0, reach).toFixed(1)}px`);
		}

		function tick(now: number) {
			raf = 0;
			if (!glass || !sand) return;
			const passed = Math.min(0.05, last ? (now - last) / 1000 : 0.016);
			last = now;
			if (!still.matches) {
				if (phase === 'pour') {
					sand.pouring = 1 / 4.2;
					if (sand.pour >= 1) { phase = 'gap'; timer = 0.8; }
				} else if (phase === 'gap') {
					timer -= passed;
					if (timer <= 0) {
						if (sand.left >= glass.count) { phase = 'end'; timer = 3; }
						else {
							if (stage === 'landed') turn++;
							sand.feature(sourceOf(turn));
							phase = 'item';
							sent = false;
							sand.goal = STEPS.length + 1;
						}
					}
				} else if (phase === 'item') {
					sand.rate = 1 / SECONDS[sand.steps];
					if (sand.stage === 'fall' && !sent) { sent = true; sand.send(Math.ceil(glass.count / (items.length * ROUNDS)), 3); }
					if (!sand.stage) { stage = 'landed'; phase = 'gap'; timer = 2.4; tell(true); }
				} else if (phase === 'end' && !sand.busy) {
					// The top is empty: a moment to look at the heap, then the saves collect again.
					timer -= passed;
					if (timer <= 0.7 && !fading) fading = true;
					if (timer <= 0) {
						glass = null;
						sand = null;
						fading = false;
						turn = 0;
						stage = 'waiting';
						seen = true;
						build();
						return;
					}
				}
				sand.advance(passed);
			}
			point();
			tell();
			run();
		}

		/** Keeps the loop going while there is someone to see it. */
		function run() {
			if (raf) return;
			if (still.matches || !seen || document.hidden || phase === 'unseen') { last = 0; point(); return; }
			raf = requestAnimationFrame(tick);
		}
		function stop() { cancelAnimationFrame(raf); raf = 0; last = 0; }

		const sight = new IntersectionObserver((entries) => {
			seen = entries.some((one) => one.isIntersecting);
			if (seen && phase === 'unseen') phase = 'pour';
			if (seen) run(); else stop();
		}, { rootMargin: '-10% 0px' });
		sight.observe(frame);
		const hidden = () => { if (document.hidden) stop(); else run(); };
		const moved = () => { stale = true; };
		const again = () => { glass = null; build(); };
		const resize = new ResizeObserver(() => { stale = true; build(); });
		resize.observe(frame);
		if (card) resize.observe(card);
		document.addEventListener('visibilitychange', hidden);
		window.addEventListener('scroll', moved, { passive: true });
		still.addEventListener('change', again);
		build();
		return () => {
			stop();
			sight.disconnect();
			resize.disconnect();
			document.removeEventListener('visibilitychange', hidden);
			window.removeEventListener('scroll', moved);
			still.removeEventListener('change', again);
		};
	});
</script>

<section class="pile-glass" aria-labelledby="pile-glass-title">
	<header class="head">
		<p class="kicker">Your pile</p>
		<h2 id="pile-glass-title">Every save is a grain of sand.</h2>
		<p class="how moving">Link a place you save things and its saves collect in the top. Each is processed in turn, and falls through when it’s done. Scroll down to follow one.</p>
		<p class="how still">Link a place you save things and its saves collect in the top. Each is processed in turn, and falls through when it’s done.</p>
		{#if after}<a class="skip" href="#{after}">Skip the hourglass ↓</a>{/if}
	</header>

	<div class="wrap">
		<div class="glass" class:fading bind:this={frame} style:--cell="{shape?.cell ?? 6}px">
			{#if shape}
				<svg class="shape" width={shape.width} height={shape.height} viewBox="0 0 {shape.width} {shape.height}" aria-hidden="true">
					<path d={shape.path} />
					<rect x={shape.cx - shape.rimHalf - 6} y={shape.rimTop - 6} width={shape.rimHalf * 2 + 12} height="6" />
					<rect x={shape.cx - shape.rimHalf - 6} y={shape.floor} width={shape.rimHalf * 2 + 12} height="6" />
					{#each shape.marks as y, at (at)}
						{@const on = stage !== 'waiting' && stage !== 'lift' && shown > at}
						<line class:on x1={shape.cx - shape.tubeHalf - (on ? 10 : 6)} x2={shape.cx - shape.tubeHalf - 2} y1={y} y2={y} />
						<line class:on x1={shape.cx + shape.tubeHalf + 2} x2={shape.cx + shape.tubeHalf + (on ? 10 : 6)} y1={y} y2={y} />
					{/each}
				</svg>
			{/if}
			<canvas bind:this={rest} aria-hidden="true"></canvas>
			<canvas bind:this={moving} aria-hidden="true"></canvas>
			<i class="mark" bind:this={mark} aria-hidden="true"></i>
			<p class="cap top" aria-hidden="true"><strong>{number(waiting)}</strong> waiting</p>
		</div>
		<p class="cap bottom" aria-hidden="true"><strong>{number(done)}</strong> processed</p>

		<div class="rail">
			<div class="about">
				<p class="sum"><strong>{number(done)}</strong> of {number(total)} saves processed</p>
				<ul class="legend">
					{#each sources as one, at (one.id)}
						<li class:on={at < linked}><span class="dot" style:background={GRAIN_COLORS[one.id] ?? '#ccc'}></span><span class="name"><SourceLogo source={one.id} size={14} /> {one.name}</span> <span class="count">{number(doneBy[at] ?? 0)} / {number(one.total)}</span></li>
					{/each}
				</ul>
			</div>

			{#if item}
				<article class="card" class:landed bind:this={card} aria-hidden="true">
					<GrainCard
						color={GRAIN_COLORS[item.source] ?? '#ccc'}
						from="{item.sourceName}{item.place ? ` · ${item.place}` : ''}"
						title={item.title}
						url={short(item.url)}
						{status}
						nth="Save {(index % items.length) + 1} of {items.length}"
						{rows}
						shot={shown >= 2}
					/>
				</article>
			{/if}
		</div>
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
					<p class="state"><strong>Being processed.</strong> {#if has === 0}Nothing yet.{:else}So far: {STEPS.slice(0, has).join(', ').toLowerCase()}.{/if}{#if has < STEPS.length}{' '}Still to come: {STEPS.slice(has).join(', ').toLowerCase()}.{/if}</p>
				{:else}
					<p class="state">Waiting in the top of the glass.</p>
				{/if}
			</li>
		{/each}
	</ol>
</section>

<style>
	.pile-glass { display: grid; gap: var(--space-5); font-size: var(--fs-base); }
	p, h2, h3, ul, ol { margin: 0; }

	.head { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: var(--space-2) var(--space-4); align-items: end; }
	.head > * { grid-column: 1; }
	.kicker { font-size: var(--fs-xs); text-transform: uppercase; letter-spacing: 0.1em; color: var(--text-muted); }
	h2 { font-size: var(--fs-2xl); line-height: 1.15; }
	.how { color: var(--text-secondary); max-width: 38rem; }
	.how.still { display: none; }
	.head .skip { grid-column: 2; grid-row: 1 / span 3; font-size: var(--fs-xs); color: var(--text-secondary); padding: 2px var(--space-3); border-radius: 999px; background: rgb(0 0 0 / 0.3); text-decoration: none; white-space: nowrap; }
	.skip:hover { color: var(--text-primary); text-decoration: underline; }

	/* The page's column is narrower than the page: the glass breaks out to the full width. */
	.wrap { position: relative; width: 100vw; margin-inline: calc(50% - 50vw); display: grid; grid-template-columns: minmax(0, 1fr); }
	/* About two windows tall, and never so tall for its width that the bulbs become tubes. */
	.glass { position: relative; height: max(60rem, min(205svh, 340vw)); overflow: clip; }
	.shape, canvas { position: absolute; left: 0; top: 0; }
	.shape path { fill: rgb(255 255 255 / 0.07); stroke: rgb(255 255 255 / 0.5); stroke-width: 1.5; stroke-linejoin: round; }
	.shape rect { fill: rgb(255 255 255 / 0.6); }
	.shape line { stroke: rgb(255 255 255 / 0.4); stroke-width: 1.5; }
	.shape line.on { stroke: rgb(255 255 255 / 0.95); }
	/* Each grain is a whole number of pixels, so the canvas is one pixel to a pixel and scaled up sharp. */
	canvas { image-rendering: pixelated; transition: opacity 0.6s var(--ease-out); }
	.fading canvas { opacity: 0; }

	/* The save being processed: its grain, larger, in a ring, with a line to its card. */
	.mark { --ring: calc(var(--cell) * 5.4); --reach: 0px; position: absolute; left: 0; top: 0; width: var(--ring); height: var(--ring); margin: calc(var(--ring) / -2) 0 0 calc(var(--ring) / -2); box-sizing: border-box; border-radius: 50%; border: 1.5px solid rgb(255 255 255 / 0.95); background: rgb(0 0 0 / 0.28); opacity: 0; transition: opacity 0.25s var(--ease-out); will-change: transform; pointer-events: none; }
	.mark::before { content: ''; position: absolute; inset: 0; margin: auto; width: calc(var(--cell) * 1.9); height: calc(var(--cell) * 1.9); background: var(--tint, #ccc); outline: 1px solid rgb(255 255 255 / 0.9); }
	.mark::after { content: ''; position: absolute; left: 100%; top: 50%; height: 1px; width: max(0px, calc(var(--reach) - var(--ring) / 2)); background: rgb(255 255 255 / 0.75); }

	.cap { font-size: var(--fs-sm); color: var(--text-secondary); text-align: center; font-variant-numeric: tabular-nums; }
	.cap strong { color: var(--text-primary); }
	.cap.top { position: absolute; inset: 1.6rem 0 auto; }
	.cap.bottom { padding-top: var(--space-2); }

	/* Beside the neck: the counts on one side, the save being processed on the other. They stay in sight while the neck does. */
	.rail { position: absolute; inset: 27% 0 auto; height: 46%; display: grid; grid-template-columns: minmax(var(--space-4), 1fr) minmax(0, 23rem) 9rem minmax(0, 23rem) minmax(var(--space-4), 1fr); align-items: start; pointer-events: none; }
	.about, .card { position: sticky; top: max(var(--space-5), calc(50svh - 12rem)); pointer-events: auto; }
	.about { grid-column: 2; justify-self: end; width: min(100%, 19rem); display: grid; gap: var(--space-2); margin-top: 3rem; }
	.sum { font-size: var(--fs-md); font-variant-numeric: tabular-nums; }
	.legend { list-style: none; padding: 0; display: grid; grid-template-columns: 1fr 1fr; gap: 0 var(--space-4); font-size: var(--fs-sm); }
	.legend li { display: grid; grid-template-columns: auto 1fr; column-gap: var(--space-2); align-items: center; opacity: 0.35; transition: opacity 0.3s var(--ease-out); padding: 2px 0; }
	.legend li.on { opacity: 1; }
	.legend .count { grid-column: 2; color: var(--text-muted); font-size: var(--fs-xs); font-variant-numeric: tabular-nums; line-height: 1.2; }
	.dot { width: 0.7rem; height: 0.7rem; border-radius: 3px; flex: none; display: inline-block; }

	.card {
		grid-column: 4;
		display: grid;
		gap: var(--space-3);
		padding: var(--space-4);
		border-radius: var(--radius-lg);
		background: rgb(0 0 0 / 0.3);
		border: 1px solid var(--border);
		font-size: var(--fs-sm);
		line-height: 1.4;
		transition: border-color 0.3s var(--ease-out);
	}
	.card.landed { border-color: var(--border-strong); }
	.from { display: flex; align-items: center; gap: var(--space-2); font-size: var(--fs-xs); color: var(--text-secondary); }
	.from, h3, .url { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
	h3 { font-size: var(--fs-md); line-height: 1.25; font-weight: 600; }
	.url { font-family: var(--font-mono); font-size: var(--fs-2xs); color: var(--text-muted); }

	/* The same saves as a list: for a screen reader here, and for everyone with reduced motion. */
	.list { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); list-style: none; padding: 0; }

	/* Narrower: the counts above the glass, and the save on a card that rides the bottom of the window down the glass. */
	@media (max-width: 900px) {
		.head { grid-template-columns: minmax(0, 1fr); }
		.head .skip { grid-column: 1; grid-row: auto; justify-self: start; }
		h2 { font-size: var(--fs-xl); }
		.rail { display: contents; }
		.about { position: static; grid-column: 1; order: -1; width: auto; justify-self: stretch; margin: 0 var(--space-4) var(--space-3); gap: var(--space-1); }
		.sum { font-size: var(--fs-sm); }
		.legend { display: flex; flex-wrap: wrap; gap: 0 var(--space-3); font-size: var(--fs-xs); }
		.legend li { display: flex; gap: var(--space-1); padding: 0; }
		.legend .count { display: none; }
		.legend .dot { width: 0.55rem; height: 0.55rem; }
		.card { grid-column: 1; top: auto; bottom: var(--space-3); margin: var(--space-3) var(--space-3) 0; padding: var(--space-3); gap: var(--space-2); font-size: var(--fs-xs); background: rgb(24 24 28 / 0.8); backdrop-filter: blur(10px); -webkit-backdrop-filter: blur(10px); z-index: 2; }
	}

	/* Reduced motion: nothing moving. A still glass, and the saves as a list. */
	@media (prefers-reduced-motion: reduce) {
		.glass { height: min(70svh, 34rem); }
		.rail { position: static; height: auto; display: contents; }
		.about { position: static; grid-column: 1; order: -1; width: auto; justify-self: stretch; margin: 0 max(var(--space-5), calc(50vw - 30rem)) var(--space-3); }
		.how.moving, .card, .skip { display: none !important; }
		.how.still { display: block; }
		.cap.top { display: none; }
		.legend { display: flex; flex-wrap: wrap; gap: var(--space-1) var(--space-4); font-size: var(--fs-sm); }
		.legend li { display: flex; gap: var(--space-2); opacity: 1; padding: 0; }
		.legend .count { display: inline; grid-column: auto; }
		.list { position: static; width: auto; height: auto; overflow: visible; clip-path: none; display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 17rem), 1fr)); gap: var(--space-4) var(--space-5); font-size: var(--fs-sm); }
		.list li { display: grid; gap: 2px; align-content: start; padding-top: var(--space-3); border-top: 1px solid var(--border-strong); }
		.list li.waiting { border-top-color: var(--border); }
		.list .state { margin-top: var(--space-2); }
		.list .summary { color: var(--text-secondary); }
	}
</style>
