<script lang="ts">
	import type { PageData } from './$types';
	import { Button, Notice } from '$lib/components/ui';

	let { data }: { data: PageData } = $props();

	const NAMES: Record<string, string> = { bluesky: 'Bluesky', mastodon: 'Mastodon', arena: 'Are.na', raindrop: 'Raindrop' };
	let phase = $state<'claiming' | 'done' | 'none' | 'failed'>('claiming');
	let problem = $state('');
	let items = $state<{ url: string; title: string }[]>([]);
	let from = $state<{ site: string | null; user: string | null; estimate: { items: number; dollars: number } | null }>({ site: null, user: null, estimate: null });

	$effect(() => {
		const kept = JSON.parse(sessionStorage.getItem('pile-try') ?? 'null') as { key?: string; site?: string | null; user?: string | null; estimate?: { items: number; dollars: number } | null } | null;
		if (!kept?.key) { phase = 'none'; return; }
		from = { site: kept.site ?? null, user: kept.user ?? null, estimate: kept.estimate ?? null };
		void (async () => {
			const response = await fetch('/api/account/claim', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json', 'x-csrf-token': data.csrf }, body: JSON.stringify({ key: kept.key }) });
			const answer = (await response.json().catch(() => ({}))) as { error?: string; items?: { url: string; title: string }[]; site?: string | null; username?: string | null };
			if (!response.ok) { phase = 'failed'; problem = answer.error ?? 'That didn’t work.'; return; }
			items = answer.items ?? [];
			from = { ...from, site: from.site ?? answer.site ?? null, user: from.user ?? answer.username ?? null };
			sessionStorage.removeItem('pile-try');
			phase = 'done';
		})();
	});

	const site = $derived(from.site ? NAMES[from.site] ?? from.site : null);
</script>

<svelte:head><title>Claim your key - Sandpile</title><meta name="robots" content="noindex" /></svelte:head>

<main class="claim">
	<p class="brand">⏳ Sandpile</p>
	{#if phase === 'claiming'}
		<h1>Claiming your key…</h1>
	{:else if phase === 'none'}
		<h1>Welcome{data.name ? `, ${data.name}` : ''}</h1>
		<p>There’s no starter key in this tab to claim, so there’s nothing to bring over. Link a site to start.</p>
		<Button variant="primary" href="/account/">Link a site</Button>
	{:else if phase === 'failed'}
		<h1>That key couldn’t be claimed</h1>
		<Notice tone="error">{problem}</Notice>
		<Button variant="primary" href="/account/">Link a site instead</Button>
	{:else}
		<h1>It’s yours{data.name ? `, ${data.name}` : ''}</h1>
		<p>Your starter key is linked to your account{items.length ? `, with the ${items.length === 1 ? 'save' : `${items.length} saves`} you tried` : ''}.</p>
		{#if items.length}
			<ul class="tried">{#each items as item (item.url)}<li><a href={item.url} rel="noopener noreferrer" target="_blank">{item.title}</a></li>{/each}</ul>
		{/if}
		<section class="next">
			<h2>Next: bring everything</h2>
			{#if site && from.estimate}
				<p>Link {site}{from.user ? ` as ${from.user}` : ''} and Sandpile processes all {from.estimate.items.toLocaleString('en-US')} of your saves there, for about ${from.estimate.dollars < 0.01 ? '0.01' : from.estimate.dollars.toFixed(2)}. You see the estimate again, and say yes, before anything runs.</p>
			{:else}
				<p>Link the sites you save to. Sandpile shows what it would cost before anything runs.</p>
			{/if}
			<p>Then cover the cost yourself, at cost, or accept a gift from someone who covers you. Either way the data is yours alone: the person paying sees totals, never your saves.</p>
			<div class="actions">
				<Button variant="primary" href="/account/?welcome=1">Link {site ?? 'a site'}</Button>
				<Button variant="quiet" href="/account/developers/">Make an API token</Button>
			</div>
		</section>
	{/if}
</main>

<style>
	.claim { max-width: 36rem; margin: 0 auto; padding: var(--space-7) var(--space-5); font-size: var(--fs-base); line-height: 1.55; display: grid; gap: var(--space-4); }
	.brand { margin: 0; font-weight: 600; }
	h1 { margin: 0; font-size: var(--fs-2xl); line-height: 1.2; }
	h2 { margin: 0; font-size: var(--fs-lg); }
	p { margin: 0; }
	.tried { margin: 0; padding-left: 1.2em; }
	.tried a { color: inherit; }
	.next { display: grid; gap: var(--space-3); padding: var(--space-4); border: 1px solid var(--accent); border-radius: var(--radius-lg, 12px); }
	.actions { display: flex; flex-wrap: wrap; gap: var(--space-2); }
</style>
