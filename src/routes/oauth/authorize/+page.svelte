<script lang="ts">
	import type { ActionData, PageData } from './$types';
	import { Button, Notice } from '$lib/components/ui';
	import Checkbox from '$lib/components/ui/Checkbox.svelte';

	let { data, form }: { data: PageData; form: ActionData } = $props();
	let allowPrivate = $state(false);
	const sources = $derived(data.app ? data.privateSources ?? [] : []);
</script>

<svelte:head>
	<title>{data.app ? `Let ${data.app.name} read your saves?` : 'Sign in with Sandpile'} - Sandpile</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<main class="consent">
	<p class="brand">⏳ Sandpile</p>
	{#if data.app}
		<h1>Let <span class="app">{data.app.name}</span> read your saves?</h1>
		<p class="who">
			You’re signed in as <strong>{data.person?.name || data.person?.handle}</strong>.
			{#if !data.app.firstParty}
				After you answer, you go back to <strong>{data.app.returnsTo}</strong>.
			{/if}
		</p>
		{#if !data.app.firstParty && data.app.registered}
			<p class="note">Sandpile hasn’t checked who made this app. It named itself “{data.app.name}”. Only say yes if you started this from an app you trust.</p>
		{/if}

		{#if form?.problem}<Notice tone="error">{form.problem}</Notice>{/if}

		<form method="POST">
			<input type="hidden" name="csrf" value={data.csrf} />
			<div class="can">
				<h2>It will be able to</h2>
				<ul>
					<li>Read and search your <strong>public</strong> saves, with their text, tags and collections</li>
					<li>Find saves like one another</li>
					<li>See which services you’ve linked</li>
				</ul>
				<h2>It won’t be able to</h2>
				<ul>
					<li>Change, add or delete anything</li>
					<li>See your tables, calls or account details</li>
					{#if !allowPrivate}<li>Read your private saves</li>{/if}
				</ul>
			</div>

			{#if sources.length}
				<div class="private">
					<Checkbox bind:checked={allowPrivate} name="private" value="yes">
						Also let it read my private saves from
						{sources.map((source) => `${source.name} (${source.count.toLocaleString('en-US')})`).join(', ')}
					</Checkbox>
					{#if allowPrivate}
						<p class="warn">{data.app.name} will be able to read those private saves until you take its access away on your Developers page. Private sources you add later aren’t included.</p>
					{/if}
				</div>
			{/if}

			<div class="actions">
				<Button type="submit" name="decision" value="deny" variant="secondary">Not now</Button>
				<Button type="submit" name="decision" value="allow" variant="primary">Allow</Button>
			</div>
		</form>
		<p class="small">You can take this access away any time on <a href="/account/developers/">Developers</a>.</p>
	{:else}
		<h1>Sign in with Sandpile</h1>
		<Notice tone="error">{data.problem}</Notice>
		<p class="small"><a href="/docs/">Sandpile’s docs</a> explain how apps sign in.</p>
	{/if}
</main>

<style>
	.consent {
		max-width: 30rem;
		margin: 0 auto;
		padding: var(--space-7) var(--space-5);
		font-size: var(--fs-base);
		line-height: 1.55;
		display: grid;
		gap: var(--space-4);
	}

	.brand {
		margin: 0;
		font-weight: 600;
	}

	h1 {
		margin: 0;
		font-size: var(--fs-2xl);
		line-height: 1.25;
	}

	h2 {
		margin: 0 0 var(--space-1);
		font-size: var(--fs-sm);
		text-transform: uppercase;
		letter-spacing: 0.04em;
		color: var(--text-muted);
	}

	.app {
		overflow-wrap: anywhere;
	}

	p {
		margin: 0;
	}

	.who,
	.small,
	.note {
		font-size: var(--fs-sm);
	}

	.note {
		border-left: 2px solid var(--border-strong);
		padding-left: var(--space-3);
	}

	form {
		display: grid;
		gap: var(--space-4);
	}

	.can {
		display: grid;
		gap: var(--space-1);
		padding: var(--space-4);
		border: 1px solid var(--border-subtle);
		border-radius: var(--radius-lg, 12px);
	}

	.can ul {
		margin: 0 0 var(--space-3);
		padding-left: 1.2em;
	}

	.can ul:last-child {
		margin-bottom: 0;
	}

	.private {
		display: grid;
		gap: var(--space-2);
	}

	.warn {
		font-size: var(--fs-sm);
		border-left: 2px solid var(--border-strong);
		padding-left: var(--space-3);
	}

	.actions {
		display: flex;
		justify-content: flex-end;
		gap: var(--space-2);
	}
</style>
