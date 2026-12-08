<script lang="ts">
	import ActionMenu, { type ActionItem } from '../ui/ActionMenu.svelte';

	interface Props {
		/** Whether visitors can see the table. With `onpublish`, the menu has Publish or Unpublish. */
		published?: boolean;
		onpublish?: (published: boolean) => void;
		/** With `onhistory`, the menu opens the table's history: its past versions, to play back and bring back. */
		onhistory?: () => void;
		/** With `onduplicate`, the menu makes a copy of the table: a new draft. */
		onduplicate?: () => void;
		/** Something about saving worth saying: “Saving…”, “Couldn’t save”. Nothing while all is saved. */
		status?: string;
		/** Saving can't reach Sandtable: the status shows on a phone too. */
		urgent?: boolean;
		/** With `onsync`, the menu opens the offline status page: what this device keeps, and how saving went. */
		onsync?: () => void;
		align?: 'start' | 'end';
	}

	let { published = false, onpublish, onhistory, onduplicate, status, urgent = false, onsync, align = 'start' }: Props = $props();

	const items = $derived<ActionItem[]>([
		...(onpublish ? [{ value: 'publish', label: published ? 'Unpublish' : 'Publish', icon: 'globe' as const }] : []),
		...(onhistory ? [{ value: 'history', label: 'History', icon: 'history' as const }] : []),
		...(onduplicate ? [{ value: 'duplicate', label: 'Duplicate', icon: 'duplicate' as const }] : []),
		...(onsync ? [{ value: 'sync', label: 'Offline', icon: 'status' as const }] : [])
	]);

	function act(value: string) {
		if (value === 'publish') onpublish?.(!published);
		else if (value === 'history') onhistory?.();
		else if (value === 'duplicate') onduplicate?.();
		else if (value === 'sync') onsync?.();
	}
</script>

<!--
	The table as a document, beside its name: whether it is a draft or published, and what is done
	with the whole of it (publish, its history, a copy). Saving is mentioned only while it is
	under way or has failed.
-->
<span class="table-document">
	{#if items.length}
		<ActionMenu label={published ? 'Published' : 'Draft'} {items} {align} onaction={act} class="table-document-trigger">
			{published ? 'Published' : 'Draft'}
		</ActionMenu>
	{/if}
	{#if status}<span class="status" class:urgent role="status">{status}</span>{/if}
</span>

<style>
	.table-document {
		display: inline-flex;
		align-items: stretch;
		gap: var(--space-2);
		min-width: 0;
	}

	/* The size, type and outline of the trail beside it (SegmentedPill, md and quiet), as FeedMenu's trigger has. */
	:global(.action-menu-trigger.table-document-trigger) {
		box-sizing: border-box;
		gap: var(--space-2);
		height: var(--nav-height);
		padding: 0 0 0 var(--space-3);
		border: 1px solid var(--border);
		border-radius: var(--radius-sm);
		background: var(--bg-primary);
		color: var(--text-primary);
		font-size: var(--fs-sm);
		letter-spacing: 0.01em;
		white-space: nowrap;
	}

	:global(.action-menu-trigger.table-document-trigger:hover),
	:global(.action-menu-trigger.table-document-trigger[data-open]) {
		background: color-mix(in srgb, white 15%, var(--bg-primary));
	}

	.status {
		align-self: center;
		color: var(--text-muted);
		font-size: var(--fs-xs);
		white-space: nowrap;
	}

	/* On a phone the corner has room for the name and the menu, no more. */
	@media (max-width: 600px) {
		.status:not(.urgent) {
			display: none;
		}

		/* The word alone, as FeedMenu drops its chevron: the table's name gets the room. */
		:global(.action-menu-trigger.table-document-trigger) {
			padding-inline: 0.625rem;
		}

		:global(.table-document-trigger .menu-chevron) {
			display: none;
		}
	}
</style>
