<script lang="ts">
	import { onMount } from 'svelte';
	import { deleteTable, type TablesSession } from '$lib/tables-client';
	import Button from '../ui/Button.svelte';
	import ConfirmDialog from '../ui/ConfirmDialog.svelte';
	import FloatingBar from '../ui/FloatingBar.svelte';

	interface Props {
		session: TablesSession;
		/** The tables chosen, with their names for the question. */
		tables: { id: string; name: string }[];
		/** With one table chosen: opens its menu (rename, invite, copy) at this point. */
		onmore?: (table: { id: string; name: string }, point: { x: number; y: number }) => void;
		/** Each table as it is deleted, so the list loses it at once. */
		ondeleted: (id: string) => void;
		/** Done choosing: cancelled, or everything chosen deleted. */
		ondone: () => void;
	}

	let { session, tables, ondeleted, ondone, onmore }: Props = $props();

	let asking = $state(false);
	let error = $state('');
	let online = $state(true);

	onMount(() => {
		online = navigator.onLine;
		const update = () => (online = navigator.onLine);
		const onkey = (event: KeyboardEvent) => {
			// Escape in a menu or dialog closes that, not the choosing.
			if (event.key !== 'Escape' || asking || event.defaultPrevented || (event.target as Element | null)?.closest?.('[role="menu"], [role="dialog"], [role="alertdialog"]')) return;
			ondone();
		};
		addEventListener('online', update);
		addEventListener('offline', update);
		addEventListener('keydown', onkey);
		return () => {
			removeEventListener('online', update);
			removeEventListener('offline', update);
			removeEventListener('keydown', onkey);
		};
	});

	const count = $derived(tables.length === 1 ? '1 table' : `${tables.length} tables`);
	const question = $derived(tables.length === 1 ? `Delete “${tables[0].name}”?` : `Delete ${tables.length} tables?`);

	/** One at a time: whatever was deleted before a failure stays deleted, and the rest stay chosen. */
	async function remove() {
		error = '';
		for (const table of [...tables]) {
			try {
				await deleteTable(session, table.id);
				ondeleted(table.id);
			} catch (cause) {
				error = `“${table.name}” couldn’t be deleted${cause instanceof Error && cause.message ? `: ${cause.message}` : '.'}`;
				return;
			}
		}
		asking = false;
		ondone();
	}
</script>

<div class="dock">
	<FloatingBar label="Selected tables">
		<span class="count" aria-live="polite">{tables.length ? `${count} selected` : 'Tap tables to select them'}</span>
		<span class="floating-bar-divider"></span>
		<Button variant="quiet" size="sm" icon="trash" disabled={!tables.length || !online} title={online ? undefined : 'Needs a connection'} onclick={() => { error = ''; asking = true; }}>Delete</Button>
		{#if onmore && tables.length === 1}<Button variant="icon" size="sm" icon="more" label="More for “{tables[0].name}”" onclick={(event: MouseEvent) => { const box = (event.currentTarget as HTMLElement).getBoundingClientRect(); onmore(tables[0], { x: box.left, y: box.top - 8 }); }} />{/if}
		<Button variant="quiet" size="sm" onclick={ondone}>Done</Button>
	</FloatingBar>
</div>

<ConfirmDialog bind:open={asking} title={question} confirm="Delete" onconfirm={remove} {error}>
	{#if tables.length > 1}{tables.map((table) => table.name).join(', ')}. Their canvases and histories go with them, and links to them stop working.{:else}Its canvas and its history go with it, and links to it stop working.{/if} This can’t be undone.
</ConfirmDialog>

<style>
	.dock {
		position: fixed;
		left: 50%;
		bottom: calc(var(--space-5) + env(safe-area-inset-bottom, 0px));
		z-index: var(--z-sticky);
		max-width: calc(100vw - 2 * var(--space-4));
		transform: translateX(-50%);
	}

	.count {
		padding: 0 var(--space-3);
		font-size: var(--fs-sm);
		white-space: nowrap;
	}
</style>
