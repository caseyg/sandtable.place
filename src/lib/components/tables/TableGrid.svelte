<script lang="ts">
	import type { TableSummary } from '$lib/tables';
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
		/** While the list is searched: what was typed, and where on each table it was found. */
		query?: string;
		found?: (table: TableSummary) => TableFound | undefined;
	}

	let { tables, href, thumbnail, onNew, creating = false, byline = false, empty = 'No tables yet.', query = '', found }: Props = $props();
</script>

{#if tables.length || onNew}
	<ul class="table-grid">
		{#if onNew}<li><NewTableCard onclick={onNew} busy={creating} /></li>{/if}
		{#each tables as table (table.id)}
			<li><TableCard {table} {byline} href={href(table.id)} thumbnail={thumbnail?.(table)} {query} found={found?.(table)} /></li>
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

	.empty {
		color: var(--text-muted);
	}
</style>
