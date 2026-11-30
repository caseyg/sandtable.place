<script lang="ts">
	import { untrack } from 'svelte';
	import { wordRange } from '$lib/table-clipping';

	interface Props {
		/** The paragraphs the words are chosen from, in the page's order. */
		paragraphs: string[];
		/** The words chosen to begin with. */
		selected: string;
		/** Told the words chosen, each time they change. */
		onchange?: (words: string) => void;
	}

	let { paragraphs, selected, onchange }: Props = $props();

	const split = (text: string) => text.split(/\s+/).filter(Boolean);
	/** Every word in order, and each paragraph as the places of its words in that order. */
	const words = $derived(paragraphs.flatMap(split));
	const lines = $derived.by(() => {
		let from = 0;
		return paragraphs.map((paragraph) => {
			const own = split(paragraph).map((text, index) => ({ text, at: from + index }));
			from += own.length;
			return own;
		});
	});

	let first = $state(0);
	let last = $state(0);
	/** The words chosen as text: what was chosen before more paragraphs arrived stays chosen among them. */
	let held = untrack(() => selected);
	$effect(() => {
		[first, last] = wordRange(words, untrack(() => held));
	});
	const chosen = $derived(words.slice(first, last + 1).join(' '));
	$effect(() => {
		if (chosen === untrack(() => held)) return;
		held = chosen;
		onchange?.(chosen);
	});

	let root: HTMLElement | undefined = $state();
	const spanAt = (at: number) => root?.querySelector<HTMLElement>(`[data-at="${at}"]`);
	/** Where each handle sits: the start of the first word chosen and the end of the last, within the text. */
	let ends = $state<{ start: { x: number; y: number; h: number }; end: { x: number; y: number; h: number } } | null>(null);
	$effect(() => { if (dragging) place(); });
	function place() {
		const a = spanAt(first), b = spanAt(last);
		if (!a || !b) return (ends = null);
		ends = { start: { x: a.offsetLeft, y: a.offsetTop, h: a.offsetHeight }, end: { x: b.offsetLeft + b.offsetWidth, y: b.offsetTop, h: b.offsetHeight } };
	}
	$effect(() => {
		void [first, last, words];
		place();
	});
	// The words chosen start out in view.
	let shown = false;
	$effect(() => {
		const scroller = root?.parentElement;
		if (shown || !ends || !scroller || words.length < 2) return;
		shown = true;
		scroller.scrollTop = Math.max(0, ends.start.y - scroller.clientHeight / 3);
	});

	/** The word under a point of the window, or the nearest on its line. */
	function wordAt(x: number, y: number): number | null {
		const found = root?.ownerDocument.elementFromPoint(x, y)?.closest<HTMLElement>('[data-at]');
		if (found && root?.contains(found)) return Number(found.dataset.at);
		let best: number | null = null, near = Infinity;
		for (const span of root?.querySelectorAll<HTMLElement>('[data-at]') ?? []) {
			const box = span.getBoundingClientRect();
			if (y < box.top - 4 || y > box.bottom + 4) continue;
			const away = x < box.left ? box.left - x : x > box.right ? x - box.right : 0;
			if (away < near) [best, near] = [Number(span.dataset.at), away];
		}
		return best;
	}

	/** Which end is being dragged; they change places when one is taken past the other. */
	let dragging = $state<'start' | 'end' | null>(null);
	/** The handle in hand, which stays the one it was: its grip is over its line (the first word's) or under it. */
	let grabbed: 'start' | 'end' = 'end';
	function move(end: 'start' | 'end', at: number) {
		if (end === 'start') {
			if (at > last) [first, last, dragging] = [last, at, dragging && 'end'];
			else first = at;
		} else if (at < first) [first, last, dragging] = [at, first, dragging && 'start'];
		else last = at;
	}
	function grab(event: PointerEvent, end: 'start' | 'end') {
		event.preventDefault();
		(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
		dragging = grabbed = end;
	}
	function drag(event: PointerEvent) {
		if (!dragging || !ends) return;
		// The grip is beyond its line, so the word meant is a line's height back from the finger.
		const at = wordAt(event.clientX, event.clientY + ends[dragging].h * (grabbed === 'start' ? 0.8 : -0.8));
		if (at !== null) move(dragging, at);
		// Near the top or bottom of the text, more of it is brought in.
		const scroller = root?.parentElement;
		const box = scroller?.getBoundingClientRect();
		if (scroller && box) scroller.scrollTop += event.clientY > box.bottom - 24 ? 12 : event.clientY < box.top + 24 ? -12 : 0;
	}
	/** A word pressed becomes the nearer end. */
	function press(at: number) {
		if (at < first) first = at;
		else if (at > last) last = at;
		else if (at - first < last - at) first = at;
		else last = at;
	}
	function key(event: KeyboardEvent, end: 'start' | 'end') {
		const step = event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : 0;
		if (!step) return;
		event.preventDefault();
		const at = (end === 'start' ? first : last) + step;
		if (at < 0 || at >= words.length || (end === 'start' ? at > last : at < first)) return;
		if (end === 'start') first = at;
		else last = at;
	}
</script>

<svelte:window onresize={place} />

<!--
	Words to choose a passage from: the ones chosen are marked, with a round handle at each end to
	drag (or move with the arrow keys), as Readwise Reader adjusts a highlight; a word pressed becomes
	the nearer end. The handles are the component's own, so it works the same under a finger as a mouse.
-->
<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="clip-words" class:dragging={!!dragging} bind:this={root} onclick={(event) => { const at = (event.target as HTMLElement).closest<HTMLElement>('[data-at]')?.dataset.at; if (at !== undefined) press(Number(at)); }}>
	{#each lines as line, index (index)}
		<p>{#each line as word (word.at)}{@const joined = word.at >= first && word.at < last}<span data-at={word.at} class:chosen={word.at >= first && word.at <= last}>{word.text}{#if joined}{' '}{/if}</span>{#if !joined}{' '}{/if}{/each}</p>
	{/each}
	{#if ends}
		{#each ['start', 'end'] as const as end (end)}
			<button
				type="button"
				class="handle handle--{end}"
				style:left="{ends[end].x}px"
				style:top="{ends[end].y}px"
				style:height="{ends[end].h}px"
				aria-label={end === 'start' ? 'First word' : 'Last word'}
				onpointerdown={(event) => grab(event, end)}
				onpointermove={drag}
				onpointerup={() => (dragging = null)}
				onpointercancel={() => (dragging = null)}
				onkeydown={(event) => key(event, end)}
				onclick={(event) => event.stopPropagation()}
			></button>
		{/each}
	{/if}
</div>

<style>
	.clip-words {
		position: relative;
		color: var(--text-primary);
		font-size: var(--fs-sm);
		line-height: 1.6;
		user-select: none;
		-webkit-user-select: none;
		-webkit-touch-callout: none;
		cursor: pointer;
	}

	p {
		margin: 0;
	}

	p + p {
		margin-top: var(--space-2);
	}

	span {
		padding-block: 2px;
		opacity: 0.6;
	}

	.chosen {
		background: color-mix(in srgb, var(--accent) 45%, transparent);
		opacity: 1;
	}

	/* A bar the height of its line with a round grip beyond it (over the first word, under the last), on a target wide enough for a finger. */
	.handle {
		position: absolute;
		width: 2.75rem;
		margin: 0 0 0 -1.375rem;
		padding: 0 0 1.75rem;
		box-sizing: content-box;
		border: 0;
		background: none;
		cursor: ew-resize;
		touch-action: none;
	}

	.handle::before {
		content: '';
		position: absolute;
		inset: 0 auto 1.75rem 50%;
		width: 2px;
		margin-left: -1px;
		background: var(--text-primary);
	}

	.handle::after {
		content: '';
		position: absolute;
		left: 50%;
		bottom: 0.875rem;
		width: 0.875rem;
		height: 0.875rem;
		margin-left: -0.4375rem;
		border-radius: 50%;
		background: var(--text-primary);
		box-shadow: 0 1px 3px rgb(0 0 0 / 0.4);
	}

	.handle--start {
		margin-top: -1.75rem;
		padding: 1.75rem 0 0;
	}

	.handle--start::before {
		inset: 1.75rem auto 0 50%;
	}

	.handle--start::after {
		top: 0.875rem;
		bottom: auto;
	}

	.handle:focus-visible::after {
		outline: 2px solid var(--accent);
		outline-offset: 2px;
	}

	.dragging {
		cursor: ew-resize;
	}
</style>
