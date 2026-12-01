<script lang="ts">
	import { Button, Disclosure, TextField } from '$lib/components/ui';
	import type { SourceHookView } from '$lib/source-links';
	import { HOOK_EVENTS, READWISE_EVENTS } from '$lib/readwise-hook';

	interface Props {
		hook?: SourceHookView;
		/** Whether copying has been started: until then a delivery is noted, and nothing is copied. */
		indexing?: boolean;
		busy?: boolean;
		onmake: () => unknown;
		onoff: () => unknown;
		onsecret: (secret: string) => unknown;
		/** Asks for the latest state, while the panel is open: to see Readwise's test arrive. */
		onrefresh?: () => unknown;
		/** Supports bind:open. */
		open?: boolean;
		/** The site's own address, for the webhook's: the page's origin unless given (stories). */
		origin?: string;
	}

	let { hook, indexing = true, busy = false, onmake, onoff, onsecret, onrefresh, open = $bindable(false), origin }: Props = $props();

	const address = $derived(hook ? `${origin ?? (typeof location === 'undefined' ? 'https://sandtable.place' : location.origin)}/api/sources/readwise/hook/${hook.token}` : '');
	let copied = $state(false);
	let secret = $state('');
	let renewing = $state(false);
	let now = $state(Date.now());

	async function copy() {
		try {
			await navigator.clipboard.writeText(address);
			copied = true;
			setTimeout(() => (copied = false), 2000);
		} catch {
			copied = false;
		}
	}

	// While it is open, the time ticks and the state is asked for again, so Readwise's test shows up here when it lands.
	$effect(() => {
		if (!open) return;
		const timer = setInterval(() => {
			now = Date.now();
			if (hook) void onrefresh?.();
		}, 5000);
		return () => clearInterval(timer);
	});

	function ago(iso: string): string {
		const seconds = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
		if (seconds < 45) return 'just now';
		if (seconds < 3600) return `${Math.round(seconds / 60)} min ago`;
		if (seconds < 86_400) return `${Math.round(seconds / 3600)} h ago`;
		return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
	}
	const said = (event?: string) => (event ? READWISE_EVENTS[event] ?? 'an update' : 'Readwise’s test');
	const heard = $derived(
		!hook ? 'off' : hook.last ? `on, last heard ${ago(hook.last.at)} (${said(hook.last.event)})` : 'waiting for Readwise'
	);
</script>

<Disclosure bind:open>
	{#snippet summary()}Instant updates from Readwise: {heard}{/snippet}
	<div class="hook">
		{#if !hook}
			<p>
				Readwise can tell Sandtable the moment you save or highlight something, so it shows up in Live and in Add to table
				right away, instead of at the next check. You set it up once in Readwise, with an address only you are shown.
			</p>
			<div><Button variant="secondary" disabled={busy} onclick={onmake}>Make my webhook address</Button></div>
		{:else}
			<div class="address">
				<TextField label="Your webhook address" value={address} readonly mono selectOnFocus />
				<Button variant="secondary" onclick={copy}>{copied ? 'Copied' : 'Copy'}</Button>
			</div>
			<p class="muted small">Keep it to yourself: anything posted to it lands in your copy.</p>

			{#snippet setup()}
				<ol class="steps">
					<li>Open <a href="https://readwise.io/webhook" target="_blank" rel="noopener noreferrer">readwise.io/webhook</a> and press <strong>Create New Webhook</strong>.</li>
					<li>Name it <strong>Sandtable</strong>, and paste the address above into <strong>URL</strong>.</li>
					<li>
						Under <strong>Event Types</strong>, tick:
						<ul class="events">
							{#each HOOK_EVENTS as event (event.name)}
								<li><strong>{event.name}</strong>{#if event.why}<span class="muted">, {event.why}</span>{/if}</li>
							{/each}
						</ul>
					</li>
					<li>Press <strong>Test Endpoint</strong>. When it passes, this page says it heard Readwise’s test. Then press <strong>Create Webhook</strong>.</li>
				</ol>
			{/snippet}
			{#if hook.last}
				<details class="more"><summary>How it was set up in Readwise</summary>{@render setup()}</details>
			{:else}
				{@render setup()}
			{/if}

			<p class="status" class:heard={!!hook.last} role="status">
				{#if hook.last}
					Last heard from Readwise {ago(hook.last.at)}: {said(hook.last.event)}.{#if hook.count && hook.count > 1}&nbsp;<span class="muted">{hook.count.toLocaleString('en-US')} deliveries so far.</span>{/if}
				{:else}
					Nothing from Readwise yet. This updates by itself once you press Test Endpoint there.
				{/if}
			</p>
			{#if !indexing}<p class="muted small">Copying hasn’t been started, so for now deliveries are only noted here.</p>{/if}

			<details class="more">
				<summary>Check Readwise’s secret on every delivery{hook.hasSecret ? ' (on)' : ''}</summary>
				<p class="muted small">
					Once the webhook is made, Readwise shows it with a secret. Paste it here and anything that doesn’t carry it is turned away.
					Live checks still run every few seconds either way, so a missed delivery is caught.
				</p>
				<form class="secret" onsubmit={(event) => (event.preventDefault(), onsecret(secret.trim()), (secret = ''))}>
					<TextField label="Readwise’s secret" placeholder={hook.hasSecret ? 'Saved. Paste a new one to replace it.' : 'From the webhook’s page on Readwise'} type="password" mono bind:value={secret} autocomplete="off" />
					<Button type="submit" variant="secondary" size="sm" disabled={busy || !secret.trim()}>Save</Button>
					{#if hook.hasSecret}<Button variant="quiet" size="sm" disabled={busy} onclick={() => onsecret('')}>Stop checking</Button>{/if}
				</form>
			</details>

			<div class="actions">
				{#if renewing}
					<span class="small">A new address stops the old one at once; you’ll paste the new one into Readwise.</span>
					<Button variant="secondary" size="sm" disabled={busy} onclick={() => ((renewing = false), onmake())}>Make a new address</Button>
					<Button variant="quiet" size="sm" onclick={() => (renewing = false)}>Cancel</Button>
				{:else}
					<Button variant="quiet" size="sm" disabled={busy} onclick={() => (renewing = true)}>Make a new address</Button>
					<Button variant="quiet" size="sm" disabled={busy} onclick={onoff}>Turn off</Button>
				{/if}
			</div>
		{/if}
	</div>
</Disclosure>

<style>
	.hook {
		display: grid;
		gap: var(--space-3);
		min-width: 0;
		padding: var(--space-2) 0 0;
	}

	.hook p {
		margin: 0;
	}

	.address {
		display: flex;
		flex-wrap: wrap;
		align-items: end;
		gap: var(--space-2);
	}

	.address :global(.text-field),
	.secret :global(.text-field) {
		flex: 1 1 16rem;
		min-width: 0;
		margin: 0;
	}

	.steps {
		display: grid;
		gap: var(--space-2);
		margin: 0;
		padding-inline-start: 1.25rem;
	}

	.events {
		display: grid;
		gap: 2px;
		margin: var(--space-1) 0 0;
		padding-inline-start: 1rem;
		font-size: var(--fs-sm);
	}

	.status {
		padding: var(--space-2) var(--space-3);
		border-left: 2px solid var(--border);
		background: var(--surface-sunken);
		font-size: var(--fs-sm);
	}

	.status.heard {
		border-left-color: var(--text-primary);
	}

	.more summary {
		cursor: pointer;
		font-size: var(--fs-sm);
	}

	.more[open] {
		display: grid;
		gap: var(--space-2);
	}

	.secret {
		display: flex;
		flex-wrap: wrap;
		align-items: end;
		gap: var(--space-2);
	}

	.actions {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-2);
	}

	.muted {
		color: var(--text-muted);
	}

	.small {
		font-size: var(--fs-sm);
	}
</style>
