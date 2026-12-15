<script lang="ts">
	import type { ActionData, PageData } from './$types';
	import { Button, Notice } from '$lib/components/ui';
	import Checkbox from '$lib/components/ui/Checkbox.svelte';
	import Icon from '$lib/components/ui/Icon.svelte';
	import SourceLogo from '$lib/components/SourceLogo.svelte';

	let { data, form }: { data: PageData; form: ActionData } = $props();
	const sites = $derived(data.app ? data.sources ?? [] : []);
	// Public saves start ticked, private ones never do.
	const start = () => data.sources ?? [];
	let pub = $state<Record<string, boolean>>(Object.fromEntries(start().map((site) => [site.source, site.publicCount > 0])));
	let priv = $state<Record<string, boolean>>(Object.fromEntries(start().map((site) => [site.source, false])));

	const n = (count: number) => count.toLocaleString('en-US');
	const plural = (count: number, one: string, many = `${one}s`) => `${n(count)} ${count === 1 ? one : many}`;
	const list = (names: string[]) => (names.length < 3 ? names.join(' and ') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);

	const withPublic = $derived(sites.filter((site) => site.publicCount > 0));
	const withPrivate = $derived(sites.filter((site) => site.privateCount > 0));
	const total = $derived(sites.reduce((sum, site) => sum + site.publicCount + site.privateCount, 0));
	const pubOn = $derived(withPublic.filter((site) => pub[site.source]));
	const privOn = $derived(withPrivate.filter((site) => priv[site.source]));
	const pubCount = $derived(pubOn.reduce((sum, site) => sum + site.publicCount, 0));
	const privCount = $derived(privOn.reduce((sum, site) => sum + site.privateCount, 0));
	const asksSave = $derived(!!data.app && !!data.save);
	let allowSave = $state(true);
	const nothing = $derived(sites.length > 0 && !pubOn.length && !privOn.length && !(asksSave && allowSave));

	function setAll(which: 'public' | 'private', on: boolean) {
		const target = which === 'public' ? pub : priv;
		for (const site of which === 'public' ? withPublic : withPrivate) target[site.source] = on;
	}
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

			{#if sites.length}
				<p class="lead">You have <strong>{plural(total, 'save')}</strong> from {plural(sites.length, 'site')}. Choose what {data.app.name} can read.</p>
				<div class="sites" role="group" aria-label="Sites {data.app.name} can read">
					<div class="row head">
						<span>Site</span>
						<span>Public</span>
						<span>Private</span>
					</div>
					<div class="row all">
						<span>Select all</span>
						<Checkbox checked={pubOn.length === withPublic.length && withPublic.length > 0} indeterminate={pubOn.length > 0 && pubOn.length < withPublic.length}
							disabled={!withPublic.length} onCheckedChange={(on) => setAll('public', on)} aria-label="All public saves">{n(withPublic.reduce((sum, site) => sum + site.publicCount, 0))}</Checkbox>
						{#if withPrivate.length}
							<Checkbox checked={privOn.length === withPrivate.length} indeterminate={privOn.length > 0 && privOn.length < withPrivate.length}
								onCheckedChange={(on) => setAll('private', on)} aria-label="All private saves">{n(withPrivate.reduce((sum, site) => sum + site.privateCount, 0))}</Checkbox>
						{:else}
							<span class="none">None</span>
						{/if}
					</div>
					{#each sites as site (site.source)}
						<div class="row">
							<span class="name"><SourceLogo source={site.source} /> {site.name}</span>
							{#if site.publicCount > 0}
								<Checkbox bind:checked={pub[site.source]} name="public" value={site.source} aria-label="{site.name}: {plural(site.publicCount, 'public save')}">{n(site.publicCount)}</Checkbox>
							{:else}
								<span class="none">—</span>
							{/if}
							{#if site.privateCount > 0}
								<Checkbox bind:checked={priv[site.source]} name="private" value={site.source} aria-label="{site.name}: {plural(site.privateCount, 'private save')}">{n(site.privateCount)}</Checkbox>
							{:else}
								<span class="none">—</span>
							{/if}
						</div>
					{/each}
				</div>
			{/if}

			{#if asksSave}
				<div class="save">
					<Checkbox bind:checked={allowSave} name="save" value="yes">
						Let it save links, text and files into its own private collection, <strong>“{data.app.name}”</strong>, and read them back
					</Checkbox>
				</div>
			{/if}

			<div class="can">
				<h2 class="yes"><span class="mark"><Icon name="check" size={14} /></span> It will be able to</h2>
				<ul>
					{#if !sites.length}
						<li>Read and search your <strong>public</strong> saves, with their text, tags and collections</li>
					{:else if nothing}
						<li>Nothing yet: tick a site above</li>
					{:else}
						{#if pubOn.length}<li>Read and search <strong>{plural(pubCount, 'public save')}</strong> from {list(pubOn.map((site) => site.name))}, with their text, tags and collections</li>{/if}
						{#if privOn.length}<li>Read <strong>{plural(privCount, 'private save')}</strong> from {list(privOn.map((site) => site.name))}</li>{/if}
					{/if}
					{#if asksSave && allowSave}<li>Save into “{data.app.name}”, and read what it saved there</li>{/if}
					<li>Find saves like one another, among those</li>
					<li>See which of those sites you’ve linked</li>
				</ul>
				<h2 class="no"><span class="mark"><Icon name="close" size={14} /></span> It won’t be able to</h2>
				<ul>
					<li>{asksSave && allowSave ? 'Change or delete anything outside its own collection' : 'Change, add or delete anything'}</li>
					<li>See your tables, calls or account details</li>
					{#if !privOn.length}<li>Read your private saves</li>{/if}
					{#if sites.length}<li>Read sites you didn’t tick, or sites you link later</li>{/if}
				</ul>
			</div>

			{#if privOn.length}
				<p class="warn">{data.app.name} will be able to read those private saves until you take its access away on your Developers page.</p>
			{/if}

			<div class="actions">
				<Button type="submit" name="decision" value="deny" variant="secondary">Not now</Button>
				<Button type="submit" name="decision" value="allow" variant="primary" disabled={nothing}>Allow</Button>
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

	.can h2 {
		display: flex;
		align-items: center;
		gap: var(--space-2);
	}

	.mark {
		display: inline-grid;
		place-items: center;
		width: 1.4em;
		height: 1.4em;
		border-radius: 50%;
		color: #fff;
	}

	.yes .mark {
		background: #1f8a4c;
	}

	.no .mark {
		background: #b3261e;
	}

	.name {
		display: inline-flex;
		align-items: center;
		gap: 0.45em;
	}

	.can ul {
		margin: 0 0 var(--space-3);
		padding-left: 1.2em;
	}

	.can ul:last-child {
		margin-bottom: 0;
	}

	.lead {
		font-size: var(--fs-sm);
	}

	.sites {
		display: grid;
		border: 1px solid var(--border-subtle);
		border-radius: var(--radius-lg, 12px);
		overflow: hidden;
	}

	.row {
		display: grid;
		grid-template-columns: 1fr 6.5rem 6.5rem;
		align-items: center;
		gap: var(--space-2);
		padding: var(--space-2) var(--space-4);
		border-top: 1px solid var(--border-subtle);
		font-variant-numeric: tabular-nums;
	}

	.row.head {
		border-top: 0;
		font-size: var(--fs-sm);
		text-transform: uppercase;
		letter-spacing: 0.04em;
		color: var(--text-muted);
	}

	.row.all {
		font-weight: 600;
	}

	.name {
		overflow-wrap: anywhere;
	}

	.none {
		color: var(--text-muted);
		padding-left: 0.25rem;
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
