<script lang="ts">
	import { clock, isLive, transcriptStatus, type TranscriptLine, type TranscriptState } from '$lib/transcript';

	interface Props {
		title: string;
		/** Everyone in it, as the block's details line says. */
		meta?: string;
		icon?: string;
		lines: TranscriptLine[];
		standing?: TranscriptState;
		/** Shows its title and details; the owner can hide them, as on any block. */
		details?: boolean;
	}

	let { title, meta = '', icon = '🎙️', lines, standing, details = true }: Props = $props();

	// The status says how long ago things were, so it is read again now and then while it is live.
	let now = $state(Date.now());
	$effect(() => {
		if (!standing || standing.state !== 'live') return;
		const tick = setInterval(() => (now = Date.now()), 5000);
		return () => clearInterval(tick);
	});
	const status = $derived(transcriptStatus(standing, lines, now));
	const live = $derived(isLive(standing, now));
	const arriving = $derived(live ? Object.entries(standing?.live ?? {}) : []);
	/** Only the latest passages fit; the rest are a double-click away. */
	const shown = $derived(lines.slice(-40));
</script>

<!-- A voice note or a call as one block: its status, who was in it, and its latest words, the newest at the bottom. -->
<article class="transcript" class:transcript--live={live} aria-label={title}>
	{#if details}
		<header>
			<span class="icon" aria-hidden="true">{icon}</span>
			<div class="heading">
				<h3>{title}</h3>
				{#if meta}<p class="people">{meta}</p>{/if}
			</div>
		</header>
	{/if}
	<p class="status status--{status.kind}" role="status" aria-live="polite"><span class="dot" aria-hidden="true"></span>{status.label}</p>
	<ol class="lines">
		{#each shown as line, index (index)}
			<li>
				<span class="at">{clock(line.at)}</span>
				{#if line.by}<span class="by">{line.by}</span>{/if}
				<span class="words">{line.text}</span>
			</li>
		{/each}
		{#each arriving as [by, words] (by)}
			<li class="arriving">
				<span class="at">…</span>
				<span class="by">{by}</span>
				<span class="words">{words}</span>
			</li>
		{/each}
		{#if !shown.length && !arriving.length}
			<li class="empty">{live ? (standing?.listening ? 'Words will appear here as they’re said.' : 'Turn on the microphone in the toolbar to write this down.') : 'Nothing was written down.'}</li>
		{/if}
	</ol>
	{#if lines.length > shown.length}
		<p class="more">{lines.length} passages · double-click to read them all</p>
	{/if}
</article>

<style>
	.transcript {
		box-sizing: border-box;
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		width: 100%;
		height: 100%;
		padding: var(--space-3);
		overflow: hidden;
		border: 2px solid var(--border-strong);
		border-radius: var(--radius-sm);
		background: var(--bg-primary);
		color: var(--text-primary);
		font-family: var(--font-sans);
		line-height: var(--lh-snug);
		text-align: left;
	}

	.transcript--live {
		border-color: var(--accent);
	}

	header {
		display: flex;
		gap: var(--space-2);
		align-items: flex-start;
	}

	.icon {
		font-size: var(--fs-lg);
		line-height: 1;
	}

	.heading {
		min-width: 0;
	}

	h3 {
		margin: 0;
		font-size: var(--fs-md);
		font-weight: var(--fw-semibold);
	}

	.people {
		margin: 0;
		font-size: var(--fs-xs);
		color: var(--text-secondary);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.status {
		display: inline-flex;
		align-self: flex-start;
		align-items: center;
		gap: var(--space-1);
		margin: 0;
		padding: 2px var(--space-2);
		border-radius: var(--radius-full);
		background: var(--surface-2);
		color: var(--text-secondary);
		font-size: var(--fs-xs);
		font-weight: var(--fw-medium);
	}

	.dot {
		width: 8px;
		height: 8px;
		border-radius: 50%;
		background: currentColor;
		opacity: 0.6;
	}

	/* Listening and hearing are red, as a recording is; tidying is the site's blue; a call nobody writes down is gray. */
	.status--listening,
	.status--hearing {
		color: white;
		background: #c4302b;
	}

	.status--listening .dot,
	.status--hearing .dot {
		opacity: 1;
		animation: pulse 1.4s ease-in-out infinite;
	}

	.status--tidying {
		color: white;
		background: var(--accent);
	}

	@keyframes pulse {
		50% {
			opacity: 0.3;
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.dot {
			animation: none !important;
		}
	}

	/* The newest words stay in sight at the bottom; older ones go off the top. */
	.lines {
		flex: 1;
		min-height: 0;
		display: flex;
		flex-direction: column;
		justify-content: flex-end;
		gap: var(--space-1);
		margin: 0;
		padding: 0;
		overflow: hidden;
		list-style: none;
		font-size: var(--fs-sm);
	}

	li {
		flex-shrink: 0;
	}

	.at {
		color: var(--text-muted);
		font-family: var(--font-mono);
		font-size: var(--fs-2xs);
		margin-right: var(--space-1);
	}

	.by {
		font-weight: var(--fw-semibold);
		margin-right: var(--space-1);
	}

	.arriving .words {
		color: var(--text-secondary);
		font-style: italic;
	}

	.empty {
		color: var(--text-muted);
		font-style: italic;
	}

	.more {
		margin: 0;
		font-size: var(--fs-2xs);
		color: var(--text-muted);
	}
</style>
