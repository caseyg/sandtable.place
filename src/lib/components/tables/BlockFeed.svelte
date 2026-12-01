<script lang="ts">
	import { untrack } from 'svelte';
	import { placedTest, type Block } from '$lib/tables';
	import { FEED_RANGES, FEED_SOURCES, feedSources, groupByDay, rangeStart, timeLabel, type FeedItem, type FeedRange, type FeedSource } from '$lib/table-feed';
	import SegmentedPill from '../ui/SegmentedPill.svelte';
	import ToggleChip from '../ui/ToggleChip.svelte';
	import BlockList from './BlockList.svelte';
	import { FEED_REFRESH } from '$lib/live-saves';
	import { namesList } from '$lib/source-status';
	import type { LiveSaves } from '$lib/live-saves.svelte';

	interface Props {
		/** Everything posted and saved since a time, from every source. */
		load: (since: Date) => Promise<FeedItem[]>;
		onadd: (blocks: Block[]) => void;
		/** Blocks already on the table, by `placedKeys`; they stay listed, in gray. */
		placed?: string[];
		/** Goes to a block that is on the table already: what a click on a gray line does. */
		ongoto?: (block: Block) => void;
		/** How far back to list. */
		range?: FeedRange;
		/** The sources switched off. */
		off?: FeedSource[];
		/**
		 * Live mode, for the signed-in owner: a switch to watch for new saves while the table is open,
		 * and one to set them down on the table as they come in.
		 */
		live?: LiveSaves;
		/** Linked sources that nothing new is copied from (a sign-in to do again), by name: said above the list. */
		paused?: string[];
		/** Milliseconds between quiet re-reads while the list shows; 0 never. */
		every?: number;
		/** The moment the days are counted back from, and the reader's time zone; for stories and tests. */
		now?: Date;
		timeZone?: string;
	}

	let { load, onadd, ongoto, placed = [], range = $bindable('7'), off = $bindable([]), live, paused = [], every = FEED_REFRESH, now, timeZone }: Props = $props();

	let items = $state.raw<FeedItem[]>([]);
	let phase = $state<'loading' | 'done' | 'failed'>('loading');
	/** Bumped to read the list again quietly: what is listed stays until the new list is in. */
	let again = $state(0);

	// Each range is read afresh; only the latest one asked for is shown. A quiet re-read (the same range,
	// as time passes or live mode finds something) keeps the list showing and an old one if it fails.
	let latest = 0;
	let shownRange: FeedRange | undefined;
	$effect(() => {
		void again;
		void live?.version;
		const run = ++latest;
		const quiet = shownRange === range && untrack(() => phase) !== 'failed';
		shownRange = range;
		if (!quiet) phase = 'loading';
		load(rangeStart(Number(range), now ?? new Date(), timeZone)).then(
			(found) => {
				if (run !== latest) return;
				items = found;
				phase = 'done';
			},
			() => {
				if (run === latest && !quiet) phase = 'failed';
			}
		);
	});

	// Saves made elsewhere show up while the list is open: read again every little while, and when the tab comes back.
	$effect(() => {
		if (!every) return;
		const timer = setInterval(() => document.visibilityState === 'visible' && again++, every);
		const back = () => document.visibilityState === 'visible' && again++;
		document.addEventListener('visibilitychange', back);
		return () => {
			clearInterval(timer);
			document.removeEventListener('visibilitychange', back);
		};
	});
	const clock = (at: Date) => timeLabel(at.toISOString(), timeZone);

	const onTable = $derived(placedTest(placed));
	// A pill for each source that has something in this range, with how many.
	const counts = $derived(items.flatMap(feedSources).reduce((sums, source) => sums.set(source, (sums.get(source) ?? 0) + 1), new Map<FeedSource, number>()));
	const pills = $derived(FEED_SOURCES.filter((source) => counts.has(source.value)));
	const shown = $derived(items.filter((item) => feedSources(item).some((source) => !off.includes(source))));
	const groups = $derived(
		groupByDay(shown, now ?? new Date(), timeZone).map((day) => ({
			label: day.label,
			rows: day.items.map((item) => ({ block: item.block, note: timeLabel(item.at, timeZone), placed: onTable(item.block) }))
		}))
	);
	const toggle = (source: FeedSource, on: boolean) => (off = on ? off.filter((one) => one !== source) : [...off.filter((one) => one !== source), source]);
	const empty = $derived(phase === 'failed' ? 'The feed couldn’t be read.' : undefined);
</script>

<!--
	What was posted and saved lately, for a roundup: the site's posts and Casey's Are.na, Raindrop
	and Readwise as one list, a group for each day, newest first. The pills (a source's emoji and
	how many it has) switch sources off and on. It reads itself again every little while, so what is
	saved elsewhere turns up; Live asks for the sources to be synced about once a minute.
-->
<div class="block-feed">
	<div class="controls">
		<SegmentedPill segments={[...FEED_RANGES]} size="sm" label="How far back" value={range} onValueChange={(value) => (range = value as FeedRange)} />
		{#if pills.length > 1}
			<div class="pills" role="group" aria-label="Sources">
				{#each pills as source (source.value)}
					<ToggleChip bind:pressed={() => !off.includes(source.value), (on) => toggle(source.value, on)} title="{off.includes(source.value) ? 'Show' : 'Hide'} {source.label}">
						<span aria-hidden="true">{source.icon}</span><span class="visually-hidden">{source.label}</span><span class="pill-count">{counts.get(source.value)}</span>
					</ToggleChip>
				{/each}
			</div>
		{/if}
	</div>
	{#if paused.length}
		<p class="paused" role="status">Nothing new is coming in from {namesList(paused)} until {paused.length > 1 ? 'they’re' : 'it’s'} reconnected. <a href="/account/">Fix it in your account</a>.</p>
	{/if}
	{#if live}
		<div class="live" class:on={live.on}>
			<ToggleChip bind:pressed={() => live.on, (on) => live.set(on)} title={live.on ? 'Stop watching for new saves' : 'Watch for new saves while this table is open, checking about once a minute'}>
				<span class="dot" aria-hidden="true"></span>Live
			</ToggleChip>
			{#if live.on}
				<ToggleChip bind:pressed={() => live.add, (on) => (live.add = on)} title="Set each new save down on the table as it comes in">Add to table</ToggleChip>
				<p class="live-note" role="status">
					{#if live.found}{live.found} new since {clock(live.since!)}{:else if live.looked}Watching · checked {clock(live.looked)}{:else}Watching for new saves…{/if}
				</p>
			{/if}
		</div>
	{/if}
	{#if phase === 'loading' && !items.length}<p class="hint" role="status">Reading…</p>{/if}
	<BlockList {groups} {onadd} {ongoto} {empty} busy={phase === 'loading'} />
</div>

<style>
	.block-feed {
		display: flex;
		flex: 1;
		flex-direction: column;
		min-height: 0;
	}

	/* How far back and which sources, on one line where they fit. */
	.controls {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-2);
		margin: var(--space-2) 0 var(--space-1);
	}

	.pills {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-1);
	}

	.pills :global(.toggle-chip) {
		gap: var(--space-1);
		padding: 2px var(--space-2);
	}

	.pill-count {
		color: var(--text-muted);
		font-variant-numeric: tabular-nums;
	}

	.paused {
		margin: 0 0 var(--space-2);
		padding: var(--space-2) var(--space-3);
		border-left: 2px solid var(--border-strong);
		background: var(--surface-1);
		font-size: var(--fs-xs);
	}

	.paused a {
		color: inherit;
	}

	/* Live mode: a switch, and what it has found. */
	.live {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-1) var(--space-2);
		margin: 0 0 var(--space-1);
	}

	.live :global(.toggle-chip) {
		align-items: center;
		padding: 2px var(--space-2);
	}

	.dot {
		width: 0.5rem;
		height: 0.5rem;
		border-radius: 50%;
		background: var(--text-muted);
	}

	.live.on .dot {
		background: var(--color-live, #e5484d);
		animation: live-pulse 2s ease-in-out infinite;
	}

	@keyframes live-pulse {
		50% {
			opacity: 0.35;
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.live.on .dot {
			animation: none;
		}
	}

	.live-note {
		flex-basis: 100%;
		margin: 0;
		color: var(--text-muted);
		font-size: var(--fs-xs);
	}

	.hint {
		margin: var(--space-2) 0 0;
		color: var(--text-muted);
		font-size: var(--fs-xs);
	}
</style>
