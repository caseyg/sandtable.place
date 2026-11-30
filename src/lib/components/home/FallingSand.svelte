<script lang="ts">
	/**
	 * Sand that trickles down behind the homepage and piles up along the bottom of the window. Moving
	 * the pointer pours more from under it. The page's words, buttons and links are solid: sand
	 * settles on each line of text and slips through the gaps between them. One small canvas, drawn at a quarter of the window's
	 * resolution and scaled up, so it costs little. It sits still while the tab is hidden, and when
	 * someone prefers reduced motion it draws one settled dune and never animates.
	 */
	import { onMount } from 'svelte';

	/** CSS pixels per grain. */
	const GRAIN = 4;
	/** Warm sand tones that read on the gray ground. Index 0 is empty. */
	const TONES: [number, number, number][] = [
		[0, 0, 0],
		[221, 201, 160],
		[206, 183, 138],
		[230, 214, 179],
		[192, 168, 122]
	];
	/** The pile stops growing from the sky once it is this share of the window's height. */
	const MAX_PILE = 0.12;
	/** Most grains the pointer can pour in one frame. */
	const POUR = 14;
	/** A cell the page's content fills. Grains never enter it and it is never drawn. */
	const SOLID = 255;
	/** Boxes that are solid as a whole, beside the text, which is solid line by line. */
	const SOLID_BOXES = '.home .actions a, .site-nav a';

	let canvas: HTMLCanvasElement;

	onMount(() => {
		const ctx = canvas.getContext('2d', { alpha: true });
		if (!ctx) return;
		const still = matchMedia('(prefers-reduced-motion: reduce)');

		let cols = 0;
		let rows = 0;
		let cells = new Uint8Array(0);
		let image: ImageData;
		let frame = 0;
		let running = false;
		let pointer: { x: number; y: number; px: number; py: number } | null = null;
		let solidsStale = true;

		const tone = () => 1 + ((Math.random() * (TONES.length - 1)) | 0);

		const resize = () => {
			const nextCols = Math.max(1, Math.ceil(innerWidth / GRAIN));
			const nextRows = Math.max(1, Math.ceil(innerHeight / GRAIN));
			const next = new Uint8Array(nextCols * nextRows);
			// Keep the pile resting on the bottom edge when the window changes size.
			for (let y = 0; y < Math.min(rows, nextRows); y++) {
				const from = (rows - 1 - y) * cols;
				const to = (nextRows - 1 - y) * nextCols;
				for (let x = 0; x < Math.min(cols, nextCols); x++) next[to + x] = cells[from + x];
			}
			cols = nextCols;
			rows = nextRows;
			cells = next;
			canvas.width = cols;
			canvas.height = rows;
			image = ctx.createImageData(cols, rows);
		};

		/** A gentle dune along the bottom, for reduced motion and as the starting floor. */
		const dune = (height: number) => {
			const phase = Math.random() * Math.PI * 2;
			for (let x = 0; x < cols; x++) {
				const h = Math.round(height * (0.55 + 0.3 * Math.sin(x / 37 + phase) + 0.15 * Math.sin(x / 11 + phase * 2)));
				for (let y = Math.max(0, rows - h); y < rows; y++) if (cells[y * cols + x] !== SOLID) cells[y * cols + x] = tone();
			}
		};

		const drop = (x: number, y: number) => {
			if (x < 0 || x >= cols || y < 0 || y >= rows) return;
			const i = y * cols + x;
			if (!cells[i]) cells[i] = tone();
		};

		const pileHeight = () => {
			// Sample a few columns rather than scanning the whole grid.
			let tallest = 0;
			for (let x = 0; x < cols; x += 16) {
				let y = rows - 1;
				while (y >= 0 && cells[y * cols + x] && cells[y * cols + x] !== SOLID) y--;
				tallest = Math.max(tallest, rows - 1 - y);
			}
			return tallest / rows;
		};

		/** The page's content, in window pixels: each line of text, and the boxes in SOLID_BOXES. */
		const contentRects = () => {
			const rects: DOMRect[] = [];
			const root = document.querySelector('.home');
			if (root) {
				const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
				const range = document.createRange();
				for (let node = walk.nextNode(); node; node = walk.nextNode()) {
					if (!node.textContent?.trim()) continue;
					range.selectNodeContents(node);
					// A line's box runs from the font's ascent to its descent; trim it to the letters so
					// sand rests on the tops of capitals rather than floating above them.
					for (const r of range.getClientRects()) rects.push(new DOMRect(r.x, r.y + r.height * 0.18, r.width, r.height * 0.7));
				}
			}
			for (const el of document.querySelectorAll(SOLID_BOXES)) rects.push(el.getBoundingClientRect());
			return rects;
		};

		/**
		 * Mark the cells the content covers as solid. When content moves into sand (on scroll or
		 * resize) the grains there are lifted to the first open cell above, so they ride on top.
		 */
		const buildSolids = () => {
			solidsStale = false;
			for (let i = 0; i < cells.length; i++) if (cells[i] === SOLID) cells[i] = 0;
			const mask = new Uint8Array(cells.length);
			for (const r of contentRects()) {
				if (r.width === 0 || r.height === 0) continue;
				const x0 = Math.max(0, Math.round(r.left / GRAIN));
				const x1 = Math.min(cols, Math.round(r.right / GRAIN));
				const y0 = Math.max(0, Math.round(r.top / GRAIN));
				const y1 = Math.min(rows, Math.round(r.bottom / GRAIN));
				for (let y = y0; y < y1; y++) mask.fill(1, y * cols + x0, y * cols + x1);
			}
			for (let i = 0; i < cells.length; i++) {
				if (!mask[i]) continue;
				const c = cells[i];
				cells[i] = SOLID;
				if (!c) continue;
				for (let j = i - cols; j >= 0; j -= cols) {
					if (!mask[j] && !cells[j]) {
						cells[j] = c;
						break;
					}
				}
			}
		};

		const step = () => {
			// Bottom to top so each grain moves at most once a frame; alternate the sweep so piles slump evenly.
			const leftFirst = frame % 2 === 0;
			for (let y = rows - 2; y >= 0; y--) {
				const row = y * cols;
				const below = row + cols;
				for (let n = 0; n < cols; n++) {
					const x = leftFirst ? n : cols - 1 - n;
					const c = cells[row + x];
					if (!c || c === SOLID) continue;
					if (!cells[below + x]) {
						cells[below + x] = c;
						cells[row + x] = 0;
						continue;
					}
					const dir = Math.random() < 0.5 ? -1 : 1;
					const a = x + dir;
					const b = x - dir;
					if (a >= 0 && a < cols && !cells[below + a]) {
						cells[below + a] = c;
						cells[row + x] = 0;
					} else if (b >= 0 && b < cols && !cells[below + b]) {
						cells[below + b] = c;
						cells[row + x] = 0;
					}
				}
			}
		};

		const draw = () => {
			const data = image.data;
			for (let i = 0; i < cells.length; i++) {
				const c = cells[i];
				const o = i * 4;
				if (c && c !== SOLID) {
					const t = TONES[c];
					data[o] = t[0];
					data[o + 1] = t[1];
					data[o + 2] = t[2];
					data[o + 3] = 255;
				} else data[o + 3] = 0;
			}
			ctx.putImageData(image, 0, 0);
		};

		const tick = () => {
			if (!running) return;
			frame++;
			if (solidsStale) buildSolids();

			// A few thin streams from the top while the pile is low.
			if (pileHeight() < MAX_PILE) {
				const streams = Math.max(1, Math.round(cols / 90));
				for (let s = 0; s < streams; s++) {
					if (Math.random() < 0.6) {
						const centre = Math.round(((s + 0.5) / streams) * cols + Math.sin(frame / 400 + s * 2.1) * cols * 0.015);
						drop(centre + ((Math.random() * 3) | 0) - 1, 0);
					}
				}
			} else if (Math.random() < 0.5) {
				// Once it is full, let the floor drain a little so the pile keeps shifting.
				const i = (rows - 1) * cols + ((Math.random() * cols) | 0);
				if (cells[i] !== SOLID) cells[i] = 0;
			}

			// Pour from the pointer along the path it moved this frame.
			if (pointer) {
				const dx = pointer.x - pointer.px;
				const dy = pointer.y - pointer.py;
				const dist = Math.hypot(dx, dy);
				const count = Math.min(POUR, Math.ceil(dist / 2));
				for (let k = 0; k < count; k++) {
					const t = Math.random();
					drop(
						Math.round(pointer.px + dx * t + (Math.random() * 3 - 1.5)),
						Math.round(pointer.py + dy * t + (Math.random() * 3 - 1.5))
					);
				}
				pointer.px = pointer.x;
				pointer.py = pointer.y;
			}

			step();
			draw();
			requestAnimationFrame(tick);
		};

		const start = () => {
			if (running || still.matches || document.hidden) return;
			running = true;
			requestAnimationFrame(tick);
		};
		const stop = () => (running = false);

		const onMove = (e: PointerEvent) => {
			const x = e.clientX / GRAIN;
			const y = e.clientY / GRAIN;
			if (!pointer) pointer = { x, y, px: x, py: y };
			else {
				pointer.x = x;
				pointer.y = y;
			}
		};
		const onLeave = () => (pointer = null);
		const onContentMove = () => {
			solidsStale = true;
			if (!running) {
				buildSolids();
				draw();
			}
		};
		const onVisibility = () => (document.hidden ? stop() : start());
		const onResize = () => {
			resize();
			onContentMove();
		};
		const onMotionPref = () => {
			if (still.matches) {
				stop();
				cells.fill(0);
				buildSolids();
				dune(rows * 0.08);
				draw();
			} else start();
		};

		resize();
		buildSolids();
		dune(rows * (still.matches ? 0.08 : 0.04));
		draw();
		start();

		// Text reflows when the web font arrives, and moves when the page scrolls.
		const reflow = new ResizeObserver(onContentMove);
		const home = document.querySelector('.home');
		if (home) reflow.observe(home);
		document.fonts?.ready.then(onContentMove);
		addEventListener('scroll', onContentMove, { passive: true });

		addEventListener('pointermove', onMove, { passive: true });
		document.documentElement.addEventListener('pointerleave', onLeave);
		addEventListener('resize', onResize);
		document.addEventListener('visibilitychange', onVisibility);
		still.addEventListener('change', onMotionPref);

		return () => {
			stop();
			removeEventListener('pointermove', onMove);
			document.documentElement.removeEventListener('pointerleave', onLeave);
			removeEventListener('resize', onResize);
			removeEventListener('scroll', onContentMove);
			reflow.disconnect();
			document.removeEventListener('visibilitychange', onVisibility);
			still.removeEventListener('change', onMotionPref);
		};
	});
</script>

<canvas bind:this={canvas} class="sand" aria-hidden="true"></canvas>

<style>
	.sand {
		position: fixed;
		inset: 0;
		width: 100vw;
		height: 100vh;
		z-index: 0;
		pointer-events: none;
		image-rendering: pixelated;
	}
</style>
