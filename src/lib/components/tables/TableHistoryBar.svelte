<script lang="ts">
	import { versionLabel } from '$lib/table-history';
	import ActionMenu from '../ui/ActionMenu.svelte';
	import Button from '../ui/Button.svelte';
	import FloatingBar from '../ui/FloatingBar.svelte';
	import Slider from '../ui/Slider.svelte';

	/** A moment in the table's history. The last of them is the table as it is: `now`. */
	export interface HistoryMoment {
		at: string;
		now?: boolean;
	}

	interface Props {
		/** The table's versions, oldest first, ending with the table as it is. */
		moments: HistoryMoment[];
		/** Which is shown. Supports bind:index. */
		index?: number;
		/** The versions are being played back, one after another. */
		playing?: boolean;
		onplay?: (playing: boolean) => void;
		/** The history is still being read. */
		loading?: boolean;
		/** Brings the version shown back: over the table (`here`), or as a table of its own (`new`). */
		onrestore?: (to: 'here' | 'new') => void;
		restoring?: boolean;
		onclose?: () => void;
		/** Something that went wrong, such as a version that couldn't be read. */
		error?: string;
		/** The day “this year” is judged from, for a story. */
		today?: Date;
	}

	let { moments, index = $bindable(0), playing = false, onplay, loading = false, onrestore, restoring = false, onclose, error, today }: Props = $props();

	const last = $derived(Math.max(moments.length - 1, 0));
	const moment = $derived(moments[Math.min(index, last)]);
	const label = $derived(!moment ? '' : moment.now ? 'Now' : versionLabel(moment.at, today));
	/** Nothing to go back to: the table as it is, alone. */
	const alone = $derived(moments.length < 2);
</script>

<!--
	History mode's one bar, along the bottom of the table in place of its tools: play the table's
	versions back, drag through them, bring the one shown back, and leave. The right end of the
	line is the table as it is now.
-->
<div class="table-history">
	<FloatingBar label="History" fill class="table-history-bar">
		<Button variant="icon" icon={playing ? 'pause' : 'play'} label={playing ? 'Pause' : 'Play'} disabled={alone || loading} onclick={() => onplay?.(!playing)} />
		<Slider class="table-history-slider" label="Version" min={0} max={alone ? 1 : last} value={alone ? 1 : index} valueText={label} disabled={alone || loading} onchange={(next) => (index = next)} />
		<time class="when" datetime={moment?.at} aria-live="off">{label}</time>
		<span class="floating-bar-divider" aria-hidden="true"></span>
		<ActionMenu
			label="Restore"
			side="top"
			align="end"
			disabled={alone || loading || restoring || !moment || !!moment.now}
			items={[
				{ value: 'here', label: 'To this table', icon: 'history' },
				{ value: 'new', label: 'As a new table', icon: 'duplicate' }
			]}
			onaction={(value) => onrestore?.(value as 'here' | 'new')}
		>
			Restore
		</ActionMenu>
		<Button variant="icon" icon="close" label="Close history" onclick={onclose} />
	</FloatingBar>
	{#if error}<p class="error" role="alert">{error}</p>{/if}
</div>

<style>
	.table-history {
		position: absolute;
		z-index: var(--z-sticky);
		left: 0;
		right: 0;
		bottom: var(--space-4);
		box-sizing: border-box;
		width: min(44rem, 100%);
		margin-inline: auto;
		padding: 0 var(--space-4);
	}

	/* The line takes whatever the buttons leave. */
	:global(.floating-bar.table-history-bar > .table-history-slider) {
		flex: 1 1 6rem;
		min-width: 6rem;
	}

	.when {
		min-width: 6.5rem;
		padding-inline: var(--space-2);
		color: var(--text-secondary);
		font-size: var(--fs-xs);
		font-variant-numeric: tabular-nums;
		text-align: end;
		white-space: nowrap;
	}

	.error {
		width: fit-content;
		margin: var(--space-2) auto 0;
		padding: var(--space-1) var(--space-3);
		border: 1px solid var(--border);
		border-radius: var(--radius-md);
		background: var(--bg-primary);
		color: var(--text-primary);
		font-size: var(--fs-xs);
	}

	@media (max-width: 600px) {
		/* As the tools sit: inset as the navigation is, and short of tldraw's watermark in the corner. */
		.table-history {
			bottom: calc(var(--nav-inset) + env(safe-area-inset-bottom, 0px));
			padding: 0 calc(14px + env(safe-area-inset-right, 0px)) 0 var(--nav-inset);
		}

		.when {
			min-width: 0;
		}
	}
</style>
