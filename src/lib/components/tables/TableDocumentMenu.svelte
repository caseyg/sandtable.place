<script lang="ts">
	import type { TablePostAs } from '$lib/table-post';
	import ActionMenu, { type ActionItem } from '../ui/ActionMenu.svelte';

	interface Props {
		/** Whether visitors can see the table. With `onpublish`, the menu has Publish or Unpublish. */
		published?: boolean;
		onpublish?: (published: boolean) => void;
		/** With `onpost`, the menu starts a draft post with the table in it, live or as a picture. */
		onpost?: (as: TablePostAs) => void;
		/** A post is being made. */
		posting?: boolean;
		/** With `onhistory`, the menu opens the table's history: its past versions, to play back and bring back. */
		onhistory?: () => void;
		/** Something about saving worth saying: “Saving…”, “Couldn’t save”. Nothing while all is saved. */
		status?: string;
		align?: 'start' | 'end';
	}

	let { published = false, onpublish, onpost, posting = false, onhistory, status, align = 'start' }: Props = $props();

	const items = $derived<ActionItem[]>([
		...(onpublish ? [{ value: 'publish', label: published ? 'Unpublish' : 'Publish', icon: 'globe' as const }] : []),
		...(onhistory ? [{ value: 'history', label: 'History', icon: 'history' as const }] : []),
		...(onpost
			? [
					{ value: 'post:embed', label: 'Embed the table', icon: 'frame' as const, group: 'New draft post', disabled: posting },
					{ value: 'post:picture', label: 'A picture of the table', icon: 'image' as const, group: 'New draft post', disabled: posting }
				]
			: [])
	]);

	function act(value: string) {
		if (value === 'publish') onpublish?.(!published);
		else if (value === 'history') onhistory?.();
		else if (value.startsWith('post:')) onpost?.(value.slice(5) as TablePostAs);
	}
</script>

<!--
	The table as a document, beside its name: whether it is a draft or published, and what is done
	with the whole of it (publish, its history, a post made from it). Saving is mentioned only while it is
	under way or has failed.
-->
<span class="table-document">
	{#if items.length}
		<ActionMenu label={published ? 'Published' : 'Draft'} {items} {align} onaction={act} class="table-document-trigger">
			{published ? 'Published' : 'Draft'}
		</ActionMenu>
	{/if}
	{#if status}<span class="status" role="status">{status}</span>{/if}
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
		.status {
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
