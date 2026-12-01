<script lang="ts">
	import { onMount, type ComponentProps, type Snippet } from 'svelte';
	import type { AnchorBounds, ScreenBox } from '$lib/anchor-place';
	import Anchored from '../ui/Anchored.svelte';
	import FloatingButton from '../ui/FloatingButton.svelte';
	import { keepBars, keptBars, nextBars, type TableBars } from '$lib/table-bars';
	import { keepCamera, keptCamera, type TableCamera } from '$lib/table-camera';
	import type { LineChange, LineStyle, SelectionAction, SelectionArrange, TableMenuItem } from '$lib/table-menus';
	import ClipChooser from './ClipChooser.svelte';
	import ClipOffer from './ClipOffer.svelte';
	import type { PdfPages } from '$lib/table-render';
	import type { AreaLayout } from '$lib/table-stack';
	import TableProgress from './TableProgress.svelte';
	import TableSelectionBar from './TableSelectionBar.svelte';
	import TableToolbar from './TableToolbar.svelte';
	import TableViewBar from './TableViewBar.svelte';

	type Tools = Omit<ComponentProps<typeof TableToolbar>, 'compact' | 'fill'>;

	interface Props extends Tools {
		/** Whether the block picker is open. With `onadd`, the owner gets Add: a round button in the right corner. */
		adding?: boolean;
		onadd?: () => void;
		/** The owner gets the tools; visitors only fit the view. */
		editable?: boolean;
		canUndo?: boolean;
		canRedo?: boolean;
		onundo?: () => void;
		onredo?: () => void;
		onfit?: () => void;
		/** Whether the selected blocks show their details; with `ondetails`, a Details switch shows while blocks are selected. */
		details?: 'shown' | 'hidden' | 'mixed';
		ondetails?: (shown: boolean) => void;
		/** Whether the selected quotes are drawn as clippings; with `onclipping`, a Clipping switch shows while quotes are selected. */
		clipping?: 'on' | 'off' | 'mixed';
		onclipping?: (on: boolean) => void;
		/**
		 * Words ready to clip and where their block is in the window; with `onclip`, Clip is offered under it.
		 * With `words` (a quote or clipping opened for choosing) the chooser is laid over the block instead,
		 * and `onclipwords` is told the words as its handles move.
		 */
		clip?: { x: number; y: number; top?: number; left?: number; words?: { paragraphs: string[]; selected: string } };
		onclip?: () => void;
		onclipwords?: (words: string) => void;
		/** Whether the one picture selected is being cropped; with `oncrop`, Crop shows while a picture is selected. */
		crop?: 'off' | 'on';
		oncrop?: (on: boolean) => void;
		/** How the selected areas set out what they hold; with `onarea`, the three layouts show while an area (or something in one) is selected. */
		area?: AreaLayout | 'mixed';
		onarea?: (layout: AreaLayout) => void;
		/** How the selected lines are drawn; with `online`, their arrowheads and stroke show while only lines are selected. */
		line?: LineStyle;
		online?: (change: LineChange) => void;
		/** Stands where the selection's bar does, in its place: something opened from it for the selection, such as its tags. */
		panel?: Snippet;
		/** With it, Screenshot shows while a block with a page is selected. */
		onscreenshot?: (pages?: PdfPages) => void;
		/** The selected block is a PDF: its pages are offered in place of a screenshot. */
		pdf?: boolean;
		shooting?: boolean;
		/** Pages being drawn onto the table: how many are there of how many. With it, a bar above the tools shows how far along they are; `onstop` gives it a way to stop. */
		progress?: { done: number; of?: number };
		onstop?: () => void;
		/** With it, Duplicate, Delete and a ⋯ menu show while anything is selected; `arrange` says which grouping applies. */
		onselection?: (action: SelectionAction) => void;
		/** Link for what is selected (`TableSelectionBar`): arrows to the pages it links with, previewed while hovered. */
		onlinks?: () => void;
		onlinkspreview?: (on: boolean) => void;
		links?: { count?: number; busy?: boolean };
		/** The Send to menu for what is selected (`TableSelectionBar`), and whether something is being sent. */
		send?: TableMenuItem[];
		onsend?: (value: string) => void;
		onsendopen?: () => void;
		sending?: boolean;
		/** The switch that marks what isn't in the viewer's places (`TableViewBar`). */
		unplaced?: { on: boolean; count?: number; busy?: boolean };
		onunplaced?: (on: boolean) => void;
		arrange?: SelectionArrange;
		/**
		 * Where the selection is in the window (`TableApi.subscribeSelectionBox`). With it, the
		 * selection's bar floats just above what is selected, clear of the navigation and of the bars
		 * along the bottom; null (the selection is being moved) puts it away. Left out, the bar sits
		 * above the tools.
		 */
		selectionBox?: ScreenBox | null;
		/**
		 * Which bars show: all of them, the tools alone, or none (zen). The button leading the corner
		 * bar goes round them, as does ⌘. (Ctrl+.), and the choice is kept on the device. Left out,
		 * the bars start as they were last left.
		 */
		bars?: TableBars;
		/**
		 * What the view does while the chat or a voice note works on the table: fits it all, follows
		 * what is changed, or stays put. The owner picks it beside Fit to screen, and the choice is
		 * kept on the device. Left out, it starts as it was last left.
		 */
		camera?: TableCamera;
		/** Draws the narrow arrangement whatever the width, for a story. */
		compact?: boolean;
	}

	let { editable = false, canUndo, canRedo, onundo, onredo, onfit, details, ondetails, clipping, onclipping, clip, onclip, onclipwords, crop, oncrop, area, onarea, line, online, panel, onscreenshot, pdf, shooting, progress, onstop, onselection, arrange, send, onsend, onsendopen, sending, onlinks, onlinkspreview, links, unplaced, onunplaced, selectionBox, bars = $bindable(), camera = $bindable(), compact: forced, selection = [], adding = false, onadd, ...tools }: Props = $props();

	let width = $state(0);
	/** Below this the tools take the whole row, so history and view move up above them. */
	const stacked = $derived(forced || (width > 0 && width < 860));
	/** Below this the bar keeps fewer tools as buttons, and the bars run from edge to edge. */
	const compact = $derived(forced || (width > 0 && width < 680));

	let root = $state<HTMLDivElement>();
	let lane = $state(0);
	let bounds = $state<AnchorBounds>();
	/** Clear of the bars: a little more above a selection on a touch screen, where tldraw's turning handle stands. */
	let gap = $state(12);

	/** The space the floating bar may use: the table, under the navigation and above the bars along the bottom. */
	function measure() {
		const stage = root?.offsetParent?.getBoundingClientRect();
		const bars = root?.getBoundingClientRect();
		if (!stage || !bars) return;
		const pad = compact ? 5 : 16;
		bounds = { top: stage.top + lane + 8, right: stage.right - pad, bottom: (showing === 'none' ? stage.bottom : bars.top) - 8, left: stage.left + pad };
	}

	onMount(() => {
		bars ??= keptBars();
		camera ??= keptCamera();
		gap = matchMedia('(pointer: coarse)').matches ? 40 : 12;
		const watch = new ResizeObserver(measure);
		if (root) watch.observe(root);
		if (root?.offsetParent) watch.observe(root.offsetParent);
		return () => watch.disconnect();
	});
	$effect(() => {
		// Again whenever the bars along the bottom change: the selection's own bar leaving them, zen, the width.
		void [lane, compact, stacked, showing, selection.length, selectionBox === undefined, !!progress, lifted];
		measure();
	});
	const floating = $derived(selectionBox !== undefined);
	/** Add is a round button of its own in the right corner, at every width. */
	const lifted = $derived(editable && !!onadd);
	/** A visitor has no tools to be left with. */
	const showing = $derived<TableBars>(!bars || (bars === 'tools' && !editable) ? 'all' : bars);

	function turn() {
		bars = nextBars(showing, editable);
		keepBars(bars);
	}

	function point(next: TableCamera) {
		camera = next;
		keepCamera(next);
	}

	function onkeydown(event: KeyboardEvent) {
		if (event.key !== '.' || !(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey || event.isComposing) return;
		event.preventDefault();
		turn();
	}
</script>

<svelte:window {onkeydown} />

<!--
	Everything that floats along the bottom of a table: the tools in the middle, history and view
	in the left corner, and, while something is selected, what can be done to it just above the
	tools. On a narrow table the corner bar moves up above the tools, and the three share the tools'
	edges: the corner bar starts where the tools start, the selection's bar ends where they end.
	Add is a round button of its own in the right corner: beside the tools on a wide table, at the
	right end of the upper row on a narrow one, under the thumb.

	The corner bar leads with the switch for zen: all the bars, the tools alone, or none. Whatever
	is put away, that button stays where it was.
-->
{#snippet selectionBar()}
	{#if panel}{@render panel()}{:else}<TableSelectionBar onadd={editable ? onadd : undefined} {adding} {details} {ondetails} {clipping} {onclipping} {crop} {oncrop} {area} {onarea} {line} {online} {onscreenshot} {pdf} {shooting} onaction={onselection} {arrange} {send} {onsend} {onsendopen} {sending} {onlinks} {onlinkspreview} {links} {compact} />{/if}
{/snippet}

{#if editable && clip?.words && onclip}
	{#key clip.words.selected}<ClipChooser left={clip.left ?? clip.x} top={clip.top ?? clip.y} paragraphs={clip.words.paragraphs} selected={clip.words.selected} onchange={onclipwords} {onclip} />{/key}
{:else if editable && clip && onclip}
	<ClipOffer x={clip.x} y={clip.y} top={clip.top} {onclip} />
{/if}
{#if editable && showing === 'all' && selection.length && selectionBox && bounds}
	<Anchored box={selectionBox} {bounds} {gap}>{@render selectionBar()}</Anchored>
{/if}
<span class="lane" aria-hidden="true" bind:offsetHeight={lane} bind:offsetWidth={width}></span>
<div class="table-controls" class:stacked class:compact class:zen={showing === 'none'} bind:this={root}>
	<div class="view"><TableViewBar {canUndo} {canRedo} onundo={editable ? onundo : undefined} onredo={editable ? onredo : undefined} {onfit} {camera} oncamera={editable ? point : undefined} bars={showing} onbars={turn} {unplaced} {onunplaced} /></div>
	{#if editable && showing !== 'none'}
		{#if progress}
			<div class="progress"><TableProgress label="Drawing pages" done={progress.done} of={progress.of} {onstop} /></div>
		{/if}
		{#if selection.length && showing === 'all' && !floating}
			<div class="selection">{@render selectionBar()}</div>
		{/if}
		{#if lifted}
			<div class="add"><FloatingButton round icon="plus" label="Add" pressed={adding} aria-expanded={adding} onclick={onadd} /></div>
		{/if}
		<div class="tools"><TableToolbar {...tools} {selection} {compact} fill={stacked} /></div>
	{/if}
</div>

<style>
	/*
	 * As tall as the navigation's lane and as wide as the table, to be measured: the floating bar
	 * stays under the lane, and the bars are arranged by the table's width, not their own (stacked,
	 * they are only as wide as the tools).
	 */
	.lane {
		position: absolute;
		visibility: hidden;
		pointer-events: none;
		left: 0;
		right: 0;
		height: var(--table-controls-clear, var(--nav-lane));
	}

	.table-controls {
		position: absolute;
		z-index: var(--z-sticky);
		left: 0;
		right: 0;
		bottom: var(--space-4);
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
		grid-template-areas:
			'. progress .'
			'. selection .'
			'view tools add';
		align-items: end;
		gap: var(--space-2);
		padding: 0 var(--space-4);
		/* Only the bars take the pointer: the table between them stays the table. */
		pointer-events: none;
	}

	.table-controls > * {
		min-width: 0;
		pointer-events: auto;
	}

	.view {
		grid-area: view;
		justify-self: start;
	}

	.selection {
		grid-area: selection;
		justify-self: center;
	}

	.progress {
		grid-area: progress;
		justify-self: center;
	}

	/*
	 * In the corner of a wide table tldraw's watermark lies along the bottom (about 100px by 32px,
	 * 6px in), and the licence needs it to stay visible: Add stands just above it.
	 */
	.add {
		grid-area: add;
		justify-self: end;
		display: flex;
		margin-bottom: calc(var(--space-6) + var(--space-1));
	}

	.add {
		align-self: end;
	}

	/* On a phone it ends the upper row, above the tools. */
	.compact .add {
		margin-bottom: 0;
	}

	.tools {
		grid-area: tools;
		justify-self: center;
		max-width: 100%;
	}

	/* Stacked, the bars are one block as wide as the tools, in the middle, and Add keeps the corner. */
	.table-controls.stacked {
		grid-template-columns: minmax(0, 1fr) auto auto minmax(0, 1fr);
		grid-template-areas:
			'. progress progress .'
			'. view selection add'
			'. tools tools add';
	}

	/* The selection's bar takes what the corner bar leaves and scrolls inside it: the two never overlap. */
	.stacked .selection {
		display: flex;
		justify-content: flex-end;
		justify-self: stretch;
	}

	.stacked .tools {
		justify-self: stretch;
	}

	/* With the tools away, their row is kept, so the button that brings them back does not move. */
	.stacked.zen {
		grid-template-rows: auto auto var(--floating-bar-height);
	}

	/* On a phone the block is the page's width, inset as the navigation above it is. */
	.table-controls.compact {
		width: auto;
		padding: 0 var(--nav-inset);
		grid-template-columns: auto minmax(0, 1fr) auto;
		grid-template-areas:
			'progress progress progress'
			'view selection add'
			'tools tools tools';
	}

	/*
	 * tldraw's watermark, which the licence needs to stay visible, stands on end in the bottom
	 * right corner of a narrow table (12px wide, 10px in from the edge): the bars end short of it
	 * rather than sit above it.
	 */
	.table-controls.compact {
		padding-right: calc(14px + env(safe-area-inset-right, 0px));
	}

	@media (max-width: 600px) {
		/* As close to the bottom as the navigation is to the top. */
		.table-controls {
			bottom: calc(var(--nav-inset) + env(safe-area-inset-bottom, 0px));
		}
	}
</style>
