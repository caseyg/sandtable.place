<script lang="ts">
	import type { PageData } from './$types';
	import Nav from '$lib/components/Nav.svelte';
	import { Button, ConfirmDialog, Notice, Page, PageHeader, TextField } from '$lib/components/ui';
	import Checkbox from '$lib/components/ui/Checkbox.svelte';
	import Section from '$lib/components/ui/Section.svelte';
	import { sourceInfo } from '$lib/source-links';

	let { data }: { data: PageData } = $props();

	interface TokenView { id: string; name: string; hint: string; scopes: string[]; privateSources: string[]; publicSources?: string[] | null; created: string; lastUsed: string | null; uses: number }

	let tokens = $state<TokenView[]>([]);
	$effect(() => { tokens = data.tokens; });
	let name = $state('');
	let allowPrivate = $state(false);
	let made = $state<{ token: string; name: string } | null>(null);
	let problem = $state('');
	let busy = $state(false);
	let copied = $state(false);
	let revoking = $state<TokenView | null>(null);
	let revokeOpen = $state(false);

	interface AppView { clientId: string; name: string; privateSources: string[]; publicSources?: string[] | null; canSave?: boolean; allowed: string; lastUsed: string | null }
	let apps = $state<AppView[]>([]);
	$effect(() => { apps = data.apps; });
	let removing = $state<AppView | null>(null);
	let removeOpen = $state(false);

	async function removeApp() {
		const app = removing;
		if (!app) return;
		problem = '';
		const response = await fetch('/api/account/apps', { method: 'DELETE', credentials: 'same-origin', headers: { 'content-type': 'application/json', 'x-csrf-token': data.csrf }, body: JSON.stringify({ clientId: app.clientId }) });
		if (response.ok || response.status === 404) apps = apps.filter((one) => one.clientId !== app.clientId);
		else problem = 'That didn’t go through. Try again in a moment.';
	}

	const sourceName = (id: string) => data.privateSources.find((source) => source.source === id)?.name ?? sourceInfo(id)?.name ?? id;
	/** What a token or app can read, in a line. */
	function reach(given: { privateSources: string[]; publicSources?: string[] | null }): string {
		const pub = given.publicSources === undefined || given.publicSources === null ? 'Public saves' : given.publicSources.length ? `Public saves from ${given.publicSources.map(sourceName).join(', ')}` : '';
		const priv = given.privateSources.length ? `private saves from ${given.privateSources.map(sourceName).join(', ')}` : '';
		if (pub && priv) return `${pub}, and ${priv}`;
		if (priv) return priv[0].toUpperCase() + priv.slice(1);
		return pub ? `${pub} only` : 'Nothing';
	}
	const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : 'never');
	const shown = $derived(made?.token ?? 'pile_…');

	async function send(method: 'POST' | 'DELETE', body: unknown) {
		const response = await fetch('/api/account/tokens', { method, credentials: 'same-origin', headers: { 'content-type': 'application/json', 'x-csrf-token': data.csrf }, body: JSON.stringify(body) });
		const result = (await response.json().catch(() => ({}))) as { error?: string; token?: string; view?: TokenView };
		if (!response.ok) throw new Error(result.error || 'That didn’t go through. Try again in a moment.');
		return result;
	}

	async function make(event: SubmitEvent) {
		event.preventDefault();
		problem = '';
		busy = true;
		try {
			const result = await send('POST', { name, private: allowPrivate });
			if (!result.token || !result.view) throw new Error('That didn’t go through. Try again in a moment.');
			made = { token: result.token, name: result.view.name };
			tokens = [result.view, ...tokens];
			name = '';
			allowPrivate = false;
			copied = false;
		} catch (cause) {
			problem = (cause as Error).message;
		} finally {
			busy = false;
		}
	}

	async function revoke() {
		const token = revoking;
		if (!token) return;
		problem = '';
		try {
			await send('DELETE', { id: token.id });
			tokens = tokens.filter((one) => one.id !== token.id);
		} catch (cause) {
			problem = (cause as Error).message;
		}
	}

	async function copy() {
		if (!made) return;
		await navigator.clipboard.writeText(made.token).catch(() => {});
		copied = true;
	}
</script>

<svelte:head>
	<title>Developers - Sandpile</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<Nav />

<Page as="main">
	<PageHeader
		trail={[{ label: 'Sandtable', href: '/', icon: '⏳' }, { label: 'Account', href: '/account/' }, { label: 'Developers', href: '', current: true }]}
		title="Developers"
		description="Use your saves from your own code and agents with Sandpile’s API and MCP server. Make a token here, then send it with every request."
	/>
	<p class="credits-link"><a href="/account/credits">Credits</a>: what your starter key has left, buying more at cost, and gifts.</p>

	{#if problem}<Notice tone="error">{problem}</Notice>{/if}

	{#if made}
		<Notice role="status">
			<p><strong>Copy “{made.name}” now.</strong> It won’t be shown again.</p>
			<p class="token"><code>{made.token}</code></p>
			<Button onclick={copy}>{copied ? 'Copied' : 'Copy token'}</Button>
			<Button variant="quiet" onclick={() => (made = null)}>Done</Button>
		</Notice>
	{/if}

	<Section title="New token">
		<form class="new" onsubmit={make}>
			<TextField label="Name" hint="What will use it, so you can tell tokens apart." placeholder="Obsidian sync" bind:value={name} autocomplete="off" />
			<fieldset class="consent">
				<legend>What it can read</legend>
				<p>Every token can read your <strong>public</strong> saves: what you could already see on those services without signing in.</p>
				{#if data.privateSources.length}
					<Checkbox bind:checked={allowPrivate}>
						Also let this token read my private saves from
						{data.privateSources.map((source) => `${source.name} (${source.count.toLocaleString('en-US')})`).join(', ')}
					</Checkbox>
					{#if allowPrivate}
						<p class="warn">Anyone who has this token can read those private saves. Keep it secret, and revoke it here if it gets out. Private sources you add later aren’t included.</p>
					{/if}
				{:else}
					<p class="muted">You have no private saves, so there’s nothing more to allow.</p>
				{/if}
			</fieldset>
			<div class="actions"><Button type="submit" variant="primary" disabled={busy || !name.trim()}>Make token</Button></div>
		</form>
	</Section>

	<Section title="Your tokens">
		{#if tokens.length}
			<ul class="tokens">
				{#each tokens as token (token.id)}
					<li>
						<div>
							<strong>{token.name}</strong> <code class="muted">pile_…{token.hint}</code>
							<div class="muted small">
								{reach(token)}
								· made {day(token.created)} · last used {day(token.lastUsed)}{token.uses ? ` · ${token.uses.toLocaleString('en-US')} requests` : ''}
							</div>
						</div>
						<Button variant="quiet" onclick={() => { revoking = token; revokeOpen = true; }}>Revoke</Button>
					</li>
				{/each}
			</ul>
		{:else}
			<p class="muted">No tokens yet.</p>
		{/if}
	</Section>

	<Section title="Apps you let in">
		{#if apps.length}
			<ul class="tokens">
				{#each apps as app (app.clientId)}
					<li>
						<div>
							<strong>{app.name}</strong>
							<div class="muted small">
								{reach(app)}{app.canSave ? ' · saves into its own collection' : ''}
								· allowed {day(app.allowed)} · last used {day(app.lastUsed)}
							</div>
						</div>
						<Button variant="quiet" onclick={() => { removing = app; removeOpen = true; }}>Remove</Button>
					</li>
				{/each}
			</ul>
		{:else}
			<p class="muted">No apps yet. When an app or MCP client asks you to “Sign in with Sandpile” and you allow it, it shows here.</p>
		{/if}
	</Section>

	<Section title="Try it">
		<p>List your newest saves:</p>
		<pre><code>curl {data.origin}/v1/items \
  -H "Authorization: Bearer {shown}"</code></pre>
		<p>Search by meaning:</p>
		<pre><code>curl "{data.origin}/v1/search?q=calm+technology&mode=meaning" \
  -H "Authorization: Bearer {shown}"</code></pre>
		<p>Add the MCP server to Claude Code. It asks you to sign in with Sandpile, so no token is needed:</p>
		<pre><code>claude mcp add --transport http sandpile {data.origin}/mcp</code></pre>
		<p>Or with a token, for scripts and clients that can’t sign in:</p>
		<pre><code>claude mcp add --transport http sandpile {data.origin}/mcp \
  --header "Authorization: Bearer {shown}"</code></pre>
		<p class="muted">Every endpoint is described in <a href="/v1/openapi.json">/v1/openapi.json</a>: items, search, similar, collections and connections. Read-only for now.</p>
	</Section>
</Page>

<ConfirmDialog bind:open={removeOpen} title="Remove this app?" confirm="Remove" onconfirm={removeApp}>
	<p>“{removing?.name}” loses access to your saves at once. It can ask again, and you can say no.</p>
</ConfirmDialog>

<ConfirmDialog bind:open={revokeOpen} title="Revoke this token?" confirm="Revoke" onconfirm={revoke}>
	<p>Anything using “{revoking?.name}” stops working at once. This can’t be undone.</p>
</ConfirmDialog>

<style>
	.new {
		display: grid;
		gap: var(--space-3);
		max-width: 36rem;
	}

	.consent {
		border: 0;
		margin: 0;
		padding: 0;
		display: grid;
		gap: var(--space-2);
	}

	.consent legend {
		font-weight: 600;
		margin-bottom: var(--space-1);
	}

	.consent p {
		margin: 0;
	}

	.warn {
		font-size: var(--fs-sm);
		border-left: 2px solid var(--border-strong);
		padding-left: var(--space-3);
	}

	.token code {
		word-break: break-all;
		user-select: all;
	}

	.tokens {
		list-style: none;
		padding: 0;
		display: grid;
		gap: var(--space-3);
		max-width: 46rem;
	}

	.tokens li {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-3);
	}

	pre {
		overflow-x: auto;
		padding: var(--space-3);
		background: var(--surface-1);
		font-size: var(--fs-sm);
		max-width: 46rem;
	}

	.actions {
		display: flex;
		gap: var(--space-2);
	}

	.muted {
		color: var(--text-muted);
	}

	.small {
		font-size: var(--fs-sm);
	}
</style>
