<script lang="ts">
	import type { PageData } from './$types';
	import { onMount } from 'svelte';
	import { Button, Notice } from '$lib/components/ui';

	let { data }: { data: PageData } = $props();

	const NAMES: Record<string, string> = { bluesky: 'Bluesky', mastodon: 'Mastodon', arena: 'Are.na', raindrop: 'Raindrop' };
	interface Kept { key?: string; site?: string | null; user?: string | null; estimate?: { items: number; dollars: number } | null; title?: string; screenshot?: string | null; expires?: string | null }

	let phase = $state<'loading' | 'sign-in' | 'claiming' | 'done' | 'none' | 'failed'>('loading');
	let problem = $state('');
	let kept = $state<Kept>({});
	let items = $state<{ url: string; title: string }[]>([]);
	let remaining = $state(0);
	let copied = $state(false);

	onMount(() => {
		// A claim link carries the key after #key= (the API and `pile try` give one); otherwise it's the one kept on /start.
		const fromLink = new URLSearchParams(location.hash.slice(1)).get('key');
		const stored = JSON.parse(localStorage.getItem('pile-try') ?? 'null') as Kept | null;
		kept = fromLink ? { ...(stored?.key === fromLink ? stored : {}), key: fromLink } : (stored ?? {});
		if (fromLink) {
			localStorage.setItem('pile-try', JSON.stringify(kept));
			history.replaceState(null, '', location.pathname);
		}
		if (!kept.key) { phase = 'none'; return; }
		if (!data.signedIn) { phase = 'sign-in'; return; }
		void claim();
	});

	async function claim() {
		phase = 'claiming';
		const response = await fetch('/api/account/claim', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json', 'x-csrf-token': data.csrf }, body: JSON.stringify({ key: kept.key }) });
		const answer = (await response.json().catch(() => ({}))) as { error?: string; items?: { url: string; title: string }[]; site?: string | null; username?: string | null; remaining?: number };
		if (!response.ok) { phase = 'failed'; problem = answer.error ?? 'That didn’t work.'; return; }
		items = answer.items ?? [];
		remaining = answer.remaining ?? 0;
		kept = { ...kept, site: kept.site ?? answer.site ?? null, user: kept.user ?? answer.username ?? null };
		localStorage.removeItem('pile-try');
		phase = 'done';
	}

	async function copyKey() {
		await navigator.clipboard.writeText(kept.key ?? '').catch(() => {});
		copied = true;
	}

	const masked = (value = '') => `${value.slice(0, 9)}…${value.slice(-4)}`;
	const site = $derived(kept.site ? NAMES[kept.site] ?? kept.site : null);
	const dollars = (value: number) => (value < 0.01 ? '0.01' : value.toFixed(2));
	const who = $derived(data.name || data.email);
</script>

<svelte:head><title>Claim your key - Sandpile</title><meta name="robots" content="noindex" /></svelte:head>

<main class="claim">
	<a class="brand" href="/pile">⏳ Sandpile</a>

	{#if phase === 'none'}
		<h1>Nothing to claim here</h1>
		<p>There’s no starter key on this device. Try Sandpile on something you’ve saved to get one, or link a site straight away.</p>
		<div class="actions"><Button variant="primary" href="/start">Try it</Button><Button variant="quiet" href="/account/">Link a site</Button></div>
	{:else if phase === 'failed'}
		<h1>That key couldn’t be claimed</h1>
		<Notice tone="error">{problem}</Notice>
		<p class="muted">An unclaimed key lasts a day, and only one account can claim it.</p>
		<div class="actions"><Button variant="primary" href="/start">Get a new one</Button><Button variant="quiet" href="/account/">Link a site instead</Button></div>
	{:else}
		<h1>{phase === 'done' ? 'Your key is claimed' : 'Claim your key'}</h1>
		<article class="card">
			{#if kept.screenshot}<img class="shot" src={kept.screenshot} alt="" />{/if}
			<div class="body">
				<p class="token"><code title={kept.key}>{masked(kept.key)}</code>{#if phase === 'done'}<Button size="sm" onclick={copyKey}>{copied ? 'Copied' : 'Copy key'}</Button>{/if}</p>
				{#if kept.title}<p class="muted small">Tried on {kept.title}</p>{/if}
			</div>
		</article>

		<ol class="steps">
			<li class:done={phase !== 'sign-in'}>
				<span class="mark" aria-hidden="true">{phase !== 'sign-in' ? '✓' : '1'}</span>
				<div>
					<p><strong>{phase === 'sign-in' ? 'Sign in' : `Signed in${who ? ` as ${who}` : ''}`}</strong></p>
					{#if phase === 'sign-in'}
						<p class="muted small">With your email or a site you already use. The key waits on this device.</p>
						<Button variant="primary" href="/signin?return=/start/claim">Sign in to claim</Button>
					{/if}
				</div>
			</li>
			<li class:done={phase === 'done'} class:off={phase === 'sign-in'}>
				<span class="mark" aria-hidden="true">{phase === 'done' ? '✓' : '2'}</span>
				<div>
					<p><strong>{phase === 'done' ? 'Key claimed' : phase === 'claiming' ? 'Claiming…' : 'Claim the key'}</strong></p>
					<p class="muted small">{phase === 'done' ? `The same key, now on your account: it reads your public saves at /v1, and has ${remaining} requests left to process links.` : 'The key stays the same. Nothing to copy again.'}{#if phase === 'done'}{' '}<a href="/account/credits">Add credits</a> to the same key any time.{/if}</p>
				</div>
			</li>
			<li class:off={phase !== 'done'}>
				<span class="mark" aria-hidden="true">3</span>
				<div>
					<p><strong>Bring everything</strong></p>
					{#if site && kept.estimate}
						<p class="muted small">Link {site}{kept.user ? ` as ${kept.user}` : ''} and Sandpile processes all {kept.estimate.items.toLocaleString('en-US')} of your saves there, for about ${dollars(kept.estimate.dollars)}. You see the estimate again, and say yes, before anything runs.</p>
					{:else}
						<p class="muted small">Link the sites you save to. You see what it would cost before anything runs.</p>
					{/if}
					{#if phase === 'done'}
						<div class="actions"><Button variant="primary" href="/account/?welcome=1">Link {site ?? 'a site'}</Button><Button variant="quiet" href="/docs">Use the key</Button></div>
					{/if}
				</div>
			</li>
		</ol>
		{#if phase === 'done' && items.length > 1}<p class="muted small">Tried with this key: {items.map((item) => item.title).join(', ')}.</p>{/if}
		<p class="fine muted small">Pay for what you use, at cost, or accept a gift from someone who covers you; they see totals, never your saves.</p>
	{/if}
</main>

<style>
	.claim { max-width: 34rem; margin: 0 auto; padding: var(--space-7) var(--space-5); font-size: var(--fs-base); line-height: 1.55; display: grid; gap: var(--space-4); }
	.brand { margin: 0; font-weight: 600; color: inherit; text-decoration: none; }
	h1 { margin: 0; font-size: var(--fs-2xl); line-height: 1.2; }
	p { margin: 0; }
	.muted { color: var(--text-muted); }
	.small { font-size: var(--fs-sm); }
	.card { border: 1px solid var(--border-strong); border-radius: var(--radius-lg, 12px); overflow: hidden; }
	.shot { display: block; width: 100%; max-height: 12rem; object-fit: cover; object-position: top; border-bottom: 1px solid var(--border-subtle); }
	.body { padding: var(--space-3) var(--space-4); display: grid; gap: var(--space-1); }
	.token { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--space-2); }
	.token code { font-size: var(--fs-md); }
	.steps { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--space-4); }
	.steps li { display: grid; grid-template-columns: 1.75rem minmax(0, 1fr); gap: var(--space-3); align-items: start; }
	.steps li > div { display: grid; gap: var(--space-2); justify-items: start; }
	.steps li.off { opacity: 0.55; }
	.mark { display: grid; place-items: center; width: 1.75rem; height: 1.75rem; border-radius: 50%; border: 1px solid currentColor; font-size: var(--fs-sm); }
	.done .mark { background: var(--accent); border-color: var(--accent); color: white; }
	.actions { display: flex; flex-wrap: wrap; gap: var(--space-2); }
	.fine { border-top: 1px solid var(--border-subtle); padding-top: var(--space-3); }
</style>
