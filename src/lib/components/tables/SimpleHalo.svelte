<script lang="ts">
	/*
	 * PROTOTYPE (simple table UI). Suggestions as ghosts standing round what is selected: things
	 * like it, from the person's own saves. Tap a ghost and it stays where it stands; drag it and it
	 * stays where it is let go; flick it off with × and the next one takes its place. Nothing here
	 * opens a drawer or a menu: what is offered is already on the table, only not yet kept.
	 */
	import { onMount } from 'svelte';
	import type { ScreenBox } from '$lib/anchor-place';
	import { blockKey, type Block } from '$lib/tables';
	import { likeKey, type LikeThing } from '$lib/table-feed';
	import { sampleSuggestions } from '$lib/simple-samples';
	import BlockCard from './BlockCard.svelte';
	import Icon from '../ui/Icon.svelte';

	interface Props {
		/** Where the selection is in the window; null while it is being moved. */
		box: ScreenBox | null;
		/** The ids selected, joined: a new value is a new selection. */
		selection: string;
		/** What is selected, read when wanted (a note's words change as it is typed). */
		things: () => LikeThing[];
		/** Finds saved things like those; left out, or finding nothing, the samples stand in. */
		similar?: (things: LikeThing[], onpart?: (blocks: Block[]) => void, signal?: AbortSignal) => Promise<Block[]>;
		/** Whether a block is on the table already. */
		placed: (block: Block) => boolean;
		/** A ghost was kept: the block, and where its top left corner is in the window. */
		onkeep: (block: Block, at: { x: number; y: number }, size: { w: number; h: number }) => void;
	}

	let { box, selection, things, similar, placed, onkeep }: Props = $props();

	interface Ghost { block: Block; key: string; slot: number; tilt: number }

	let width = $state(1200), height = $state(800);
	const small = $derived(width < 680);
	const size = $derived(small ? { w: 116, h: 92 } : { w: 156, h: 116 });
	const count = $derived(small ? 4 : 6);

	let pool: Block[] = [];
	let ghosts = $state<Ghost[]>([]);
	let busy = $state(false);
	let sample = $state(false);
	let hushed = $state(false);
	let left = $state(0);
	/** Keys kept or waved away for this selection, so a refill never brings them back. */
	let gone = new Set<string>();
	let asked = '';
	let looking: AbortController | undefined;
	/** Bumped when the table changes under the ring (something kept), so the places are worked out again. */
	let stamp = $state(0);

	const tiltFor = (key: string) => (([...key].reduce((sum, letter) => sum + letter.charCodeAt(0), 0) % 9) - 4) * 0.9;

	function fill() {
		const taken = new Set(ghosts.map((ghost) => ghost.slot));
		const showing = new Set(ghosts.map((ghost) => ghost.key));
		const next = [...ghosts];
		for (let slot = 0; slot < count; slot++) {
			if (taken.has(slot)) continue;
			const at = pool.findIndex((block) => !gone.has(blockKey(block)) && !showing.has(blockKey(block)) && !placed(block));
			if (at < 0) break;
			const [block] = pool.splice(at, 1);
			const key = blockKey(block);
			showing.add(key);
			next.push({ block, key, slot, tilt: tiltFor(key) });
		}
		ghosts = next;
		left = pool.filter((block) => !gone.has(blockKey(block)) && !placed(block)).length;
	}

	function take(found: Block[]) {
		const showing = new Set(ghosts.map((ghost) => ghost.key));
		pool = found.filter((block) => !showing.has(blockKey(block)));
		fill();
	}

	async function look(now: LikeThing[]) {
		looking?.abort();
		const mine = (looking = new AbortController());
		busy = true;
		sample = false;
		const words = now.map((thing) => (thing.block ? `${thing.block.title} ${thing.block.excerpt ?? ''}` : thing.words ?? '')).join(' ');
		let found: Block[] = [];
		if (similar) found = await similar(now, (part) => { if (!mine.signal.aborted) take(part); }, mine.signal).catch(() => []);
		if (mine.signal.aborted) return;
		if (!found.length) {
			sample = true;
			found = sampleSuggestions(words);
			// A stand-in for the wait, so the prototype shows what looking feels like.
			await new Promise((resolve) => setTimeout(resolve, 260));
			if (mine.signal.aborted) return;
		}
		take(found);
		busy = false;
	}

	/** Looks again when what is selected, or what it says, has changed and come to rest. */
	function check() {
		if (hushed || !selection || !box) return;
		const now = things();
		const key = `${selection}\n${now.map(likeKey).join('\n')}`;
		if (key === asked) return;
		if (asked.split('\n')[0] !== selection) {
			ghosts = [];
			gone = new Set();
		} else {
			// The same thing, saying something new: what is showing gives way to what suits it now.
			ghosts = [];
		}
		asked = key;
		pool = [];
		if (!now.length) return void (busy = false);
		void look(now);
	}

	$effect(() => {
		void selection;
		if (!selection) {
			looking?.abort();
			ghosts = [];
			pool = [];
			asked = '';
			busy = false;
			hushed = false;
			return;
		}
		const soon = setTimeout(check, 280);
		const often = setInterval(check, 900);
		return () => { clearTimeout(soon); clearInterval(often); };
	});

	onMount(() => {
		const measure = () => { width = innerWidth; height = innerHeight; };
		measure();
		addEventListener('resize', measure);
		return () => { removeEventListener('resize', measure); looking?.abort(); };
	});

	/** What is on the table already, in the window, so ghosts stand clear of it. */
	function occupied(): ScreenBox[] {
		const out: ScreenBox[] = [];
		for (const shape of document.querySelectorAll<HTMLElement>('.tl-shape')) {
			if (shape.dataset.shapeType === 'arrow' || shape.dataset.shapeType === 'frame') continue;
			const rect = shape.getBoundingClientRect();
			if (rect.width && rect.height && rect.right > 0 && rect.left < width && rect.bottom > 0 && rect.top < height) out.push({ x: rect.left, y: rect.top, w: rect.width, h: rect.height });
		}
		return out;
	}
	const hits = (a: ScreenBox, b: ScreenBox, gap = 6) => a.x < b.x + b.w + gap && a.x + a.w + gap > b.x && a.y < b.y + b.h + gap && a.y + a.h + gap > b.y;

	/** Places for the ghosts: round the selection, nearest first, inside the window and clear of what is there. */
	const slots = $derived.by(() => {
		void stamp;
		if (!box) return [];
		const there = occupied();
		const bounds = { top: 58, left: 8, right: width - 8, bottom: height - (small ? 96 : 104) };
		const middle = { x: box.x + box.w / 2, y: box.y + box.h / 2 };
		const options: { x: number; y: number; far: number }[] = [];
		for (let ring = 0; ring < 3; ring++) {
			const rx = box.w / 2 + size.w / 2 + 26 + ring * (size.w + 14);
			const ry = box.h / 2 + size.h / 2 + 22 + ring * (size.h + 12);
			const steps = 10 + ring * 6;
			for (let step = 0; step < steps; step++) {
				// Starting to the lower right and going round, so the first ghosts stand where a reader looks next.
				const angle = (step / steps) * Math.PI * 2 + Math.PI / 5;
				const x = middle.x + Math.cos(angle) * rx - size.w / 2;
				const y = middle.y + Math.sin(angle) * ry - size.h / 2;
				if (x < bounds.left || y < bounds.top || x + size.w > bounds.right || y + size.h > bounds.bottom) continue;
				const place = { x, y, w: size.w, h: size.h };
				if (there.some((one) => hits(place, one))) continue;
				options.push({ x, y, far: ring * 1000 + step });
			}
		}
		const picked: { x: number; y: number }[] = [];
		for (const option of options.sort((a, b) => a.far - b.far)) {
			if (picked.some((one) => hits({ ...option, w: size.w, h: size.h }, { ...one, w: size.w, h: size.h }, 10))) continue;
			picked.push(option);
			if (picked.length >= count) break;
		}
		return picked;
	});

	let drag = $state<{ key: string; dx: number; dy: number; moved: boolean; startX: number; startY: number } | null>(null);

	function down(event: PointerEvent, ghost: Ghost) {
		if ((event.target as Element).closest('.wave')) return;
		(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
		drag = { key: ghost.key, dx: 0, dy: 0, moved: false, startX: event.clientX, startY: event.clientY };
	}
	function move(event: PointerEvent) {
		if (!drag) return;
		const dx = event.clientX - drag.startX, dy = event.clientY - drag.startY;
		drag = { ...drag, dx, dy, moved: drag.moved || Math.hypot(dx, dy) > 6 };
	}
	function up(event: PointerEvent, ghost: Ghost) {
		if (!drag || drag.key !== ghost.key) return;
		const place = slots[ghost.slot];
		const at = place ? { x: place.x + (drag.moved ? drag.dx : 0), y: place.y + (drag.moved ? drag.dy : 0) } : { x: event.clientX, y: event.clientY };
		drag = null;
		keep(ghost, at);
	}
	function keep(ghost: Ghost, at: { x: number; y: number }) {
		gone.add(ghost.key);
		ghosts = ghosts.filter((one) => one.key !== ghost.key);
		onkeep(ghost.block, at, size);
		setTimeout(() => { stamp++; fill(); }, 220);
	}
	function wave(ghost: Ghost) {
		gone.add(ghost.key);
		ghosts = ghosts.filter((one) => one.key !== ghost.key);
		setTimeout(fill, 160);
	}
	/** Deals a fresh ring from what is left. */
	function more() {
		for (const ghost of ghosts) gone.add(ghost.key);
		ghosts = [];
		if (!pool.some((block) => !gone.has(blockKey(block)) && !placed(block))) {
			// Round again from the top once everything has been seen.
			gone = new Set();
			asked = '';
			return check();
		}
		setTimeout(fill, 120);
	}
	function hush() {
		hushed = true;
		looking?.abort();
		ghosts = [];
		busy = false;
	}
	function wake() {
		hushed = false;
		asked = '';
		check();
	}
</script>

{#if box && selection}
	<div class="halo" class:small aria-label="Suggestions">
		{#if hushed}
			<button type="button" class="chip" style:left="{box.x + box.w + 10}px" style:top="{box.y - 34}px" onclick={wake}><Icon name="sparkle" size={13} />Suggest</button>
		{:else}
			{#if ghosts.length || busy}
				<div class="chips" style:left="{Math.max(8, Math.min(width - (sample ? 330 : 190), box.x + box.w + 10))}px" style:top="{Math.max(60, box.y - 34)}px">
					{#if ghosts.length}<button type="button" class="chip" onclick={more} title="Deal another ring"><Icon name="redo" size={13} />More{#if left}<span class="left">{left}</span>{/if}</button>{/if}
					<button type="button" class="chip chip--quiet" onclick={hush} title="Stop suggesting for this one" aria-label="Stop suggesting"><Icon name="close" size={11} /></button>
					{#if sample && ghosts.length}<span class="note">Samples: nothing of yours is indexed here</span>{/if}
				</div>
			{/if}
			{#if busy && !ghosts.length}
				{#each slots.slice(0, 3) as place, index (index)}
					<div class="ghost ghost--waiting" style:left="{place.x}px" style:top="{place.y}px" style:width="{size.w}px" style:height="{size.h}px" style:animation-delay="{index * 90}ms"></div>
				{/each}
			{/if}
			{#each ghosts as ghost (ghost.key)}
				{@const place = slots[ghost.slot]}
				{#if place}
					{@const held = drag?.key === ghost.key ? drag : null}
					<div
						class="ghost"
						class:held={held?.moved}
						role="button"
						tabindex="0"
						title="Tap to keep it here, or drag it where you want it"
						style:left="{place.x + (held?.dx ?? 0)}px"
						style:top="{place.y + (held?.dy ?? 0)}px"
						style:width="{size.w}px"
						style:height="{size.h}px"
						style:--tilt="{held?.moved ? 0 : ghost.tilt}deg"
						style:--from-x="{box.x + box.w / 2 - place.x - size.w / 2}px"
						style:--from-y="{box.y + box.h / 2 - place.y - size.h / 2}px"
						style:animation-delay="{ghost.slot * 45}ms"
						onpointerdown={(event) => down(event, ghost)}
						onpointermove={move}
						onpointerup={(event) => up(event, ghost)}
						onpointercancel={() => (drag = null)}
						onkeydown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); keep(ghost, place); } }}
					>
						<div class="card"><BlockCard block={ghost.block} layout="tile" details={false} /></div>
						<span class="plus" aria-hidden="true"><Icon name="plus" size={12} /></span>
						<button type="button" class="wave" aria-label="Not this one" title="Not this one" onclick={() => wave(ghost)}><Icon name="close" size={10} /></button>
					</div>
				{/if}
			{/each}
		{/if}
	</div>
{/if}

<style>
	.halo {
		position: fixed;
		inset: 0;
		z-index: var(--z-sticky);
		pointer-events: none;
	}
	.ghost {
		position: absolute;
		pointer-events: auto;
		cursor: grab;
		touch-action: none;
		user-select: none;
		border-radius: var(--radius-md);
		outline: 1.5px dashed rgb(255 255 255 / 0.75);
		outline-offset: 2px;
		opacity: 0.82;
		transform: rotate(var(--tilt, 0deg));
		transition: opacity var(--duration) var(--ease), transform 0.18s var(--ease-out), box-shadow var(--duration) var(--ease), outline-color var(--duration) var(--ease);
		animation: deal 0.34s var(--ease-out) backwards;
		box-shadow: 0 2px 10px rgb(0 0 0 / 0.18);
	}
	.ghost:hover,
	.ghost:focus-visible,
	.ghost.held {
		opacity: 1;
		outline-style: solid;
		outline-color: white;
		transform: rotate(0deg) scale(1.06);
		box-shadow: 0 10px 28px rgb(0 0 0 / 0.32);
		z-index: 2;
	}
	.ghost.held {
		cursor: grabbing;
		transition: none;
		transform: scale(1.1);
	}
	.card {
		width: 100%;
		height: 100%;
		overflow: hidden;
		border-radius: var(--radius-md);
		pointer-events: none;
		background: var(--bg-primary);
		font-size: 0.72em;
	}
	.small .card {
		font-size: 0.62em;
	}
	.plus {
		position: absolute;
		right: -7px;
		bottom: -7px;
		display: grid;
		place-items: center;
		width: 22px;
		height: 22px;
		border-radius: 50%;
		background: var(--accent);
		color: white;
		box-shadow: 0 1px 4px rgb(0 0 0 / 0.3);
		pointer-events: none;
	}
	.wave {
		position: absolute;
		left: -7px;
		top: -7px;
		display: grid;
		place-items: center;
		width: 20px;
		height: 20px;
		border: 0;
		border-radius: 50%;
		background: rgb(40 40 40 / 0.85);
		color: white;
		cursor: pointer;
		opacity: 0;
		transition: opacity var(--duration) var(--ease);
	}
	.ghost:hover .wave,
	.ghost:focus-within .wave {
		opacity: 1;
	}
	@media (pointer: coarse) {
		.wave {
			opacity: 0.9;
			width: 24px;
			height: 24px;
			left: -9px;
			top: -9px;
		}
	}
	.ghost--waiting {
		cursor: default;
		pointer-events: none;
		outline-color: rgb(255 255 255 / 0.4);
		background: rgb(255 255 255 / 0.07);
		box-shadow: none;
		animation: wait 1s ease-in-out infinite alternate;
	}
	.chips {
		position: absolute;
		display: flex;
		gap: 6px;
	}
	.chip {
		position: relative;
		pointer-events: auto;
		display: inline-flex;
		align-items: center;
		gap: 5px;
		height: 26px;
		padding: 0 10px;
		border: 1px solid var(--border);
		border-radius: var(--radius-full);
		background: rgb(110 110 110 / 0.92);
		color: var(--text-primary);
		font: inherit;
		font-size: var(--fs-xs);
		cursor: pointer;
		backdrop-filter: blur(6px);
	}
	.halo > .chip {
		position: absolute;
	}
	.chip:hover {
		background: rgb(135 135 135 / 0.95);
	}
	.chip--quiet {
		padding: 0;
		width: 26px;
		justify-content: center;
		color: var(--text-muted);
	}
	.left {
		color: var(--text-muted);
		font-variant-numeric: tabular-nums;
	}
	.note {
		align-self: center;
		white-space: nowrap;
		font-size: var(--fs-2xs);
		color: var(--text-muted);
		pointer-events: none;
	}
	@keyframes deal {
		from {
			opacity: 0;
			transform: translate(var(--from-x), var(--from-y)) scale(0.3) rotate(0deg);
		}
	}
	@keyframes wait {
		from { opacity: 0.25; }
		to { opacity: 0.7; }
	}
	@media (prefers-reduced-motion: reduce) {
		.ghost { animation: none; transition: none; }
	}
</style>
