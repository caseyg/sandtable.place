<script lang="ts" module>
	/** One source's grains: how many saves there are to process, and how many are done. */
	export interface PileSource { id: string; name: string; total: number; processed: number }

	/** A colour for each kind of source, the same everywhere Sandpile shows them. */
	export const GRAIN_COLORS: Record<string, string> = {
		bluesky: '#3d95ff', mastodon: '#9a7cff', arena: '#f0f0f0', raindrop: '#2cc9d8', readwise: '#f5c542',
		websites: '#ff8a5c', bookmarks: '#86df5e', uploads: '#ff6fae', link: '#d9d9d9'
	};
</script>

<script lang="ts">
	/**
	 * Sandpile as an hourglass: a grain of sand for each save there is to process, coloured by the
	 * source it comes from. Linking another account pours more grains into the top; as saves are
	 * processed, grains fall through the neck to the bottom. A small falling-sand simulation on a
	 * grid, drawn to a canvas; with reduced motion it shows the settled state at once.
	 */
	import { onMount } from 'svelte';

	let { sources, label = 'Your pile' }: { sources: PileSource[]; label?: string } = $props();

	// The grid: an hourglass shape, the neck in the middle row.
	const W = 64;
	const H = 112;
	const NECK = Math.floor(H / 2);
	const NECK_HALF = 1.7;
	const BULB_HALF = W / 2 - 3;
	const FRAME = 4;

	/** How wide the glass is, either side of the middle, on row `y`. */
	function halfWidth(y: number): number {
		const t = Math.abs(y + 0.5 - NECK) / (NECK - FRAME);
		if (t > 1) return 0;
		const eased = Math.sin(Math.min(1, t * 1.25) * Math.PI / 2) ** 0.9;
		return NECK_HALF + (BULB_HALF - NECK_HALF) * eased;
	}
	const inside = new Uint8Array(W * H);
	for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) inside[y * W + x] = Math.abs(x + 0.5 - W / 2) <= halfWidth(y) ? 1 : 0;
	/** How many grains the top bulb holds. */
	const TOP_CELLS = inside.slice(0, NECK * W).reduce((sum, one) => sum + one, 0);
	const FILL = 0.78;

	// Each cell: 0 empty, else 1 + colour index * 4 + shade.
	let grid = new Uint16Array(W * H);
	let palette: string[] = [];
	let order: string[] = [];
	/** Saves per grain, so any number fits. */
	let per = $state(1);
	/** Grains poured in so far, by source, and how many have been let through the neck. */
	let poured: Record<string, number> = {};
	let pending: number[] = [];
	let released = 0;
	let quota = 0;

	let canvas: HTMLCanvasElement | undefined = $state();
	let reduced = false;

	const total = $derived(sources.reduce((sum, one) => sum + Math.max(0, one.total), 0));
	const done = $derived(sources.reduce((sum, one) => sum + Math.min(Math.max(0, one.processed), Math.max(0, one.total)), 0));

	function shadeOf(hex: string, amount: number): string {
		const n = parseInt(hex.slice(1), 16);
		const mix = (c: number) => Math.max(0, Math.min(255, Math.round(c * (1 + amount))));
		return `rgb(${mix(n >> 16)}, ${mix((n >> 8) & 255)}, ${mix(n & 255)})`;
	}
	function colourIndex(id: string): number {
		let at = order.indexOf(id);
		if (at < 0) {
			at = order.push(id) - 1;
			const base = GRAIN_COLORS[id] ?? '#cccccc';
			palette.push(...[-0.12, -0.04, 0.04, 0.1].map((amount) => shadeOf(base, amount)));
		}
		return at;
	}

	/** Brings the grains in line with the numbers: pours new ones in, and opens the neck for processed ones. */
	function sync() {
		const nextPer = Math.max(1, Math.ceil(total / (TOP_CELLS * FILL)));
		if (nextPer !== per) {
			// The scale changed: start over at the new scale, already settled.
			per = nextPer;
			grid = new Uint16Array(W * H);
			poured = {};
			pending = [];
			released = 0;
			quota = 0;
			queue();
			settle(true);
			return;
		}
		queue();
	}
	function queue() {
		for (const one of sources) {
			const want = Math.round(Math.max(0, one.total) / per);
			const have = poured[one.id] ?? 0;
			const index = colourIndex(one.id);
			for (let n = have; n < want; n++) pending.push(index);
			if (want > have) poured[one.id] = want;
		}
		// Shuffle what pours in at once a little, so sources mingle like sand.
		for (let i = pending.length - 1; i > 0; i--) { const j = (Math.random() * (i + 1)) | 0; [pending[i], pending[j]] = [pending[j], pending[i]]; }
		const target = Math.round(done / per);
		if (target > released + quota) quota = target - released;
	}

	/** Puts up to `count` waiting grains into the top row. */
	function pour(count: number) {
		for (let n = 0; n < count && pending.length; n++) {
			const y = FRAME + 1;
			const half = Math.floor(halfWidth(y)) - 1;
			const x = Math.floor(W / 2 - half + Math.random() * half * 2);
			const at = y * W + x;
			if (!inside[at] || grid[at]) continue;
			grid[at] = 1 + pending.pop()! * 4 + ((Math.random() * 4) | 0);
		}
	}

	/** One step of falling sand. Answers whether anything moved. */
	function step(): boolean {
		let moved = false;
		for (let y = H - 2; y >= 0; y--) {
			const leftFirst = Math.random() < 0.5;
			for (let i = 0; i < W; i++) {
				const x = leftFirst ? i : W - 1 - i;
				const at = y * W + x;
				const grain = grid[at];
				if (!grain) continue;
				// The neck lets a grain through only for a save that has been processed.
				if (y === NECK - 1) {
					if (quota <= 0) continue;
				}
				const below = at + W;
				let to = -1;
				if (inside[below] && !grid[below]) to = below;
				else {
					const a = leftFirst ? -1 : 1;
					for (const dx of [a, -a]) {
						const nx = x + dx;
						if (nx < 0 || nx >= W) continue;
						const side = below + dx;
						if (inside[side] && !grid[side] && inside[at + dx]) { to = side; break; }
					}
				}
				if (to < 0) continue;
				grid[to] = grain;
				grid[at] = 0;
				moved = true;
				if (y === NECK - 1) { quota--; released++; }
			}
		}
		return moved;
	}

	function settle(all = false) {
		for (let n = 0; n < 4000; n++) {
			pour(all ? 400 : 0);
			if (!step() && !pending.length) break;
		}
	}

	function draw() {
		if (!canvas) return;
		const context = canvas.getContext('2d');
		if (!context) return;
		const box = canvas.getBoundingClientRect();
		const ratio = window.devicePixelRatio || 1;
		if (canvas.width !== Math.round(box.width * ratio)) { canvas.width = Math.round(box.width * ratio); canvas.height = Math.round(box.height * ratio); }
		const cell = canvas.width / W;
		context.clearRect(0, 0, canvas.width, canvas.height);
		// The glass.
		context.fillStyle = 'rgba(255,255,255,0.07)';
		context.strokeStyle = 'rgba(255,255,255,0.45)';
		context.lineWidth = Math.max(1, cell * 0.35);
		context.beginPath();
		for (let y = FRAME; y <= H - FRAME; y++) context.lineTo((W / 2 - halfWidth(Math.min(H - 1 - FRAME, y)) - 0.4) * cell, y * cell);
		for (let y = H - FRAME; y >= FRAME; y--) context.lineTo((W / 2 + halfWidth(Math.min(H - 1 - FRAME, y)) + 0.4) * cell, y * cell);
		context.closePath();
		context.fill();
		context.stroke();
		// The frame, top and bottom.
		context.fillStyle = 'rgba(255,255,255,0.55)';
		for (const y of [FRAME - 2, H - FRAME]) context.fillRect(cell * 1, y * cell, (W - 2) * cell, cell * 2);
		// The sand.
		for (let at = 0; at < grid.length; at++) {
			const grain = grid[at];
			if (!grain) continue;
			context.fillStyle = palette[grain - 1];
			context.fillRect((at % W) * cell, Math.floor(at / W) * cell, cell + 0.5, cell + 0.5);
		}
	}

	onMount(() => {
		reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
		let frame = 0;
		const tick = () => {
			pour(Math.max(6, Math.ceil(pending.length / 40)));
			step();
			step();
			step();
			draw();
			frame = requestAnimationFrame(tick);
		};
		if (reduced) { settle(true); draw(); } else frame = requestAnimationFrame(tick);
		const resize = new ResizeObserver(() => draw());
		if (canvas) resize.observe(canvas);
		return () => { cancelAnimationFrame(frame); resize.disconnect(); };
	});

	$effect(() => {
		// Whenever the numbers change.
		void total;
		void done;
		void sources.map((one) => `${one.id}:${one.total}:${one.processed}`).join();
		sync();
		if (reduced) { settle(true); draw(); }
	});

	const plural = (n: number, one: string) => `${n.toLocaleString('en-US')} ${one}${n === 1 ? '' : 's'}`;
</script>

<figure class="hourglass" aria-label="{label}: {plural(total, 'save')} to process, {done.toLocaleString('en-US')} done">
	<canvas bind:this={canvas} aria-hidden="true"></canvas>
	<figcaption>
		<p class="sum"><strong>{done.toLocaleString('en-US')}</strong> of {plural(total, 'save')} processed</p>
		<ul>
			{#each sources.filter((one) => one.total > 0) as one (one.id)}
				<li><span class="dot" style:background={GRAIN_COLORS[one.id] ?? '#ccc'}></span>{one.name} <span class="muted">{one.processed.toLocaleString('en-US')} / {one.total.toLocaleString('en-US')}</span></li>
			{/each}
		</ul>
		{#if per > 1}<p class="muted small">One grain is {per} saves.</p>{/if}
	</figcaption>
</figure>

<style>
	.hourglass { margin: 0; display: grid; grid-template-columns: minmax(7rem, 11rem) minmax(0, 1fr); gap: var(--space-4); align-items: center; }
	canvas { width: 100%; aspect-ratio: 64 / 112; display: block; image-rendering: pixelated; }
	figcaption { display: grid; gap: var(--space-2); font-size: var(--fs-sm); }
	.sum { margin: 0; font-size: var(--fs-md); }
	ul { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--space-1); }
	li { display: flex; align-items: center; gap: var(--space-2); }
	.dot { width: 0.7rem; height: 0.7rem; border-radius: 3px; flex: none; }
	.muted { color: var(--text-muted); }
	.small { font-size: var(--fs-xs); margin: 0; }
</style>
