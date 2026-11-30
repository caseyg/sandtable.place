<script lang="ts">
	import { chatAgo, chatHref, type ChatThreadSummary } from '$lib/chat';
	import { Avatar, Count, Icon } from '$lib/components/ui';

	interface Props {
		threads: ChatThreadSummary[];
		now?: number;
		/** Open a chat in place instead of following its link, as the site-wide chat does. */
		onselect?: (id: string) => void;
		/** The chat that's open, marked as current. */
		current?: string;
		/** One line per chat: title and when it last moved, no people or counts. */
		compact?: boolean;
		/** Chats to do with where the list is opened, such as the ones that changed the table beside it: set apart at the top, and left out of the rest. */
		here?: ChatThreadSummary[];
		/** What sets them apart, such as “This table”. */
		hereLabel?: string;
	}

	let { threads, now = Date.now(), onselect, current, compact = false, here = [], hereLabel = 'Here' }: Props = $props();

	const rest = $derived(here.length ? threads.filter((thread) => !here.some((one) => one.id === thread.id)) : threads);

	function select(event: MouseEvent, id: string) {
		if (!onselect || event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
		event.preventDefault();
		onselect(id);
	}

	const ago = (at: number) => chatAgo(at, now);
</script>

<!-- Chat threads, most recently active first: title, who's in it, and when it last moved. -->
{#snippet list(chats: ChatThreadSummary[])}
	<ul class="chat-thread-list" class:compact>
		{#each chats as thread (thread.id)}
			<li>
				<a href={chatHref(thread.id)} aria-current={thread.id === current ? 'true' : undefined} onclick={(event) => select(event, thread.id)}>
					<span class="title">{#if thread.voice}<span class="kind" role="img" aria-label="Voice note"><Icon name="mic" size={14} /></span>{/if}<span class="words">{thread.title}</span></span>
					<span class="meta">
						{#if !compact}
							<span class="people" aria-label="{thread.participants?.length ?? 0} people">
								{#each (thread.participants ?? []).slice(0, 4) as person (person.id)}<Avatar src={person.photo} name={person.name} size="sm" />{/each}
							</span>
							<Count value={thread.messageCount} label="{thread.messageCount} messages" />
						{/if}
						<time datetime={new Date(thread.updatedAt).toISOString()}>{ago(thread.updatedAt)}</time>
					</span>
				</a>
			</li>
		{/each}
	</ul>
{/snippet}

{#if here.length}
	<section class="here" aria-label={hereLabel}>
		<h3>{hereLabel}</h3>
		{@render list(here)}
	</section>
{/if}
{#if rest.length}
	{@render list(rest)}
{:else if !here.length}
	<p class="empty">No chats yet.</p>
{/if}

<style>
	.chat-thread-list {
		margin: 0;
		padding: 0;
		list-style: none;
	}

	li + li {
		border-top: 1px solid var(--border-subtle);
	}

	a {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-2) var(--space-4);
		padding: var(--space-3) 0;
		color: inherit;
		text-decoration: none;
	}

	a:hover .title {
		text-decoration: underline;
		text-underline-offset: var(--underline-offset);
	}

	.title {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		min-width: 0;
		font-weight: var(--fw-medium);
	}

	.kind {
		display: inline-flex;
		flex-shrink: 0;
		color: var(--text-muted);
	}

	.words {
		min-width: 0;
	}

	/* The chats to do with this place, set apart in gray: blue stays the navigation's. */
	.here {
		margin-bottom: var(--space-3);
		padding: var(--space-2) var(--space-3);
		border-radius: var(--radius-md);
		background: var(--surface-sunken);
	}

	.here h3 {
		margin: 0;
		padding-bottom: var(--space-1);
		color: var(--text-muted);
		font-size: var(--fs-xs);
		font-weight: var(--fw-regular);
	}

	.meta {
		display: inline-flex;
		align-items: center;
		gap: var(--space-2);
		color: var(--text-muted);
		font-size: var(--fs-xs);
	}

	.people {
		display: inline-flex;
	}

	.people :global(.avatar) {
		width: 1.4rem;
		height: 1.4rem;
		margin-left: -0.35rem;
		border: 2px solid var(--bg-primary);
		font-size: 0.65rem;
	}

	.people :global(.avatar:first-child) {
		margin-left: 0;
	}

	.empty {
		color: var(--text-muted);
	}

	.compact a {
		flex-wrap: nowrap;
		padding: var(--space-2) 0;
		font-size: var(--fs-sm);
	}

	.compact .words {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.compact .meta {
		flex-shrink: 0;
	}

	a[aria-current] .title {
		font-weight: var(--fw-semibold);
	}
</style>
