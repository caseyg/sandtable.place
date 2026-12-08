<script lang="ts">
	import Button from '../ui/Button.svelte';
	import Spinner from '../ui/Spinner.svelte';
	import TextField from '../ui/TextField.svelte';

	interface Props {
		/** Where it has got, or what it did, in a sentence. */
		text: string;
		/** The model is answering: Stop is offered, and nothing else. */
		busy?: boolean;
		/** The main button: Keep for a finished answer, Continue after the trees are sorted. Left out, the review is only a note. */
		primary?: string;
		onprimary?: () => void;
		/** Takes back what was shown. */
		onundo?: () => void;
		onstop?: () => void;
		/** What the person says to change: the model is asked again with it. */
		onfeedback?: (said: string) => void;
		onclose?: () => void;
	}

	let { text, busy = false, primary, onprimary, onundo, onstop, onfeedback, onclose }: Props = $props();
	let said = $state('');

	function send(event: SubmitEvent) {
		event.preventDefault();
		const words = said.trim();
		if (!words) return;
		said = '';
		onfeedback?.(words);
	}
</script>

<!--
	Reorganize, shown on the table for review (`$lib/reorganize`): while the model answers, how far
	it has got and Stop; then what it did, to keep, undo, or say what to change so it is asked again.
-->
<div class="review" role="status">
	<div class="line">
		{#if busy}<Spinner label="Reorganizing" size={16} />{/if}
		<p class="text">{text}</p>
		<div class="actions">
			{#if busy && onstop}<Button size="sm" onclick={onstop}>Stop</Button>{/if}
			{#if !busy && onundo}<Button size="sm" onclick={onundo}>Undo</Button>{/if}
			{#if !busy && primary && onprimary}<Button size="sm" variant="primary" onclick={onprimary}>{primary}</Button>{/if}
			{#if !busy && onclose}<Button size="sm" variant="icon" icon="close" label="Close" onclick={onclose} />{/if}
		</div>
	</div>
	{#if !busy && onfeedback}
		<form class="feedback" onsubmit={send}>
			<TextField label="What to change" hideLabel placeholder="Or say what to change…" bind:value={said} />
			<Button size="sm" type="submit" disabled={!said.trim()}>Ask again</Button>
		</form>
	{/if}
</div>

<style>
	.review {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		box-sizing: border-box;
		width: min(34rem, calc(100vw - 2rem));
		padding: var(--space-2) var(--space-2) var(--space-2) var(--space-4);
		border: 1px solid var(--border);
		border-radius: var(--radius-md);
		background: var(--bg-primary);
		box-shadow: 0 6px 24px rgb(0 0 0 / 0.18);
		color: var(--text-primary);
		font-size: var(--fs-sm);
		line-height: var(--lh-normal, 1.4);
		animation: review-in 0.18s ease-out;
	}

	.line {
		display: flex;
		align-items: center;
		gap: var(--space-3);
	}

	.text {
		flex: 1;
		margin: 0;
	}

	.actions {
		display: flex;
		flex: none;
		align-items: center;
		gap: var(--space-1);
	}

	.feedback {
		display: flex;
		align-items: center;
		gap: var(--space-2);
	}

	.feedback :global(> :first-child) {
		flex: 1;
	}

	@keyframes review-in {
		from {
			opacity: 0;
			transform: translateY(0.5rem);
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.review {
			animation: none;
		}
	}

	@media (max-width: 30rem) {
		.line {
			flex-wrap: wrap;
		}
	}
</style>
