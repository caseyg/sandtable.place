<script lang="ts">
	import type { PageData } from './$types';
	import Nav from '$lib/components/Nav.svelte';
	import { Button } from '$lib/components/ui';
	import { SANDBOX_KEY } from '$lib/pile-sandbox';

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

	/**
	 * "Sign in with Sandpile" for the playground: the docs page is an OAuth app like any other
	 * (`/docs/client.json`), with PKCE, so people see the same consent screen their apps will show.
	 */
	let signedInWith = $state<{ expires: number; private: boolean } | null>(null);
	let signInProblem = $state('');
	const clientId = $derived(`${spec.servers[0].url}/docs/client.json`);
	const redirectUri = $derived(`${spec.servers[0].url}/docs`);
	const b64url = (bytes: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

	async function signIn() {
		const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
		const state = b64url(crypto.getRandomValues(new Uint8Array(16)));
		sessionStorage.setItem('pile-oauth', JSON.stringify({ verifier, state }));
		const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
		const target = new URL('/oauth/authorize', spec.servers[0].url);
		for (const [key, value] of Object.entries({ response_type: 'code', client_id: clientId, redirect_uri: redirectUri, code_challenge: challenge, code_challenge_method: 'S256', state, scope: 'read' })) target.searchParams.set(key, value);
		location.assign(target.href);
	}

	async function finishSignIn(params: URLSearchParams) {
		const saved = JSON.parse(sessionStorage.getItem('pile-oauth') ?? 'null') as { verifier: string; state: string } | null;
		sessionStorage.removeItem('pile-oauth');
		history.replaceState(history.state, '', location.pathname + location.hash);
		if (params.get('error')) { signInProblem = params.get('error') === 'access_denied' ? 'You said not now, so the examples still use your session.' : (params.get('error_description') ?? 'Signing in didn’t work.'); return; }
		if (!saved || saved.state !== params.get('state')) { signInProblem = 'That sign-in didn’t start on this page, so it was ignored.'; return; }
		const response = await fetch('/oauth/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
			body: new URLSearchParams({ grant_type: 'authorization_code', code: params.get('code') ?? '', code_verifier: saved.verifier, client_id: clientId, redirect_uri: redirectUri }) });
		const result = (await response.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; refresh_token?: string; error_description?: string };
		if (!response.ok || !result.access_token) { signInProblem = result.error_description ?? 'Signing in didn’t work.'; return; }
		token = result.access_token;
		if (result.refresh_token) sessionStorage.setItem('pile-refresh', result.refresh_token);
		const probe = await fetch('/v1/connections', { headers: { authorization: `Bearer ${result.access_token}` }, credentials: 'omit' }).then((r) => r.json()).catch(() => null) as { data?: { private_count?: number | null }[] } | null;
		signedInWith = { expires: Date.now() + (result.expires_in ?? 3600) * 1000, private: !!probe?.data?.some((one) => (one.private_count ?? 0) > 0) };
		sessionStorage.setItem('pile-signed-in', JSON.stringify(signedInWith));
	}

	async function signOut() {
		const refresh = sessionStorage.getItem('pile-refresh');
		for (const one of [token, refresh]) if (one) await fetch('/oauth/revoke', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: one }) }).catch(() => {});
		sessionStorage.removeItem('pile-refresh');
		sessionStorage.removeItem('pile-signed-in');
		signedInWith = null;
		token = '';
	}

	$effect(() => {
		const params = new URLSearchParams(location.search);
		if (params.has('code') || params.has('error')) void finishSignIn(params);
		else {
			const kept = JSON.parse(sessionStorage.getItem('pile-signed-in') ?? 'null') as { expires: number; private: boolean } | null;
			if (kept && kept.expires > Date.now() && token) signedInWith = kept;
		}
	});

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

	/** Whether an endpoint answers a file to keep rather than JSON to read. */
	const isDownload = (op: Operation) => op.operationId === 'exportItems';
	const curl = (path: string, op: Operation) => `curl "${spec.servers[0].url}${requestPath(path, op)}" \\\n  -H "Authorization: Bearer ${token ? token.slice(0, 9) + '…' : 'pile_…'}"${isDownload(op) ? ' \\\n  -OJ' : ''}`;

	async function send(path: string, op: Operation) {
		sending = op.operationId;
		const started = performance.now();
		try {
			// With no token, a signed-in person tries it as themselves (public saves only), by their session.
			const response = token.trim()
				? await fetch(requestPath(path, op), { headers: { authorization: `Bearer ${token.trim()}` }, credentials: 'omit' })
				: await fetch(requestPath(path, op), { credentials: 'same-origin' });
			const disposition = response.headers.get('content-disposition') ?? '';
			if (response.ok && disposition.startsWith('attachment')) {
				// A download: keep it as a file, and say what came.
				const blob = await response.blob();
				const name = /filename="([^"]+)"/.exec(disposition)?.[1] ?? 'sandpile-export';
				const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: name });
				link.click();
				setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
				answers[op.operationId] = { status: response.status, ms: Math.round(performance.now() - started), body: `Downloaded ${name}, ${(blob.size / 1024).toFixed(1)} KB.` };
				return;
			}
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
		<a href="#sign-in">Sign in with Sandpile</a>
		<a href="#errors">Errors</a>
		<a href="#pagination">Pagination</a>
		<a href="#mcp">MCP</a>
		<a href="#cli">Command line</a>
		<a href="#self-host">Run your own</a>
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
				<p class="version">Version {spec.info.version}</p>
				<p>{#each spans(spec.info.description) as part}{#if part.code}<code>{part.text}</code>{:else}{part.text}{/if}{/each}</p>
				<h2>Authentication</h2>
				<p>Every request carries a token as <code>Authorization: Bearer pile_…</code>. There are two ways to get one.</p>
				<p><strong>Sign in with Sandpile</strong>, for apps and MCP clients that act for someone: send the person to Sandpile, they say yes, and your app gets a token. See <a href="#sign-in">Sign in with Sandpile</a>.</p>
				<p><strong>A personal token</strong>, for your own scripts: {#if data.signedIn}<a href="/account/developers/">make one</a>{:else}<a href="/signin?return=/account/developers/">sign in</a> and make one{/if}, then paste it wherever your script reads secrets.</p>
				<p>Either way, a token reads your public saves. It reads private ones only from the sources you agreed to when it was made.</p>
			</div>
			<div class="side">
				<div class="signin">
					{#if signedInWith}
						<p>Signed in with Sandpile. Every example below uses that token{signedInWith.private ? ', with the private saves you allowed' : ', public saves only'}.</p>
						<Button variant="quiet" onclick={signOut}>Sign out</Button>
					{:else}
						<Button variant="primary" onclick={signIn}>Sign in with Sandpile</Button>
						<span class="muted small">See the consent screen your app’s users will see, then try every example as that app.</span>
					{/if}
					{#if signInProblem}<p class="small" role="status">{signInProblem}</p>{/if}
				</div>
				{#if !signedInWith}
				<label class="token">
					<span>{data.signedIn ? 'You’re signed in, so every example below runs on your own public saves.' : 'Sign in to try every example on your own saves, or paste a token.'}</span>
					<input type="password" placeholder={data.signedIn ? 'Or paste a token to try it as that token' : 'pile_…'} autocomplete="off" spellcheck="false" bind:value={token} />
					<small>A pasted token is kept in this tab only.</small>
				</label>
				<p class="small">No saves of your own yet? <button type="button" class="linklike" onclick={() => (token = SANDBOX_KEY)}>Use the sandbox key</button> to run every example on sample saves from eight sites. It’s public: <code>{SANDBOX_KEY}</code></p>
				{/if}
				<pre><code>curl {spec.servers[0].url}/v1/items \
  -H "Authorization: Bearer pile_…"</code></pre>
			</div>
		</section>

		<section id="sign-in" class="row">
			<div class="text">
				<h2>Sign in with Sandpile</h2>
				<p>OAuth 2.1 with PKCE, for public clients: no client secret. Discovery is at <code>/.well-known/oauth-authorization-server</code>.</p>
				<ol>
					<li><strong>Name your app.</strong> Register it with <code>POST /oauth/register</code> (send <code>client_name</code> and <code>redirect_uris</code>), or use the URL of a JSON file that describes it as your <code>client_id</code>.</li>
					<li><strong>Send the person to</strong> <code>/oauth/authorize</code> with <code>response_type=code</code>, your <code>client_id</code> and <code>redirect_uri</code>, a <code>state</code>, and a <code>code_challenge</code> (S256). They see what your app can read, and choose whether it may read their private saves too.</li>
					<li><strong>Trade the code</strong> at <code>POST /oauth/token</code> with your <code>code_verifier</code>. You get an access token for an hour and a refresh token. Each refresh token works once and comes back new.</li>
				</ol>
				<p>MCP clients do all of this by themselves: <code>/mcp</code> answers <code>401</code> with a <code>WWW-Authenticate</code> header that points at <code>/.well-known/oauth-protected-resource/mcp</code>. People can take an app’s access away at any time on their Developers page.</p>
			</div>
			<div class="side">
				<pre><code>{`curl -X POST ${spec.servers[0].url}/oauth/token \\
  -d grant_type=authorization_code \\
  -d code=pilc_… \\
  -d code_verifier=… \\
  -d client_id=… \\
  -d redirect_uri=https://yourapp.example/callback`}</code></pre>
				<pre><code>{JSON.stringify({ access_token: 'pile_…', token_type: 'Bearer', expires_in: 3600, refresh_token: 'pilr_…', scope: 'read' }, null, 2)}</code></pre>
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
				<p>The same API, as tools for agents: <code>search</code>, <code>get_item</code>, <code>similar</code>, <code>list_collections</code> and <code>list_connections</code>, and <code>save</code> for apps allowed to save. The server is at <code>/mcp</code>. Clients that support it sign in with Sandpile by themselves; others take a personal token in a header.</p>
			</div>
			<div class="side"><pre><code>claude mcp add --transport http sandpile {spec.servers[0].url}/mcp</code></pre></div>
		</section>

		<section id="cli" class="row">
			<div class="text">
				<h2>Command line</h2>
				<p><code>pile</code> is the API from a terminal, in one file that needs only Node 20. <code>pile login</code> opens your browser to sign in with Sandpile. Then <code>items</code>, <code>search</code>, <code>get</code>, <code>similar</code>, <code>collections</code>, <code>connections</code> and <code>export</code> do what their endpoints do. Output is a table on a terminal and JSON when piped. <code>PILE_TOKEN</code> works in place of signing in.</p>
			</div>
			<div class="side"><pre><code>curl -fsSL {spec.servers[0].url}/pile.mjs -o ~/.local/bin/pile
chmod +x ~/.local/bin/pile
pile login
pile search "calm technology" --meaning
pile export --format markdown</code></pre></div>
		</section>

		<section id="self-host" class="row">
			<div class="text">
				<h2>Run your own</h2>
				<p>Sandpile is open source and runs on one Cloudflare Worker, so your saves can live in your own Cloudflare account. One command builds it, makes its database and bucket, applies the migrations and names the first account. Everything on this page then works at your address: change the host and nothing else.</p>
				<p>Sign-in emails need a domain on the account. Are.na and Raindrop sign in through sandtable.place’s apps until you register your own, and screenshots and calls each turn on with a secret. <a href="https://github.com/caseyg/sandtable.place/blob/main/docs/self-host.md">Read the guide</a>.</p>
			</div>
			<div class="side"><a class="deploy" href="https://deploy.workers.cloudflare.com/?url=https://github.com/caseyg/sandtable.place"><img src="https://deploy.workers.cloudflare.com/button" alt="Deploy to Cloudflare" height="32" /></a><pre><code>git clone https://github.com/caseyg/sandtable.place
cd sandtable.place && npm install
npx wrangler login
node scripts/self-host.mjs \
  --admin you@example.com \
  --from hello@example.com \
  --domain pile.example.com</code></pre></div>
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

	.deploy { display: inline-block; margin-bottom: 1rem; }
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

	.signin {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-2) var(--space-3);
		margin-bottom: var(--space-4);
	}

	.signin p {
		margin: 0;
	}

	.token {
		display: grid;
		gap: var(--space-1);
		font-size: var(--fs-sm);
		margin-bottom: var(--space-3);
	}

	.linklike { font: inherit; color: inherit; background: none; border: 0; padding: 0; text-decoration: underline; cursor: pointer; }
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
