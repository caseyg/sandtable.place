<script lang="ts">
	import Button from './Button.svelte';

	interface Props {
		/** What happened, in a sentence. */
		text: string;
		/** The button that undoes it or acts on it, when there is one. */
		action?: string;
		onaction?: () => void;
		/** Closes it. Without this there is no close button. */
		onclose?: () => void;
	}

	let { text, action, onaction, onclose }: Props = $props();
</script>

<!--
	A note floating over the page, about something that happened while the person wasn't looking
	(Live paused, a call left): one sentence, one button to put it right, and a close button. Placed
	by whoever shows it; it only draws itself.
-->
<div class="toast" role="status">
	<p class="toast-text">{text}</p>
	<div class="toast-actions">
		{#if action && onaction}<Button size="sm" variant="primary" onclick={onaction}>{action}</Button>{/if}
		{#if onclose}<Button size="sm" variant="icon" icon="close" label="Close" onclick={onclose} />{/if}
	</div>
</div>

<style>
	.toast {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		box-sizing: border-box;
		width: max-content;
		max-width: min(30rem, calc(100vw - 2rem));
		padding: var(--space-2) var(--space-2) var(--space-2) var(--space-4);
		border: 1px solid var(--border);
		border-radius: var(--radius-md);
		background: var(--bg-primary);
		box-shadow: 0 6px 24px rgb(0 0 0 / 0.18);
		color: var(--text-primary);
		font-size: var(--fs-sm);
		line-height: var(--lh-normal, 1.4);
		animation: toast-in 0.18s ease-out;
	}

	.toast-text {
		flex: 1;
		margin: 0;
	}

	.toast-actions {
		display: flex;
		flex: none;
		align-items: center;
		gap: var(--space-1);
	}

	@keyframes toast-in {
		from {
			opacity: 0;
			transform: translateY(0.5rem);
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.toast {
			animation: none;
		}
	}

	@media (max-width: 30rem) {
		.toast {
			flex-wrap: wrap;
		}
	}
</style>
