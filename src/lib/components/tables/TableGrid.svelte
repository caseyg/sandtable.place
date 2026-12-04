<script lang="ts">
	import type { TableSummary } from '$lib/tables';
	import { flip } from 'svelte/animate';
	import { scale } from 'svelte/transition';
	import { cubicOut } from 'svelte/easing';
	import { longPress } from '$lib/long-press';
	import type { TableFound } from '$lib/table-words';
	import NewTableCard from './NewTableCard.svelte';
	import TableCard from './TableCard.svelte';

	interface Props {
		tables: TableSummary[];
		/** Where each table opens. */
		href: (id: string) => string;
		/** Where each table's picture is, if it has one. */
		thumbnail?: (table: TableSummary) => string | undefined;
		/** For whoever can make tables: starts a new one, from the first place in the grid. */
		onNew?: () => void;
		/** While a new table is being made. */
		creating?: boolean;
		/** Say whose each table is. */
		byline?: boolean;
		/** Said when there are none. */
		empty?: string;
		/** A table was right-clicked or long-pressed: opens its menu at that point in the viewport. */
		onmenu?: (table: TableSummary, point: { x: number; y: number; touch: boolean }) => void;
		/**
		 * Choosing several tables: a tap (or a long press) picks or drops a table instead of opening
		 * it, and these are the ones picked. With `onselect`, a ⌘-click (Ctrl on Windows) picks or drops
		 * one and a ⇧-click picks the run of tables up to it, also before choosing has begun.
		 */
		selected?: string[] | null;
		onselect?: (table: TableSummary, how: 'toggle' | 'range') => void;
		/** While the list is searched: what was typed, and where on each table it was found. */
		query?: string;
		found?: (table: TableSummary) => TableFound | undefined;
	}

	let { tables, href, thumbnail, onNew, creating = false, byline = false, empty = 'No tables yet.', onmenu, selected = null, onselect, query = '', found }: Props = $props();

	// A deleted table shrinks away and the rest glide into its place; still, for whoever asked for less motion.
	const still = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
	const glide = still ? 0 : 260;
	const leave = still ? 0 : 180;

	const choosing = $derived(!!selected && !!onselect);

	function pick(event: MouseEvent, table: TableSummary) {
		const modified = event.metaKey || event.ctrlKey || event.shiftKey;
		if (!onselect || (!choosing && !modified)) return;
		event.preventDefault();
		onselect(table, event.shiftKey ? 'range' : 'toggle');
	}
</script>

{#if tables.length || onNew}
	<ul class="table-grid">
		<!-- Kept in its place while choosing, so nothing moves; it rests until choosing ends. -->
		{#if onNew}<li class:resting={choosing} inert={choosing}><NewTableCard onclick={onNew} busy={creating} /></li>{/if}
		{#each tables as table (table.id)}
			{@const picked = choosing && selected!.includes(table.id)}
			<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions (the card's own link takes the keys, and its click lands here) -->
			<li class="slot" animate:flip={{ duration: glide, easing: cubicOut }} out:scale={{ duration: leave, start: 0.85, opacity: 0 }} class:pressable={!!onmenu || !!onselect} class:choosing class:picked onclick={(event) => pick(event, table)} use:longPress={{ enabled: !!onmenu || choosing, onmenu: (point) => (choosing && point.touch ? onselect?.(table, 'toggle') : onmenu?.(table, point)) }}>
				<TableCard {table} {byline} href={href(table.id)} thumbnail={thumbnail?.(table)} {query} found={found?.(table)} />
				{#if choosing}<span class="tick" aria-hidden="true"></span><span class="visually-hidden">{picked ? ', selected' : ', not selected'}</span>{/if}
			</li>
		{/each}
	</ul>
{:else}
	<p class="empty">{empty}</p>
{/if}

<style>
	.table-grid {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(15rem, 1fr));
		gap: var(--space-6) var(--space-5);
		margin: 0;
		padding: 0;
		list-style: none;
	}

	/* Phones: two to a row, so more tables are in view at once. */
	@media (max-width: 34rem) {
		.table-grid {
			grid-template-columns: repeat(2, minmax(0, 1fr));
			gap: var(--space-5) var(--space-3);
		}
	}

	/* A long press opens the table's menu, not the phone's own preview of the link or a text selection. */
	.pressable {
		-webkit-touch-callout: none;
		-webkit-user-select: none;
		user-select: none;
	}

	.slot {
		position: relative;
	}

	.resting {
		opacity: 0.4;
		transition: opacity var(--duration) var(--ease);
	}

	/* Choosing: a round tick in each card's corner, filled on the ones picked. */
	.tick {
		position: absolute;
		top: var(--space-2);
		left: var(--space-2);
		width: 1.5rem;
		height: 1.5rem;
		box-sizing: border-box;
		border: 2px solid var(--text-primary);
		border-radius: 50%;
		background: var(--bg-primary);
		pointer-events: none;
	}

	.picked .tick {
		background: var(--accent, var(--text-primary)) url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='white' stroke-width='3' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M5 12l5 5 9-10'/%3E%3C/svg%3E") center / 70% no-repeat;
		border-color: var(--accent, var(--text-primary));
	}

	.choosing :global(.surface) {
		transition: scale 120ms var(--ease-out), border-color var(--duration) var(--ease);
	}

	.picked :global(.surface) {
		border-color: var(--accent, var(--text-primary));
		outline: 2px solid var(--accent, var(--text-primary));
		scale: 0.96;
	}

	.empty {
		color: var(--text-muted);
	}
</style>
