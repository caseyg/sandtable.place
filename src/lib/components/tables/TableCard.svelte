<script lang="ts">
	import type { TableSummary } from '$lib/tables';
	import { isPublished } from '$lib/tables';
	import Chip from '../ui/Chip.svelte';
	import BlockCard from './BlockCard.svelte';
	import { marked, type TableFound } from '$lib/table-words';

	interface Props {
		table: Pick<TableSummary, 'name' | 'count' | 'updated' | 'preview' | 'published' | 'ownerName'> & { local?: boolean };
		/** Say whose table it is, on a list of everyone's. */
		byline?: boolean;
		href: string;
		/** A picture of the whole table as it is laid out. Without one, the first blocks stand in. */
		thumbnail?: string;
		/** While the list is searched: what was typed, and where on the table it was found. */
		query?: string;
		found?: TableFound;
	}

	let { table, href, thumbnail, byline = false, query = '', found }: Props = $props();
	let failed = $state(false);

	// A server-rendered picture can fail before the page wakes up and listens for its error, which
	// leaves a broken image: check once it is on the page too. An empty table has no picture.
	function picture(img: HTMLImageElement) {
		if (img.complete && img.naturalWidth === 0) failed = true;
	}

	const updated = $derived(new Date(table.updated).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' }));
	const count = $derived(table.count === 1 ? '1 block' : `${table.count} blocks`);
</script>

<!-- A table on the browse page: a picture of it as laid out, then its name. -->
<a class="table-card" {href}>
	{#if thumbnail && !failed}
		<div class="surface surface--picture" aria-hidden="true">
			<img use:picture src={thumbnail} alt="" loading="lazy" decoding="async" onerror={() => (failed = true)} />
		</div>
	{:else}
		<div class="surface" class:empty={!table.preview.length} aria-hidden="true">
			{#each table.preview as block, index (index)}
				<div class="spot spot--{index}"><BlockCard {block} bare={!!block.image} /></div>
			{/each}
		</div>
	{/if}
	<h2 class="name">{#each marked(table.name, query) as part, index (index)}{#if part.hit}<mark>{part.text}</mark>{:else}{part.text}{/if}{/each}</h2>
	{#if found}
		<p class="found">
			<span class="found-icon" aria-hidden="true">{found.icon}</span>
			<span class="found-words">
				<span class="found-label">{#each marked(found.label, query) as part, index (index)}{#if part.hit}<mark>{part.text}</mark>{:else}{part.text}{/if}{/each}</span>
				{#if found.excerpt}<span class="found-excerpt">{#each marked(found.excerpt, query) as part, index (index)}{#if part.hit}<mark>{part.text}</mark>{:else}{part.text}{/if}{/each}</span>{/if}
			</span>
		</p>
	{/if}
	<p class="meta">{#if table.local}<Chip variant="soft" title="Made on this device: it goes to Sandtable as soon as it can be reached">Only on this device</Chip>{:else if !isPublished(table)}<Chip variant="soft" title="Only you can see this table">Draft</Chip>{/if}<span>{#if byline && table.ownerName}{table.ownerName} · {/if}{count} · {updated}</span></p>
</a>

<style>
	.table-card {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
		color: var(--text-primary);
		text-decoration: none;
	}

	.surface {
		display: grid;
		grid-template-columns: repeat(2, 1fr);
		grid-template-rows: repeat(2, 1fr);
		gap: var(--space-2);
		aspect-ratio: 4 / 3;
		padding: var(--space-3);
		border: 1px solid var(--border);
		border-radius: var(--radius-md);
		background: var(--surface-sunken);
		overflow: hidden;
		transition: border-color var(--duration) var(--ease), scale 160ms var(--ease-out);
	}

	.surface--picture {
		display: block;
	}

	.surface--picture img {
		display: block;
		width: 100%;
		height: 100%;
		object-fit: contain;
	}

	.surface.empty {
		background: repeating-linear-gradient(45deg, transparent 0 10px, var(--surface-1) 10px 11px), var(--surface-sunken);
	}

	.spot {
		min-width: 0;
		min-height: 0;
		/* Set down a little askew, as on a table. */
		rotate: -1.2deg;
	}

	.spot--1 { rotate: 1.4deg; }
	.spot--2 { rotate: 0.8deg; }
	.spot--3 { rotate: -0.6deg; }

	/* Thumbnail text is a fraction of its canvas size. */
	.spot :global(.block-card) {
		font-size: 0.7em;
	}

	.spot :global(.block-card .title) {
		font-size: var(--fs-xs);
	}

	.spot :global(.block-card .excerpt),
	.spot :global(.block-card .meta) {
		display: none;
	}

	.name {
		margin: var(--space-2) 0 0;
		font-size: var(--fs-md);
		font-weight: var(--fw-semibold);
		line-height: var(--lh-tight);
	}

	mark {
		padding: 0 0.1em;
		border-radius: 2px;
		/* Blue, as selection is everywhere here. */
		background: var(--accent);
		color: var(--text-primary);
	}

	/* Where a search found its words on the table. */
	.found {
		display: flex;
		gap: var(--space-2);
		margin: 0;
		padding: var(--space-2);
		border-radius: var(--radius-sm);
		background: var(--surface-sunken);
		font-size: var(--fs-xs);
		line-height: var(--lh-snug);
	}

	.found-words {
		display: flex;
		flex-direction: column;
		min-width: 0;
		gap: 2px;
	}

	.found-label,
	.found-excerpt {
		display: -webkit-box;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		overflow: hidden;
		overflow-wrap: anywhere;
	}

	.found-label {
		color: var(--text-primary);
	}

	.found-excerpt {
		color: var(--text-muted);
	}

	.meta {
		display: flex;
		align-items: center;
		/* In a narrow card (two to a row on phones) the count goes under the chip instead of running off. */
		flex-wrap: wrap;
		gap: var(--space-1) var(--space-2);
		margin: 0;
		color: var(--text-muted);
		font-size: var(--fs-xs);
	}

	.table-card:active .surface {
		scale: 0.99;
	}

	@media (hover: hover) {
		.table-card:hover .surface {
			border-color: var(--text-primary);
		}
	}

	.table-card:focus-visible {
		outline: none;
	}

	.table-card:focus-visible .surface {
		outline: var(--focus-ring);
		outline-offset: 2px;
	}
</style>
