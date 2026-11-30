<script lang="ts">
	import Button from '../ui/Button.svelte';
	import FloatingBar from '../ui/FloatingBar.svelte';
	import ProgressBar from '../ui/ProgressBar.svelte';

	interface Props {
		/** What is being made, for screen readers, such as “Drawing pages”. */
		label: string;
		/** How many are on the table so far. */
		done: number;
		/** How many there will be; left out until that is known, and the bar moves on its own. */
		of?: number;
		/** With it, the bar ends with a button that stops the work where it is. */
		onstop?: () => void;
	}

	let { label, done, of, onstop }: Props = $props();
</script>

<!-- Long work on a table as it goes (a PDF's pages being drawn): how many of how many, a bar that fills, and a way to stop. -->
<FloatingBar label={label} size="sm" class="table-progress">
	<span class="count" aria-hidden="true">{#if of}{done} / {of}{/if}</span>
	<span class="bar"><ProgressBar value={of ? done / of : undefined} label={of ? `${label}: ${done} of ${of}` : label} /></span>
	{#if onstop}<Button variant="icon" icon="close" label="Stop" onclick={onstop} />{/if}
</FloatingBar>

<style>
	.count {
		padding-inline: var(--space-2) var(--space-1);
		color: var(--text-secondary);
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
	}

	.count:empty {
		padding-inline: var(--space-1) 0;
	}

	.bar {
		inline-size: 96px;
		margin-inline-end: var(--space-2);
	}
</style>
