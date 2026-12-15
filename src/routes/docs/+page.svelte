<script lang="ts">
	import type { PageData } from './$types';
	import Nav from '$lib/components/Nav.svelte';
	import { Button } from '$lib/components/ui';

	let { data }: { data: PageData } = $props();

	interface Param { name: string; in: 'query' | 'path'; required?: boolean; description?: string; schema?: { type?: string; enum?: string[] } }
	/** Splits text on `backticks` so code reads as code, with no HTML injected. */
	function spans(text: string): { code: boolean; text: string }[] {
		return text.split('`').map((part, index) => ({ code: index % 2 === 1, text: part }));
	}

	interface Operation { operationId: string; summary: string; description?: string; parameters?: Param[] }

	const spec = $derived(data.spec);
	const endpoints = $derived(
		Object.entries(spec.paths).map(([path, methods]) => ({ path, op: (methods as { get: Operation }).get }))
	);

	/** The token, kept for this tab only, so the playground can send it. */
	let token = $state('');
	$effect(() => { token = sessionStorage.getItem('pile-token') ?? ''; });
	$effect(() => { if (token) sessionStorage.setItem('pile-token', token); else sessionStorage.removeItem('pile-token'); });

	/** What has been typed into each endpoint's parameters, and its last answer. */
	let values = $state<Record<string, Record<string, string>>>({});
	let answers = $state<Record<string, { status: number; ms: number; body: string } | { error: string }>>({});
	let sending = $state<string | null>(null);

	const valueOf = (id: string, name: string) => values[id]?.[name] ?? '';
	function setValue(id: string, name: string, value: string) {
		values[id] = { ...(values[id] ?? {}), [name]: value };
	}

	function requestPath(path: string, op: Operation, filled = true): string {
		let out = path;
		const query = new URLSearchParams();
		for (const param of op.parameters ?? []) {
			const value = filled ? valueOf(op.operationId, param.name).trim() : '';
			if (param.in === 'path') out = out.replace(`{${param.name}}`, value ? encodeURIComponent(value) : `{${param.name}}`);
			else if (value) query.set(param.name, value);
		}
		const rest = query.toString();
		return rest ? `${out}?${rest}` : out;
	}

	const curl = (path: string, op: Operation) => `curl "${spec.servers[0].url}${requestPath(path, op)}" \\\n  -H "Authorization: Bearer ${token ? token.slice(0, 9) + '…' : 'pile_…'}"`;

	async function send(path: string, op: Operation) {
		sending = op.operationId;
		const started = performance.now();
		try {
			// With no token, a signed-in person tries it as themselves (public saves only), by their session.
			const response = token.trim()
				? await fetch(requestPath(path, op), { headers: { authorization: `Bearer ${token.trim()}` }, credentials: 'omit' })
				: await fetch(requestPath(path, op), { credentials: 'same-origin' });
			const text = await response.text();
			let body = text;
			try { body = JSON.stringify(JSON.parse(text), null, 2); } catch { /* not JSON */ }
			answers[op.operationId] = { status: response.status, ms: Math.round(performance.now() - started), body };
		} catch (cause) {
			answers[op.operationId] = { error: (cause as Error).message };
		} finally {
			sending = null;
		}
	}

	const anchor = (op: Operation) => op.operationId.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
</script>

<svelte:head>
	<title>API docs - Sandpile</title>
	<meta name="description" content={spec.info.description} />
</svelte:head>

<Nav />

<div class="docs">
	<nav class="toc" aria-label="Contents">
		<p class="brand">Sandpile API</p>
		<a href="#start">Getting started</a>
		<a href="#errors">Errors</a>
		<a href="#pagination">Pagination</a>
		<a href="#mcp">MCP</a>
		<p class="group">Endpoints</p>
		{#each endpoints as { op } (op.operationId)}
			<a href="#{anchor(op)}">{op.summary}</a>
		{/each}
		<a class="spec" href="/v1/openapi.json">openapi.json</a>
	</nav>

	<main>
		<section id="start" class="row">
			<div class="text">
				<h1>Sandpile API</h1>
				<p class="version">Version {spec.info.version} · read-only</p>
				<p>{#each spans(spec.info.description) as part}{#if part.code}<code>{part.text}</code>{:else}{part.text}{/if}{/each}</p>
				<h2>Authentication</h2>
				<p>Send a personal token with every request as <code>Authorization: Bearer pile_…</code>. {#if data.signedIn}<a href="/account/developers/">Make a token</a>.{:else}<a href="/signin?return=/account/developers/">Sign in</a> to make one.{/if}</p>
				<p>A token reads your public saves. It reads private ones only from the sources you agreed to when you made it.</p>
			</div>
			<div class="side">
				<label class="token">
					<span>{data.signedIn ? 'You’re signed in, so every example below runs on your own public saves.' : 'Sign in to try every example on your own saves, or paste a token.'}</span>
					<input type="password" placeholder={data.signedIn ? 'Or paste a token to try it as that token' : 'pile_…'} autocomplete="off" spellcheck="false" bind:value={token} />
					<small>A pasted token is kept in this tab only.</small>
				</label>
				<pre><code>curl {spec.servers[0].url}/v1/items \
  -H "Authorization: Bearer pile_…"</code></pre>
			</div>
		</section>

		<section id="errors" class="row">
			<div class="text">
				<h2>Errors</h2>
				<p>A failed request answers a <code>4xx</code> or <code>5xx</code> status and an <code>error</code> with a <code>type</code>, a short <code>code</code> to match on, a <code>message</code> for people, and the <code>param</code> at fault when there is one.</p>
			</div>
			<div class="side">
				<pre><code>{JSON.stringify({ error: { type: 'invalid_request_error', code: 'parameter_invalid', message: '`limit` must be a whole number from 1 to 100.', param: 'limit' } }, null, 2)}</code></pre>
			</div>
		</section>

		<section id="pagination" class="row">
			<div class="text">
				<h2>Pagination</h2>
				<p>Lists answer <code>{'{ object: "list", data, has_more, next_cursor, total }'}</code>. While <code>has_more</code> is true, send <code>next_cursor</code> back as <code>cursor</code> for the next page.</p>
			</div>
			<div class="side"><pre><code>curl "{spec.servers[0].url}/v1/items?limit=50&cursor=…"</code></pre></div>
		</section>

		<section id="mcp" class="row">
			<div class="text">
				<h2>MCP</h2>
				<p>The same reads, as tools for agents: <code>search</code>, <code>get_item</code>, <code>similar</code>, <code>list_collections</code> and <code>list_connections</code>. The server is at <code>/mcp</code> and takes the same token.</p>
			</div>
			<div class="side"><pre><code>claude mcp add --transport http sandpile {spec.servers[0].url}/mcp \
  --header "Authorization: Bearer pile_…"</code></pre></div>
		</section>

		{#each endpoints as { path, op } (op.operationId)}
			<section id={anchor(op)} class="row endpoint">
				<div class="text">
					<h2>{op.summary}</h2>
					<p class="route"><span class="method">GET</span> <code>{path}</code></p>
					{#if op.description}<p>{#each spans(op.description) as part}{#if part.code}<code>{part.text}</code>{:else}{part.text}{/if}{/each}</p>{/if}
					{#if op.parameters?.length}
						<h3>Parameters</h3>
						<dl class="params">
							{#each op.parameters as param (param.name)}
								<dt>
									<code>{param.name}</code>
									<span class="muted">{param.schema?.type ?? 'string'}{param.in === 'path' ? ', in the path' : ''}</span>
									{#if param.required || param.in === 'path'}<span class="required">required</span>{/if}
								</dt>
								<dd>
									<span>{#each spans(param.description ?? '') as part}{#if part.code}<code>{part.text}</code>{:else}{part.text}{/if}{/each}</span>
									<input aria-label="{param.name} for {op.summary}" placeholder={param.schema?.enum ? param.schema.enum.join(' | ') : param.name} value={valueOf(op.operationId, param.name)} oninput={(event) => setValue(op.operationId, param.name, event.currentTarget.value)} />
								</dd>
							{/each}
						</dl>
					{/if}
				</div>
				<div class="side">
					<pre><code>{curl(path, op)}</code></pre>
					<div class="try">
						<Button variant="primary" disabled={(!token.trim() && !data.signedIn) || sending === op.operationId} onclick={() => send(path, op)}>{sending === op.operationId ? 'Sending…' : 'Send request'}</Button>
						{#if !token.trim()}<span class="muted small">{data.signedIn ? 'Runs on your own public saves.' : 'Sign in or paste a token to try it.'}</span>{/if}
					</div>
					{#if answers[op.operationId]}
						{@const answer = answers[op.operationId]}
						{#if 'error' in answer}
							<p class="bad">{answer.error}</p>
						{:else}
							<p class="status" class:bad={answer.status >= 400}>{answer.status} · {answer.ms} ms</p>
							<pre class="response"><code>{answer.body}</code></pre>
						{/if}
					{/if}
				</div>
			</section>
		{/each}
	</main>
</div>

<style>
	.docs {
		display: grid;
		grid-template-columns: 13rem minmax(0, 1fr);
		gap: var(--space-6);
		max-width: 84rem;
		margin: 0 auto;
		padding: var(--space-5) var(--space-4) var(--space-7);
		/* body type is fluid (5vw) for the homepage; reading pages set their own scale, as Page does */
		font-size: var(--fs-base);
		line-height: 1.6;
		overflow-wrap: break-word;
	}

	:global(body:has(.site-nav, .page-header)) .docs {
		padding-top: calc(var(--nav-lane, 3rem) + var(--space-5));
	}

	.toc {
		position: sticky;
		top: calc(var(--nav-height, 3rem) + var(--space-4));
		align-self: start;
		display: grid;
		gap: var(--space-1);
		font-size: var(--fs-sm);
	}

	.toc a {
		color: var(--text-muted);
		text-decoration: none;
	}

	.toc a:hover {
		color: inherit;
	}

	.brand {
		font-weight: 600;
		margin: 0 0 var(--space-2);
	}

	.group {
		margin: var(--space-3) 0 0;
		font-size: var(--fs-xs);
		text-transform: uppercase;
		letter-spacing: 0.06em;
		color: var(--text-muted);
	}

	.spec {
		margin-top: var(--space-3);
		font-family: var(--font-mono);
	}

	.row {
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
		gap: var(--space-6);
		padding: var(--space-6) 0;
		border-bottom: 1px solid var(--border-subtle);
		scroll-margin-top: var(--nav-height, 3rem);
	}

	h1 {
		margin: 0;
		font-size: var(--fs-2xl);
	}

	h2 {
		margin: 0 0 var(--space-2);
		font-size: var(--fs-lg);
	}

	h3 {
		margin: var(--space-4) 0 var(--space-2);
		font-size: var(--fs-sm);
		text-transform: uppercase;
		letter-spacing: 0.06em;
		color: var(--text-muted);
	}

	.version,
	.muted {
		color: var(--text-muted);
	}

	.small {
		font-size: var(--fs-sm);
	}

	.route {
		font-family: var(--font-mono);
		font-size: var(--fs-sm);
	}

	.method {
		font-weight: 600;
		margin-right: var(--space-1);
	}

	.params {
		margin: 0;
	}

	.params dt {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2);
		align-items: baseline;
		padding-top: var(--space-3);
		border-top: 1px solid var(--border-subtle);
	}

	.params dd {
		margin: var(--space-1) 0 var(--space-3);
		font-size: var(--fs-sm);
		display: grid;
		gap: var(--space-2);
	}

	.required {
		font-size: var(--fs-xs);
		color: var(--accent);
	}

	input {
		font: inherit;
		font-family: var(--font-mono);
		font-size: var(--fs-sm);
		padding: var(--space-1) var(--space-2);
		border: 1px solid var(--border);
		border-radius: var(--radius-sm);
		background: var(--bg-primary);
		color: inherit;
		max-width: 22rem;
	}

	.token {
		display: grid;
		gap: var(--space-1);
		font-size: var(--fs-sm);
		margin-bottom: var(--space-3);
	}

	.token input {
		max-width: none;
	}

	.side {
		position: sticky;
		top: calc(var(--nav-height, 3rem) + var(--space-4));
		align-self: start;
		min-width: 0;
	}

	pre {
		margin: 0 0 var(--space-3);
		padding: var(--space-3) var(--space-4);
		background: var(--surface-1);
		border-radius: var(--radius-md);
		font-size: var(--fs-sm);
		overflow-x: auto;
		white-space: pre;
	}

	.response {
		max-height: 28rem;
		overflow: auto;
	}

	.try {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		margin-bottom: var(--space-3);
	}

	.status {
		font-family: var(--font-mono);
		font-size: var(--fs-sm);
		margin: 0 0 var(--space-2);
	}

	.bad {
		color: var(--accent);
	}

	@media (max-width: 56rem) {
		.docs {
			grid-template-columns: minmax(0, 1fr);
		}

		.toc {
			display: none;
		}

		.row {
			grid-template-columns: minmax(0, 1fr);
			gap: var(--space-3);
		}

		.side {
			position: static;
		}
	}
</style>
