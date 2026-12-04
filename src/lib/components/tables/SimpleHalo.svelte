<script lang="ts">
	/*
	 * PROTOTYPE (simple table UI). Suggestions as ghosts standing round what is selected: things
	 * like it, from the person's own saves, set out on a quiet grid beside it. Tap a ghost and it is
	 * kept, set down tidily beside what it is like; drag it and it stays where it is let go. Typing
	 * with something selected searches: the ring narrows at once to what matches, then fills with
	 * what a search finds. Clicking the selected thing again swaps some of the ring for others.
	 */
	import { onMount, untrack } from 'svelte';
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
		/** Searches the person's saves for words typed while something is selected. */
		search?: (query: string) => Promise<Block[] | null>;
		/** Whether a block is on the table already. */
		placed: (block: Block) => boolean;
		/**
		 * A ghost was kept. Tapped, it has no place of its own: the table sets it down beside what it
		 * is like. Dragged, `at` is where its top left corner was let go, in the window.
		 */
		onkeep: (block: Block, at?: { x: number; y: number }, size?: { w: number; h: number }) => void;
	}

	let { box, selection, things, similar, search, placed, onkeep }: Props = $props();

	interface Ghost { block: Block; key: string; cell: string }

	let width = $state(1200), height = $state(800);
	const small = $derived(width < 680);
	const size = $derived(small ? { w: 112, h: 88 } : { w: 150, h: 112 });
	const count = $derived(small ? 4 : 6);

	/** What is like the selection, best first; and what the words typed found. */
	let base = $state.raw<Block[]>([]);
	let results = $state.raw<Block[]>([]);
	let ghosts = $state<Ghost[]>([]);
	let busy = $state(false);
	let sample = $state(false);
	let query = $state('');
	let field = $state<HTMLInputElement>();
	/** Kept for this selection, and passed over for now: neither comes back when the ring refills. */
	let kept = new Set<string>();
	let passed = new Set<string>();
	let asked = '';
	let looking: AbortController | undefined;
	/** Bumped when the table changes under the ring (something kept), so the places are worked out again. */
	let stamp = $state(0);

	const wordsOf = (text: string) => text.toLowerCase().split(/\s+/).filter(Boolean);
	const matches = (block: Block, words: string[]) => {
		const text = `${block.title} ${block.excerpt ?? ''} ${block.meta ?? ''} ${block.quote ?? ''}`.toLowerCase();
		return words.every((word) => text.includes(word));
	};
	/** Everything the ring may show now: with words typed, what a search found and then what of the like matches them. */
	function source(): Block[] {
		const words = wordsOf(query);
		if (!words.length) return base;
		const seen = new Set<string>();
		return [...results, ...base.filter((block) => matches(block, words))].filter((block) => !seen.has(blockKey(block)) && !!seen.add(blockKey(block)));
	}
	const open = (block: Block) => !kept.has(blockKey(block)) && !passed.has(blockKey(block)) && !placed(block);

	/** Fills the empty places from what may be shown; ghosts that no longer belong (the words changed) leave first. */
	function deal() {
		const from = source();
		const allowed = new Set(from.map(blockKey));
		const next = ghosts.filter((ghost) => allowed.has(ghost.key));
		const showing = new Set(next.map((ghost) => ghost.key));
		const used = new Set(next.map((ghost) => ghost.cell));
		for (const block of from) {
			if (next.length >= count) break;
			const key = blockKey(block);
			if (showing.has(key) || !open(block)) continue;
			const cell = cells.find((one) => !used.has(one.key));
			if (!cell) break;
			used.add(cell.key);
			showing.add(key);
			next.push({ block, key, cell: cell.key });
		}
		ghosts = next;
	}

	async function look(now: LikeThing[]) {
		looking?.abort();
		const mine = (looking = new AbortController());
		busy = true;
		sample = false;
		const words = now.map((thing) => (thing.block ? `${thing.block.title} ${thing.block.excerpt ?? ''}` : thing.words ?? '')).join(' ');
		let found: Block[] = [];
		if (similar) found = await similar(now, (part) => { if (!mine.signal.aborted) { base = part; deal(); } }, mine.signal).catch(() => []);
		if (mine.signal.aborted) return;
		if (!found.length) {
			sample = true;
			found = sampleSuggestions(words);
		}
		base = found;
		busy = false;
		deal();
	}

	/** Looks again when what is selected, or what it says, has changed and come to rest. */
	function check() {
		if (!selection || !box) return;
		const now = things();
		const key = `${selection}\n${now.map(likeKey).join('\n')}`;
		if (key === asked) return;
		if (asked.split('\n')[0] !== selection) {
			kept = new Set();
			passed = new Set();
		}
		asked = key;
		ghosts = [];
		base = [];
		if (!now.length) return void (busy = false);
		void look(now);
	}

	$effect(() => {
		void selection;
		query = '';
		results = [];
		if (!selection) {
			looking?.abort();
			ghosts = [];
			base = [];
			asked = '';
			busy = false;
			return;
		}
		const soon = setTimeout(check, 280);
		const often = setInterval(check, 900);
		return () => { clearTimeout(soon); clearInterval(often); };
	});

	// Words typed narrow the ring in place at once; a moment after the typing rests, a search adds what it finds.
	$effect(() => {
		const words = query.trim();
		passed = new Set();
		if (!words) {
			untrack(() => { results = []; deal(); });
			return;
		}
		untrack(deal);
		let stale = false;
		const soon = setTimeout(async () => {
			const found = search ? await search(words).catch(() => null) : null;
			if (stale) return;
			results = found ?? [];
			deal();
		}, 260);
		return () => { stale = true; clearTimeout(soon); };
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
	const hits = (a: ScreenBox, b: ScreenBox, gap = 8) => a.x < b.x + b.w + gap && a.x + a.w + gap > b.x && a.y < b.y + b.h + gap && a.y + a.h + gap > b.y;

	/**
	 * Places for the ghosts: the cells of a grid set round the selection, in rows and columns that
	 * line up with it and with each other, nearest first, inside the window and clear of what is there.
	 */
	const cells = $derived.by(() => {
		void stamp;
		if (!box) return [];
		const there = occupied();
		const bounds = { top: 58, left: 8, right: width - 8, bottom: height - (small ? 96 : 104) };
		const middle = { x: box.x + box.w / 2, y: box.y + box.h / 2 };
		const gapX = 16, gapY = 14;
		// The first column and row hug the selection, whatever its size; the rest follow at the ghosts' own pitch.
		const firstX = box.w / 2 + size.w / 2 + 22, firstY = box.h / 2 + size.h / 2 + 18;
		const out: { key: string; x: number; y: number; far: number }[] = [];
		for (let i = -3; i <= 3; i++) {
			for (let j = -2; j <= 2; j++) {
				if (!i && !j) continue;
				const cx = middle.x + Math.sign(i) * (firstX + (Math.abs(i) - 1) * (size.w + gapX));
				// The row above leaves room for the search field over the selection.
				const cy = middle.y + Math.sign(j) * (firstY + (Math.abs(j) - 1) * (size.h + gapY)) - (j < 0 ? 34 : 0);
				// Cells straight above and below share the selection's left edge when it is wide, so the column reads as one.
				const x = i ? cx - size.w / 2 : Math.min(middle.x - size.w / 2, box.x), y = j ? cy - size.h / 2 : Math.min(middle.y - size.h / 2, box.y);
				if (x < bounds.left || y < bounds.top || x + size.w > bounds.right || y + size.h > bounds.bottom) continue;
				const place = { x, y, w: size.w, h: size.h };
				if (hits(place, box, 10) || there.some((one) => hits(place, one))) continue;
				// Nearest first; under the selection last, where what is kept is set down.
				out.push({ key: `${i},${j}`, x, y, far: Math.hypot(Math.abs(i) * 1.15, Math.abs(j)) + (i < 0 ? 0.3 : 0) + (j > 0 ? 1.2 : 0) });
			}
		}
		return out.sort((a, b) => a.far - b.far);
	});

	/** Where each ghost stands: its own cell while that is free, otherwise the nearest free one. */
	const places = $derived.by(() => {
		const free = new Map(cells.map((cell) => [cell.key, cell]));
		const out = new Map<string, { x: number; y: number }>();
		const moved: Ghost[] = [];
		for (const ghost of ghosts) {
			const cell = free.get(ghost.cell);
			if (!cell) { moved.push(ghost); continue; }
			out.set(ghost.key, cell);
			free.delete(ghost.cell);
		}
		const rest = [...free.values()];
		for (const ghost of moved) {
			const cell = rest.shift();
			if (cell) out.set(ghost.key, cell);
		}
		return out;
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
	function up(ghost: Ghost) {
		if (!drag || drag.key !== ghost.key) return;
		const place = places.get(ghost.key);
		const at = drag.moved && place ? { x: place.x + drag.dx, y: place.y + drag.dy } : undefined;
		drag = null;
		keep(ghost, at);
	}
	/**
	 * Where a tapped ghost is set down: the next free place in a row under the selection, starting
	 * at its left edge, a second row under the first. Each thing kept from one selection lands
	 * beside the last, the same size, so what is gathered reads as a tidy set.
	 */
	function tidy(): { x: number; y: number } | undefined {
		if (!box) return undefined;
		const there = occupied();
		const across = small ? 3 : 4;
		for (let row = 0; row < 4; row++) {
			for (let column = 0; column < across; column++) {
				const place = { x: box.x + column * (size.w + 14), y: box.y + box.h + 20 + row * (size.h + 14), w: size.w, h: size.h };
				// A place that would run off the window is passed over: the row carries on underneath.
				if (place.x + place.w > width - 8 || place.y + place.h > height - (small ? 96 : 104)) continue;
				if (!there.some((one) => hits(place, one, 2))) return place;
			}
		}
		return undefined;
	}
	function keep(ghost: Ghost, at?: { x: number; y: number }) {
		kept.add(ghost.key);
		ghosts = ghosts.filter((one) => one.key !== ghost.key);
		const where = at ?? tidy();
		onkeep(ghost.block, where, where ? size : undefined);
		setTimeout(() => { stamp++; deal(); }, 240);
	}
	function wave(ghost: Ghost) {
		passed.add(ghost.key);
		ghosts = ghosts.filter((one) => one.key !== ghost.key);
		setTimeout(deal, 200);
	}
	/** A slightly different ring: every other ghost gives its place to one not yet seen. */
	function swap() {
		if (!ghosts.length) return;
		const going = ghosts.length <= 2 ? ghosts : ghosts.filter((_, index) => index % 2 === 0);
		// Once everything has had its turn, those passed over come round again.
		if (!source().some((block) => open(block) && !ghosts.some((ghost) => ghost.key === blockKey(block)))) passed = new Set();
		for (const ghost of going) passed.add(ghost.key);
		ghosts = ghosts.filter((ghost) => !going.includes(ghost));
		setTimeout(deal, 180);
	}

	onMount(() => {
		const measure = () => { width = innerWidth; height = innerHeight; };
		measure();
		addEventListener('resize', measure);

		// Typing with something selected starts a search: the first letter opens the field, which takes the rest.
		const typed = (event: KeyboardEvent) => {
			if (!selection || !box || event.metaKey || event.ctrlKey || event.altKey || event.isComposing) return;
			const target = event.target as HTMLElement | null;
			if (target?.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]')) return;
			if (event.key.length !== 1 || event.key === ' ') return;
			event.preventDefault();
			event.stopImmediatePropagation();
			query += event.key;
			field?.focus();
		};
		addEventListener('keydown', typed, true);

		// A click on what is already selected asks for a slightly different ring.
		let pressed: { selection: string; x: number; y: number } | null = null;
		const inside = (x: number, y: number) => !!box && x >= box.x && x <= box.x + box.w && y >= box.y && y <= box.y + box.h;
		const press = (event: PointerEvent) => {
			pressed = null;
			if (!selection || (event.target as Element | null)?.closest('.halo, .simple-bar') || !(event.target as Element | null)?.closest('.table-canvas')) return;
			if (event.button === 0 && inside(event.clientX, event.clientY)) pressed = { selection, x: event.clientX, y: event.clientY };
		};
		const release = (event: PointerEvent) => {
			const was = pressed;
			pressed = null;
			if (!was || was.selection !== selection || Math.hypot(event.clientX - was.x, event.clientY - was.y) > 5) return;
			swap();
		};
		addEventListener('pointerdown', press, true);
		addEventListener('pointerup', release, true);

		return () => {
			removeEventListener('resize', measure);
			removeEventListener('keydown', typed, true);
			removeEventListener('pointerdown', press, true);
			removeEventListener('pointerup', release, true);
			looking?.abort();
		};
	});

	function fieldKey(event: KeyboardEvent) {
		event.stopPropagation();
		if (event.key === 'Escape') {
			query = '';
			field?.blur();
		} else if (event.key === 'Enter') {
			event.preventDefault();
			const first = ghosts.find((ghost) => places.has(ghost.key));
			if (first) keep(first);
		}
	}
</script>

{#if box && selection}
	<div class="halo" class:small aria-label="Suggestions">
		<div class="chips" style:left="{Math.max(8, Math.min(width - 250, box.x))}px" style:top="{Math.max(60, box.y - 36)}px">
			<label class="find" class:typing={!!query} class:idle={!query}>
				<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
				<input bind:this={field} bind:value={query} type="text" placeholder="Type to search" aria-label="Search your saves" autocomplete="off" autocapitalize="off" spellcheck="false" onkeydown={fieldKey} style:width="{Math.max(12, Math.min(22, query.length + 2))}ch" />
				{#if query}<button type="button" class="clear" aria-label="Clear the search" onclick={() => { query = ''; field?.blur(); }}><Icon name="close" size={10} /></button>{/if}
			</label>
			{#if query && !ghosts.length && !busy}<span class="note note--solid">Nothing matches</span>{/if}
		</div>
		{#if sample && ghosts.length}<p class="note note--foot">Sample suggestions: nothing of yours is indexed here</p>{/if}
		{#if busy && !ghosts.length}
			{#each cells.slice(0, 3) as place (place.key)}
				<div class="ghost ghost--waiting" style:left="{place.x}px" style:top="{place.y}px" style:width="{size.w}px" style:height="{size.h}px"></div>
			{/each}
		{/if}
		{#each ghosts as ghost, index (ghost.key)}
			{@const place = places.get(ghost.key)}
			{#if place}
				{@const held = drag?.key === ghost.key ? drag : null}
				<div
					class="ghost"
					class:held={held?.moved}
					role="button"
					tabindex="0"
					title="Tap to keep it, or drag it where you want it"
					style:left="{place.x + (held?.dx ?? 0)}px"
					style:top="{place.y + (held?.dy ?? 0)}px"
					style:width="{size.w}px"
					style:height="{size.h}px"
					style:animation-delay="{index * 28}ms"
					onpointerdown={(event) => down(event, ghost)}
					onpointermove={move}
					onpointerup={() => up(ghost)}
					onpointercancel={() => (drag = null)}
					onkeydown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); keep(ghost); } }}
				>
					<div class="card"><BlockCard block={ghost.block} layout="tile" details={false} /></div>
					<button type="button" class="wave" aria-label="Not this one" title="Not this one" onclick={() => wave(ghost)}><Icon name="close" size={10} /></button>
				</div>
			{/if}
		{/each}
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
		cursor: pointer;
		touch-action: none;
		user-select: none;
		border-radius: var(--radius-md);
		outline: 1px dashed rgb(255 255 255 / 0.6);
		outline-offset: 2px;
		opacity: 0.78;
		transition: opacity 0.2s ease, box-shadow 0.2s ease, outline-color 0.2s ease, left 0.28s var(--ease-out), top 0.28s var(--ease-out);
		animation: arrive 0.32s ease-out backwards;
	}
	.ghost:hover,
	.ghost:focus-visible,
	.ghost.held {
		opacity: 1;
		outline-style: solid;
		outline-color: white;
		box-shadow: 0 4px 14px rgb(0 0 0 / 0.22);
		z-index: 2;
	}
	.ghost.held {
		cursor: grabbing;
		transition: opacity 0.2s ease, box-shadow 0.2s ease;
		box-shadow: 0 8px 22px rgb(0 0 0 / 0.3);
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
	.wave {
		position: absolute;
		right: -7px;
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
		transition: opacity 0.2s ease;
	}
	.ghost:hover .wave,
	.ghost:focus-within .wave {
		opacity: 1;
	}
	@media (pointer: coarse) {
		.wave {
			opacity: 0.85;
			width: 24px;
			height: 24px;
			right: -9px;
			top: -9px;
		}
	}
	.ghost--waiting {
		cursor: default;
		pointer-events: none;
		outline-color: rgb(255 255 255 / 0.35);
		background: rgb(255 255 255 / 0.06);
		animation: wait 1.2s ease-in-out infinite alternate;
	}
	.chips {
		position: absolute;
		display: flex;
		align-items: center;
		gap: 6px;
	}
	.find {
		pointer-events: auto;
		display: inline-flex;
		align-items: center;
		gap: 5px;
		height: 26px;
		padding: 0 9px;
		border: 1px solid var(--border);
		border-radius: var(--radius-full);
		background: rgb(96 96 96 / 0.97);
		color: var(--text-secondary);
		font: inherit;
		font-size: var(--fs-xs);
		backdrop-filter: blur(6px);
	}
	.find {
		cursor: text;
		opacity: 0.8;
		transition: opacity 0.2s ease, border-color 0.2s ease;
	}
	/* Until something is typed the field stays out of the way: unseen with a keyboard, a small magnifier to tap without one. */
	.find.idle:not(:focus-within) {
		opacity: 0;
		width: 26px;
		padding: 0;
		justify-content: center;
		overflow: hidden;
	}
	.find.idle:not(:focus-within) input {
		position: absolute;
		opacity: 0;
		width: 1px !important;
	}
	@media (pointer: coarse) {
		.find.idle:not(:focus-within) {
			opacity: 0.85;
		}
	}
	.find:focus-within,
	.find.typing {
		opacity: 1;
		border-color: white;
		color: var(--text-primary);
	}
	.find input {
		min-width: 0;
		border: 0;
		outline: 0;
		background: none;
		color: inherit;
		font: inherit;
		padding: 0;
	}
	.find input::placeholder {
		color: var(--text-muted);
	}
	.clear {
		display: grid;
		place-items: center;
		width: 16px;
		height: 16px;
		border: 0;
		border-radius: 50%;
		background: var(--surface-3);
		color: inherit;
		cursor: pointer;
		padding: 0;
	}
	.note {
		white-space: nowrap;
		font-size: var(--fs-2xs);
		color: var(--text-muted);
		pointer-events: none;
	}
	.note--solid {
		padding: 4px 9px;
		border-radius: var(--radius-full);
		background: rgb(110 110 110 / 0.92);
	}
	.note--foot {
		position: absolute;
		left: 0;
		right: 0;
		bottom: 84px;
		margin: 0;
		text-align: center;
	}
	@keyframes arrive {
		from {
			opacity: 0;
			transform: translateY(5px);
		}
	}
	@keyframes wait {
		from { opacity: 0.2; }
		to { opacity: 0.55; }
	}
	@media (prefers-reduced-motion: reduce) {
		.ghost { animation: none; transition: none; }
	}
</style>
