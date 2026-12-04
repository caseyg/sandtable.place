<script lang="ts">
	import { onMount } from 'svelte';
	import type { TableSummary } from '$lib/tables';
	import { copyLater, deleteTable, duplicateTable, inviteLink, saveTable, tableMarkdown, type TablesSession } from '$lib/tables-client';
	import ConfirmDialog from '../ui/ConfirmDialog.svelte';
	import ContextMenu, { type ContextMenuItem } from '../ui/ContextMenu.svelte';
	import Toast from '../ui/Toast.svelte';
	import RenameTable from './RenameTable.svelte';

	interface Props {
		session: TablesSession;
		/** A table was renamed: its summary as Sandtable has it now. */
		onrenamed?: (table: TableSummary) => void;
		ondeleted?: (id: string) => void;
		/** A copy of a table was made: the new draft, the signed-in person's own. */
		onduplicated?: (table: TableSummary) => void;
		/** One of the menu's own actions was picked, for this table alone. */
		onaction?: () => void;
	}

	let { session, onrenamed, ondeleted, onduplicated, onaction }: Props = $props();

	let menu = $state<ContextMenu>();
	let table = $state<TableSummary | null>(null);
	let point = $state<{ x: number; y: number } | null>(null);
	let renaming = $state(false);
	let deleting = $state(false);
	let deleteError = $state('');
	let said = $state('');
	let saidTimer: ReturnType<typeof setTimeout> | undefined;

	// Renaming, inviting and deleting all ask Sandtable; without a connection they wait.
	let online = $state(true);
	onMount(() => {
		online = navigator.onLine;
		const update = () => (online = navigator.onLine);
		addEventListener('online', update);
		addEventListener('offline', update);
		return () => {
			removeEventListener('online', update);
			removeEventListener('offline', update);
			clearTimeout(saidTimer);
		};
	});

	const mine = $derived(!!table && !!session.user && table.owner === session.user.id);
	const away = 'Needs a connection';
	const items = $derived.by<ContextMenuItem[]>(() => {
		const copy: ContextMenuItem = { value: 'markdown', label: 'Copy as Markdown', icon: 'list', disabled: !online, hint: online ? undefined : away };
		// Anyone signed in can copy a table they can see into a draft of their own.
		const duplicate: ContextMenuItem = { value: 'duplicate', label: 'Duplicate', icon: 'duplicate', disabled: !online, hint: online ? (mine ? undefined : 'Makes a draft of your own') : away };
		if (!mine) return session.user ? [duplicate, copy] : [copy];
		return [
			{ value: 'rename', label: 'Rename…', icon: 'pencil', disabled: !online, hint: online ? undefined : away },
			duplicate,
			// Side by side rather than a second menu, which has no room beside the first on a phone.
			{ value: 'invite:edit', label: 'Invite to edit', icon: 'link', group: 'Invite', disabled: !online, hint: online ? 'Copies a link to change it with you, for a day' : away },
			{ value: 'invite:view', label: 'Invite to view', icon: 'eye', group: 'Invite', disabled: !online, hint: online ? 'Copies a link to look and talk, for a day' : away },
			{ ...copy, group: 'Copy' },
			{ value: 'delete', label: 'Delete…', icon: 'trash', destructive: true, disabled: !online, hint: online ? undefined : away }
		];
	});

	/** Opens the menu for this table at a point in the viewport, such as where it was long-pressed. */
	export function openFor(next: TableSummary, at: { x: number; y: number }) {
		table = next;
		point = at;
		return menu?.openAt(at);
	}

	function say(text: string) {
		said = text;
		clearTimeout(saidTimer);
		saidTimer = setTimeout(() => (said = ''), 2500);
	}

	async function copy(words: Promise<string>, done: string) {
		try {
			await copyLater(words);
			say(done);
		} catch (cause) {
			say(cause instanceof Error && cause.message && !(cause instanceof DOMException) ? cause.message : 'Couldn’t copy to the clipboard.');
		}
	}

	function act(value: string) {
		const chosen = table;
		if (!chosen) return;
		onaction?.();
		if (value === 'duplicate') void duplicate(chosen);
		else if (value === 'markdown') void copy(tableMarkdown(chosen.id), 'Copied as Markdown.');
		else if (value === 'invite:edit' || value === 'invite:view') void copy(inviteLink(session, chosen.id, value === 'invite:edit'), value === 'invite:edit' ? 'Link to edit copied. It works for a day.' : 'Link to view copied. It works for a day.');
		// After the menu has closed and given focus back, so the field keeps it.
		else if (value === 'rename') setTimeout(() => (renaming = true));
		else if (value === 'delete') {
			deleteError = '';
			setTimeout(() => (deleting = true));
		}
	}

	async function duplicate(chosen: TableSummary) {
		say(`Duplicating “${chosen.name}”…`);
		try {
			const made = await duplicateTable(session, chosen);
			onduplicated?.(made);
			say(`Made “${made.name}”, a draft.`);
		} catch (cause) {
			say(cause instanceof Error ? cause.message : 'The table couldn’t be duplicated.');
		}
	}

	async function rename(name: string) {
		const chosen = table;
		if (!chosen) return;
		try {
			onrenamed?.(await saveTable(session, chosen.id, { name }));
		} catch (cause) {
			say(cause instanceof Error ? cause.message : 'The table couldn’t be renamed.');
		}
	}

	async function remove() {
		const chosen = table;
		if (!chosen) return;
		try {
			await deleteTable(session, chosen.id);
			deleting = false;
			ondeleted?.(chosen.id);
			say(`Deleted “${chosen.name}”.`);
		} catch (cause) {
			deleteError = cause instanceof Error ? cause.message : 'The table couldn’t be deleted.';
		}
	}
</script>

<ContextMenu bind:this={menu} title={table?.name} {items} onAction={act} />

{#if table && mine}
	<RenameTable name={table.name} anchor={point} bind:open={renaming} onrename={(name) => void rename(name)} />
	<ConfirmDialog bind:open={deleting} title="Delete “{table.name}”?" confirm="Delete" onconfirm={remove} error={deleteError}>
		Its canvas and its history go with it, and links to it stop working. This can’t be undone.
	</ConfirmDialog>
{/if}

{#if said}<div class="said"><Toast text={said} onclose={() => (said = '')} /></div>{/if}

<style>
	.said {
		position: fixed;
		left: 50%;
		bottom: calc(var(--space-5) + env(safe-area-inset-bottom, 0px));
		z-index: var(--z-sticky);
		transform: translateX(-50%);
	}
</style>
