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

{#if installApp.available || installApp.standalone || installApp.installed}
	<Section title="App">
		{#if installApp.standalone}
			<p>You’re using Sandtable as an app on this device.</p>
		{:else if installApp.available}
			<p>Install Sandtable on this device to open it from your dock, home screen or app list, in a window of its own.</p>
			<div class="actions">
				<!-- aria-disabled rather than disabled, so pressing it does not move focus away. -->
				<Button variant="primary" onclick={install} aria-disabled={busy ? 'true' : undefined}>Install Sandtable</Button>
			</div>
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
