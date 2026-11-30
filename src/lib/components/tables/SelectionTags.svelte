<script lang="ts">
	import { onDestroy } from 'svelte';
	import { discard, loadTags, saveTags, stage, tagStore } from '$lib/tag-edits.svelte';
	import TagPopover, { type TagTarget } from '../tags/TagPopover.svelte';
	import type { TaggableBlock } from './canvas/TableEditor';

	interface Props {
		/** Every block on the table that has tags somewhere, with whether it is selected. */
		taggable: TaggableBlock[];
		onclose?: () => void;
	}

	let { taggable, onclose }: Props = $props();

	// A post set down twice is one thing to tag.
	const selected = $derived(taggable.filter((block, index) => block.selected && taggable.findIndex((other) => other.ref === block.ref) === index));
	const refs = $derived(selected.map((block) => block.ref));
	const targets = $derived(
		refs.map((ref): TagTarget => {
			const known = tagStore.known[ref];
			return { ref, tags: known && !known.error ? known.tags : undefined, edit: tagStore.staged[ref] };
		})
	);
	const reading = $derived(refs.some((ref) => tagStore.reading[ref] && !tagStore.known[ref]));
	const unread = $derived(refs.map((ref) => tagStore.known[ref]?.error).find(Boolean));
	const titles = $derived(Object.fromEntries(selected.map((block) => [block.ref, block.title])));

	let saving = $state(false);
	let problem = $state('');

	$effect(() => void loadTags(refs));
	// Closed without Save, the tags stay as they were.
	onDestroy(() => discard());

	async function save() {
		saving = true;
		problem = '';
		try {
			// Tags that couldn't be read when it opened are read again before they are changed.
			await loadTags(refs);
			const { groups } = await saveTags(refs);
			const failed = groups.map((group) => group.error ?? group.items.find((item) => !item.ok)?.error).find(Boolean);
			if (failed) problem = failed;
			else if (groups.some((group) => group.dryRun)) problem = 'Tags are only saved on caseyagollan.com.';
			else onclose?.();
		} catch (error) {
			problem = error instanceof Error ? error.message : 'The tags couldn’t be saved.';
		} finally {
			saving = false;
		}
	}
</script>

<!-- The tags of the blocks selected on a table, in the place of the selection's bar: edited together, saved where they live (the post, Raindrop, Readwise). -->
<TagPopover {targets} suggestions={tagStore.suggestions} {reading} {saving} problem={problem || tagStore.problem || unread || ''} onadd={(tags) => stage(refs, { add: tags }, titles)} onremove={(tag) => stage(refs, { remove: [tag] }, titles)} onsave={save} {onclose} />
