<script lang="ts">
	import { offlineSync } from '$lib/offline-sync.svelte';

	/*
	 * Sync status on every page but a table's (which shows its own, by its name): whether Sandtable can
	 * be reached, and what is waiting on this device to go to it. Opens the offline status page.
	 */
	const text = $derived(
		offlineSync.sending
			? offlineSync.progress.of > 1
				? `Sending ${Math.min(offlineSync.progress.done + 1, offlineSync.progress.of)} of ${offlineSync.progress.of} tables…`
				: 'Sending 1 table…'
			: offlineSync.offline
				? `Offline${offlineSync.unsent ? ` · ${offlineSync.unsent === 1 ? '1 table' : `${offlineSync.unsent} tables`} to send` : ' · all kept here'}`
				: offlineSync.sent
					? `Sent ${offlineSync.sent === 1 ? '1 table' : `${offlineSync.sent} tables`}`
					: offlineSync.unsent
						? `${offlineSync.unsent === 1 ? '1 table' : `${offlineSync.unsent} tables`} to send`
						: ''
	);
</script>

<div class="sync-region" role="status">
	{#if text}
		<a class="sync-status" class:offline={offlineSync.offline} href="/offline-status" data-sveltekit-reload>
			{#if offlineSync.sending}<span class="spinner" aria-hidden="true"></span>{:else}<span class="dot" aria-hidden="true"></span>{/if}{text}
		</a>
	{/if}
</div>

<style>
	.sync-status {
		position: fixed;
		z-index: 40;
		left: 50%;
		bottom: calc(env(safe-area-inset-bottom, 0px) + var(--space-3));
		translate: -50% 0;
		display: inline-flex;
		align-items: center;
		gap: var(--space-2);
		padding: var(--space-1) var(--space-3);
		border-radius: 999px;
		background: white;
		color: #1a1a1a;
		box-shadow: 0 1px 4px rgb(0 0 0 / 0.25);
		font-size: var(--fs-sm);
		text-decoration: none;
		white-space: nowrap;
	}

	.dot {
		inline-size: 0.5rem;
		block-size: 0.5rem;
		border-radius: 50%;
		background: #2a9d4b;
	}

	.spinner {
		inline-size: 0.75rem;
		block-size: 0.75rem;
		border: 2px solid rgb(0 0 0 / 0.15);
		border-block-start-color: #1a1a1a;
		border-radius: 50%;
		animation: turn 0.8s linear infinite;
	}

	@keyframes turn {
		to {
			rotate: 1turn;
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.spinner {
			animation-duration: 2.4s;
		}
	}

	.offline .dot {
		background: #d08a00;
	}
</style>
