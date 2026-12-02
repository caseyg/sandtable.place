<script lang="ts">
	/** "Install Sandtable" on the account page: shown only where a press can install, or once it is installed. */
	import { Button } from '$lib/components/ui';
	import Section from '$lib/components/ui/Section.svelte';
	import { installApp } from '$lib/install-app.svelte';

	let status = $state('');
	let busy = $state(false);

	async function install() {
		if (busy) return;
		busy = true;
		status = '';
		try {
			status = (await installApp.install()) === 'installed' ? 'Installed. Sandtable is with your other apps now.' : 'Not installed. You can install it here any time.';
		} catch (error) {
			status = 'Sandtable couldn’t be installed from here.';
			console.error(error);
		} finally {
			busy = false;
		}
	}
</script>

{#if installApp.available || installApp.standalone || installApp.installed || installApp.manual}
	<Section title="App">
		{#if installApp.standalone}
			<p>You’re using Sandtable as an app on this device. Your latest tables are kept here too, so they open and can be changed without a connection; changes go up when you’re back online.</p>
			<p><a href="/offline-status" data-sveltekit-reload>See what’s kept and how syncing has gone</a></p>
		{:else if installApp.available}
			<p>Install Sandtable on this device to open it from your dock, home screen or app list, in a window of its own, and to open your recent tables without a connection.</p>
			<div class="actions">
				<!-- aria-disabled rather than disabled, so pressing it does not move focus away. -->
				<Button variant="primary" onclick={install} aria-disabled={busy ? 'true' : undefined}>Install Sandtable</Button>
			</div>
		{:else if installApp.manual === 'ios'}
			<p>Add Sandtable to your Home Screen to open it like an app, in a window of its own, and to open your recent tables without a connection.</p>
			<p>Tap <strong>Share</strong> <span aria-hidden="true">(the square with an arrow; on iOS 26 it’s in the ··· menu)</span>, then <strong>Add to Home Screen</strong>, and keep <strong>Open as Web App</strong> on.</p>
		{:else if installApp.manual === 'mac-safari'}
			<p>Add Sandtable to your Dock to open it like an app, in a window of its own: choose <strong>File</strong>, then <strong>Add to Dock</strong>.</p>
		{/if}
		<p class="status" role="status">{installApp.installed && !status ? 'Installed. Sandtable is with your other apps now.' : status}</p>
	</Section>
{/if}

<style>
	.actions {
		display: flex;
		gap: var(--space-2);
		margin-top: var(--space-3);
	}

	.status:empty {
		display: none;
	}

	.status {
		margin-top: var(--space-3);
		color: var(--text-muted);
	}
</style>
