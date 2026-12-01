<script lang="ts">
	import { AlertDialog, AlertDialogBackdrop, AlertDialogClose, AlertDialogContent, AlertDialogDescription, AlertDialogTitle } from '@ui-sdk/svelte/alert-dialog';
	import Notice from '../ui/Notice.svelte';
	import TextField from '../ui/TextField.svelte';
	// Styled as the confirm dialog, whose styles are global.
	import '../ui/ConfirmDialog.svelte';
	import '../ui/Button.svelte';

	interface Props {
		open?: boolean;
		name?: string;
		/** How many things will be sent to it once it is made. */
		count: number;
		/** Why making it didn't work. */
		error?: string;
		/** Makes the channel and sends to it; the dialog waits for it, and stays open if `error` is then set. */
		onmake: () => unknown;
	}

	let { open = $bindable(false), name = $bindable(''), count, error = '', onmake }: Props = $props();
	let busy = $state(false);

	async function make(event?: SubmitEvent) {
		event?.preventDefault();
		if (busy || !name.trim()) return;
		busy = true;
		try { await onmake(); } finally { busy = false; }
	}
</script>

<!-- Names a new Are.na channel from a table's Send to menu, then what is selected goes to it. -->
<AlertDialog bind:open>
	<AlertDialogBackdrop class="confirm-dialog-backdrop" />
	<AlertDialogContent class="confirm-dialog">
		<AlertDialogTitle class="confirm-dialog-title">New Are.na channel</AlertDialogTitle>
		<AlertDialogDescription class="confirm-dialog-text">Anyone can see it, and only you add to it. {count === 1 ? 'What you selected goes' : `The ${count} things you selected go`} to it once it’s made.</AlertDialogDescription>
		<form class="new-channel" onsubmit={make}>
			<!-- svelte-ignore a11y_autofocus -->
			<TextField label="Name" bind:value={name} placeholder="Channel name" autofocus maxlength={120} />
			{#if error}<Notice tone="error">{error}</Notice>{/if}
			<div class="confirm-dialog-answers">
				<AlertDialogClose class="button button--secondary button--md">Cancel</AlertDialogClose>
				<button type="submit" class="button button--primary button--md" disabled={busy || !name.trim()} aria-busy={busy}>{busy ? 'Making…' : 'Make and send'}</button>
			</div>
		</form>
	</AlertDialogContent>
</AlertDialog>

<style>
	.new-channel {
		display: grid;
		gap: var(--space-3);
		margin-top: var(--space-3);
	}
</style>
