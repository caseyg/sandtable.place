<script module lang="ts">
	import type { TagEdit } from '$lib/tag-edits';

	/** One thing whose tags are being edited: the tags it has (undefined until they are read) and its edit so far. */
	export interface TagTarget {
		ref: string;
		tags?: string[];
		edit?: TagEdit;
	}
</script>

<script lang="ts">
	import { onMount } from 'svelte';
	import { cleanTags, emptyEdit, tallyTags, type TagTally } from '$lib/tag-edits';
	import Button from '../ui/Button.svelte';
	import Chip from '../ui/Chip.svelte';
	import Icon from '../ui/Icon.svelte';
	import Notice from '../ui/Notice.svelte';
	import Spinner from '../ui/Spinner.svelte';
	import TextField from '../ui/TextField.svelte';

	interface Props {
		/** What the edits apply to: one thing, or several tagged together. */
		targets: TagTarget[];
		/** Tags already in use, offered as the field is typed in. */
		suggestions?: string[];
		/** Tags are still being read for some targets. */
		reading?: boolean;
		saving?: boolean;
		/** What went wrong reading or saving. */
		problem?: string;
		onadd: (tags: string[]) => void;
		onremove: (tag: string) => void;
		onsave: () => void;
		onclose?: () => void;
	}

	let { targets, suggestions = [], reading = false, saving = false, problem = '', onadd, onremove, onsave, onclose }: Props = $props();

	let typed = $state('');
	let root = $state<HTMLElement>();
	const tally = $derived(tallyTags(targets));
	const changed = $derived(targets.some((target) => !emptyEdit(target.edit)));
	const offered = $derived(suggestions.filter((name) => !tally.some((row) => row.name.toLowerCase() === name.toLowerCase() && row.count === row.total)).slice(0, 200));

	// Where there is a keyboard, it opens ready to type; a phone's keyboard waits for a tap.
	onMount(() => {
		if (matchMedia('(pointer: fine)').matches) root?.querySelector('input')?.focus();
	});

	/** Enter adds what is typed; with nothing typed, it saves. */
	function submit(event: SubmitEvent) {
		event.preventDefault();
		const tags = cleanTags([typed]);
		typed = '';
		if (tags.length) onadd(tags);
		else if (changed && !saving) onsave();
	}

	/** Save takes what is still in the field with it. */
	function save() {
		const tags = cleanTags([typed]);
		typed = '';
		if (tags.length) onadd(tags);
		onsave();
	}

	function onkeydown(event: KeyboardEvent) {
		if (event.key !== 'Escape') return;
		event.stopPropagation();
		onclose?.();
	}

	const gone = (row: TagTally) => row.count === 0;
	const says = (row: TagTally) => (gone(row) ? `Keep “${row.name}”` : `Remove “${row.name}”`);
</script>

<!--
	Tags of one thing or of several together, edited in place: each tag is a button that takes it
	off (or, taken off, puts it back), the field adds one, and Save writes the lot. A tag only some
	of them have says how many. Nothing is written until Save; closing leaves the tags as they were.
-->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<section class="tag-popover" aria-label="Tags" bind:this={root} {onkeydown}>
	{#if tally.length || reading}
		<ul class="tags" aria-label="Tags" aria-busy={reading}>
			{#each tally as row (row.name.toLowerCase())}
				<li>
					<Chip variant="soft" size="sm" class="tag tag--{row.state} {gone(row) ? 'tag--gone' : ''}" title={says(row)} aria-label={says(row)} onclick={() => (gone(row) ? onadd([row.name]) : onremove(row.name))}>
						<span class="name">{row.name}</span>
						{#if row.count > 0 && row.count < row.total}<span class="share">{row.count}/{row.total}</span>{/if}
						<Icon name={gone(row) ? 'plus' : 'close'} size={12} />
					</Chip>
				</li>
			{/each}
			{#if reading}<li class="reading"><Spinner label="Reading tags" size={16} /></li>{/if}
		</ul>
	{/if}
	<form class="add" onsubmit={submit}>
		<TextField label="Add a tag" hideLabel bind:value={typed} placeholder="Add a tag" autocomplete="off" autocapitalize="off" list="tag-popover-suggestions" enterkeyhint="done" />
		<datalist id="tag-popover-suggestions">{#each offered as name (name)}<option value={name}></option>{/each}</datalist>
		<Button variant="primary" size="sm" disabled={saving || (!changed && !typed.trim())} aria-busy={saving} onclick={save}>Save</Button>
		{#if onclose}<Button variant="icon" size="sm" icon="close" label="Close" onclick={onclose} />{/if}
	</form>
	{#if problem}<Notice tone="error">{problem}</Notice>{/if}
</section>

<style>
	.tag-popover {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		box-sizing: border-box;
		width: 20rem;
		max-width: 100%;
		padding: var(--space-2);
		border: 1px solid var(--border);
		border-radius: var(--radius-md);
		background: var(--bg-primary);
		box-shadow: 0 3px 12px rgb(0 0 0 / 0.14);
		font-size: var(--fs-sm);
	}

	.tags {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-1);
		max-height: 9rem;
		margin: 0;
		padding: 0;
		overflow-y: auto;
		list-style: none;
	}

	.tags li {
		display: flex;
		min-width: 0;
	}

	.tags :global(.tag) {
		box-sizing: border-box;
		max-width: 100%;
		border: 1px solid transparent;
	}

	.name {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.share {
		color: var(--text-muted);
		font-variant-numeric: tabular-nums;
	}

	/* A tag about to be added is outlined; one about to go is struck through and quieter. */
	.tags :global(.tag--added),
	.tags :global(.tag--mixed) {
		border: 1px dashed var(--border-strong);
		background: transparent;
	}

	.tags :global(.tag--gone) {
		border-color: transparent;
		background: transparent;
		color: var(--text-muted);
	}

	.tags :global(.tag--gone .name) {
		text-decoration: line-through;
	}

	.add {
		display: flex;
		align-items: center;
		gap: var(--space-1);
	}

	.add :global(.text-field) {
		flex: 1;
		min-width: 0;
		margin: 0;
	}
</style>
