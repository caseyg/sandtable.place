<script lang="ts">
	import SidePanel from '../ui/SidePanel.svelte';
	import Button from '../ui/Button.svelte';
	import TextField from '../ui/TextField.svelte';
	import Checkbox from '../ui/Checkbox.svelte';
	import { clock, findLines, transcriptMarkdown, transcriptStatus, type SummaryAnswer, type TranscriptLine, type TranscriptState } from '$lib/transcript';

	interface Props {
		title: string;
		lines: TranscriptLine[];
		standing?: TranscriptState;
		/** Passages set down beside the transcript as quotes; left out where the table can't be changed. */
		onquotes?: (lines: TranscriptLine[]) => void;
		/** A model's summary of it, when voice notes are on for this table; resolves with what it made, or throws why not. */
		summarize?: () => Promise<SummaryAnswer>;
		/** Sets the summary down beside the transcript. */
		onsummary?: (markdown: string) => void;
		onclose: () => void;
	}

	let { title, lines, standing, onquotes, summarize, onsummary, onclose }: Props = $props();

	let query = $state('');
	/** Chosen passages, by their words and place, so a correction arriving meanwhile doesn't lose the choice. */
	let chosen = $state<Set<number>>(new Set());
	let summary = $state<{ busy: boolean; error?: string; done?: string }>({ busy: false });
	let copied = $state(false);
	/** Counts the times the choice was set from here (pulled out, or suggested), so the boxes are drawn afresh. */
	let reset = $state(0);

	const shown = $derived(findLines(lines, query));
	const status = $derived(transcriptStatus(standing, lines));
	const picked = $derived([...chosen].filter((place) => place < lines.length).sort((a, b) => a - b));

	function toggle(place: number, on: boolean) {
		const next = new Set(chosen);
		if (on) next.add(place);
		else next.delete(place);
		chosen = next;
	}

	function pull() {
		if (!picked.length) return;
		onquotes?.(picked.map((place) => lines[place]));
		chosen = new Set();
		reset++;
	}

	async function summarizeIt() {
		if (!summarize || summary.busy) return;
		summary = { busy: true };
		try {
			const answer = await summarize();
			onsummary?.(answer.markdown);
			// The passages the model thought most worth keeping are chosen, to be pulled out or not.
			const suggested = new Set(chosen);
			for (const words of answer.quotes) {
				const place = lines.findIndex((line) => line.text === words);
				if (place >= 0) suggested.add(place);
			}
			chosen = suggested;
			reset++;
			summary = { busy: false, done: answer.quotes.length ? 'Summary added beside it. The passages most worth quoting are ticked below.' : 'Summary added beside it.' };
		} catch (error) {
			summary = { busy: false, error: (error as Error)?.message || 'The summary couldn’t be made just now.' };
		}
	}

	async function copy() {
		try {
			await navigator.clipboard.writeText(transcriptMarkdown(title, lines));
			copied = true;
			setTimeout(() => (copied = false), 1600);
		} catch {
			copied = false;
		}
	}
</script>

<!-- A transcript opened beside the table: every passage, a search through them, and ways to take it apart. -->
<SidePanel class="transcript-panel" label="Transcript" compact {onclose}>
	{#snippet header()}<strong>{title}</strong>{/snippet}
	<p class="status status--{status.kind}" role="status">{status.label}{standing?.people?.length ? ` · ${standing.people.join(', ')}` : ''}</p>
	<TextField label="Search this transcript" hideLabel placeholder="Search this transcript" type="search" bind:value={query} />
	{#if !lines.length}
		<p class="empty">Nothing has been written down yet.</p>
	{:else if !shown.length}
		<p class="empty">No passage says “{query}”.</p>
	{:else}
		<ol class="lines" aria-label="Passages">
			{#each shown as place (place)}
				{@const line = lines[place]}
				<li class:chosen={chosen.has(place)}>
					{#if onquotes}
						{#key reset}<Checkbox checked={chosen.has(place)} onCheckedChange={(on) => toggle(place, on)} aria-label="Pull out this passage" />{/key}
					{/if}
					<div>
						<span class="at">{clock(line.at)}</span>
						{#if line.by}<span class="by">{line.by}</span>{/if}
						<p>{line.text}</p>
					</div>
				</li>
			{/each}
		</ol>
	{/if}
	{#if summary.error}<p class="note note--error" role="alert">{summary.error}</p>{/if}
	{#if summary.done}<p class="note" role="status">{summary.done}</p>{/if}
	{#snippet footer()}
		<div class="actions">
			{#if onquotes}
				<Button variant="primary" size="sm" disabled={!picked.length} onclick={pull}>{picked.length > 1 ? `Pull out ${picked.length} quotes` : 'Pull out quote'}</Button>
			{/if}
			{#if summarize && onsummary}
				<Button size="sm" disabled={summary.busy || !lines.length} onclick={summarizeIt}>{summary.busy ? 'Summarizing…' : 'Summarize'}</Button>
			{/if}
			<Button variant="quiet" size="sm" disabled={!lines.length} onclick={copy}>{copied ? 'Copied' : 'Copy as Markdown'}</Button>
		</div>
	{/snippet}
</SidePanel>

<style>
	:global(.transcript-panel) {
		--side-panel-width: 26rem;
	}

	.status {
		margin: 0 0 var(--space-2);
		font-size: var(--fs-xs);
		color: var(--text-secondary);
	}

	.status--listening,
	.status--hearing {
		color: white;
		font-weight: var(--fw-semibold);
	}

	.lines {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
		margin: var(--space-3) 0 0;
		padding: 0;
		list-style: none;
	}

	li {
		display: flex;
		gap: var(--space-2);
		align-items: flex-start;
		padding: var(--space-1) var(--space-2);
		border-radius: var(--radius-sm);
	}

	li.chosen {
		background: color-mix(in srgb, var(--accent) 10%, transparent);
	}

	li p {
		margin: 0;
		font-size: var(--fs-sm);
		line-height: var(--lh-normal);
	}

	.at {
		color: var(--text-muted);
		font-family: var(--font-mono);
		font-size: var(--fs-2xs);
		margin-right: var(--space-1);
	}

	.by {
		font-size: var(--fs-xs);
		font-weight: var(--fw-semibold);
	}

	.empty,
	.note {
		margin: var(--space-3) 0 0;
		font-size: var(--fs-sm);
		color: var(--text-secondary);
	}

	.note--error {
		color: white;
		font-weight: var(--fw-semibold);
	}

	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2);
	}
</style>
