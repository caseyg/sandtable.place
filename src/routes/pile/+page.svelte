<script lang="ts">
	/** Sandpile's own front page: what it is, what it does to each save, and the ways in. */
	const sources = ['Bluesky', 'Mastodon', 'Are.na', 'Raindrop', 'Readwise and Reader', 'Browser bookmarks', 'Your own website', 'Pictures you upload'];

	const request = `curl -G https://pile.sandtable.place/v1/search \\
  -H "Authorization: Bearer pile_…" \\
  --data-urlencode "q=calm technology"`;

	const response = `{
  "object": "list",
  "data": [{
    "id": "itm_Ymx1ZXNreT…",
    "object": "item",
    "source": "bluesky",
    "title": "Calm Technology",
    "url": "https://calmtech.com",
    "saved_at": "2026-12-14T18:02:11Z",
    "tags": ["attention", "interaction design"],
    "private": false,
    "excerpt": "Calm technology is a type of…"
  }],
  "has_more": false,
  "next_cursor": null,
  "total": 1
}`;
</script>

<svelte:head>
	<title>Sandpile: everything you’ve saved, in a form you own</title>
	<meta name="description" content="Sandpile gathers your links, posts and books from the web, the Fediverse and the Atmosphere, reads and archives them, and gives them back to you by API, MCP and export." />
</svelte:head>

<main class="pile">
	<header class="hero">
		<p class="brand">⏳ Sandpile</p>
		<h1>Everything you’ve saved, in a form you own.</h1>
		<p class="lede">Sandpile gathers your links, posts and books from the web, the Fediverse and the Atmosphere. It reads each one, keeps a copy and a screenshot, tags it and makes it searchable by meaning. Then it hands all of it back to you: by API, to your agents over MCP, or as a download.</p>
		<div class="ctas">
			<a class="primary" href="/start">Try it, no account</a>
			<a class="secondary" href="/docs">Read the docs</a>
		</div>
		<p class="muted small">One free request without signing up. Invites only while billing is set up.</p>
	</header>

	<section class="code" aria-label="An example request">
		<div class="pane">
			<p class="label">Request</p>
			<pre><code>{request}</code></pre>
		</div>
		<div class="pane">
			<p class="label">Response</p>
			<pre><code>{response}</code></pre>
		</div>
	</section>

	<section class="grid three" aria-labelledby="what">
		<h2 id="what" class="span">What happens to each save</h2>
		<article><h3>Read</h3><p>Clean text as Markdown, even from pages that need a browser to show anything.</p></article>
		<article><h3>Kept</h3><p>A copy of the words and a screenshot, so a link that dies is still yours.</p></article>
		<article><h3>Understood</h3><p>Tags and a vector, so you can search by what something means and find saves like it.</p></article>
	</section>

	<section class="sources" aria-labelledby="from">
		<h2 id="from">From where you already save things</h2>
		<ul>
			{#each sources as name (name)}<li>{name}</li>{/each}
		</ul>
		<p class="muted">Public saves are read by default. Private ones only when you say so, one source at a time.</p>
	</section>

	<section class="grid two" aria-labelledby="ways">
		<h2 id="ways" class="span">Ways in</h2>
		<article><h3>API</h3><p>One small REST API at <code>/v1</code>: items, search, similar, collections. Read-only tokens to start.</p><a href="/docs">Reference and playground</a></article>
		<article><h3>MCP</h3><p>Give Claude or any agent your saves with one URL. It signs in and asks you first.</p><a href="/docs#mcp">Connect an agent</a></article>
		<article><h3>Command line</h3><p><code>pile search</code>, <code>pile export</code> and the rest, as tables or JSON for <code>jq</code>. One file, Node 20.</p><a href="/docs#cli">Install pile</a></article>
		<article><h3>Sign in with Sandpile</h3><p>Apps ask for access with OAuth, and you choose whether they see anything private.</p><a href="/docs#sign-in">How apps sign in</a></article>
		<article><h3>Sandtable</h3><p>A canvas for thinking with your saves, alone or on a call. It’s built on Sandpile, like any other app.</p><a href="https://sandtable.place">Open Sandtable</a></article>
	</section>

	<section class="grid three" aria-labelledby="yours">
		<h2 id="yours" class="span">Yours, not ours</h2>
		<article><h3>Take it with you</h3><p>Download everything at any time, as JSON, Markdown files or a SQLite database. Or delete it.</p></article>
		<article><h3>Pay what it costs</h3><p>Reading and embedding are billed at cost, with an estimate before anything runs. A friend can cover you, and sees totals, never your saves.</p></article>
		<article><h3>Run your own</h3><p>Open source, and it deploys to your own Cloudflare account. Sign in through ours or register your own apps.</p></article>
	</section>

	<footer>
		<a class="primary" href="/start">Try it on something you’ve saved</a>
		<p class="muted small"><a href="/docs">Docs</a> · <a href="/v1/openapi.json">OpenAPI</a> · <a href="/account/developers">Your tokens</a> · <a href="/about/data/">Data and privacy</a></p>
	</footer>
</main>

<style>
	.pile {
		max-width: 60rem;
		margin: 0 auto;
		padding: var(--space-7) var(--space-5);
		font-size: var(--fs-base);
		line-height: 1.55;
		display: grid;
		gap: calc(var(--space-7) * 1.5);
	}
	p { margin: 0; }
	h1 { margin: 0; font-size: clamp(var(--fs-2xl), 6vw, 3.25rem); line-height: 1.08; letter-spacing: -0.02em; max-width: 18ch; }
	h2 { margin: 0; font-size: var(--fs-xl); }
	h3 { margin: 0; font-size: var(--fs-md); }
	a { color: inherit; }
	code { font-family: var(--font-mono, ui-monospace, monospace); font-size: 0.92em; }
	.muted { color: var(--text-muted); }
	.small { font-size: var(--fs-sm); }

	.hero { display: grid; gap: var(--space-4); }
	.brand { font-weight: 600; }
	.lede { font-size: var(--fs-md); max-width: 40rem; }
	.ctas { display: flex; flex-wrap: wrap; gap: var(--space-3); }
	.primary, .secondary {
		display: inline-block;
		padding: var(--space-2) var(--space-5);
		border-radius: 999px;
		text-decoration: none;
		font-weight: 600;
	}
	.primary { background: var(--accent); color: white; }
	.primary:hover { background: var(--accent-hover); }
	.secondary { border: 1px solid var(--border-strong); }

	.code { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 22rem), 1fr)); gap: var(--space-3); }
	.pane { display: grid; gap: var(--space-1); align-content: start; min-width: 0; }
	.label { font-size: var(--fs-xs); text-transform: uppercase; letter-spacing: 0.08em; color: var(--text-muted); }
	pre {
		margin: 0;
		padding: var(--space-4);
		border-radius: var(--radius-lg, 12px);
		background: rgb(0 0 0 / 0.28);
		overflow: auto;
		font-size: var(--fs-sm);
		line-height: 1.5;
	}

	.grid { display: grid; gap: var(--space-5) var(--space-6); }
	.grid.three { grid-template-columns: repeat(auto-fit, minmax(min(100%, 15rem), 1fr)); }
	.grid.two { grid-template-columns: repeat(auto-fit, minmax(min(100%, 20rem), 1fr)); }
	.span { grid-column: 1 / -1; }
	article { display: grid; gap: var(--space-2); align-content: start; padding-top: var(--space-3); border-top: 1px solid var(--border-strong); }
	article a { font-size: var(--fs-sm); }

	.sources { display: grid; gap: var(--space-4); }
	.sources ul { list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: var(--space-2); }
	.sources li { padding: var(--space-1) var(--space-4); border: 1px solid var(--border-strong); border-radius: 999px; }

	footer { display: grid; gap: var(--space-4); justify-items: start; padding-top: var(--space-5); border-top: 1px solid var(--border-subtle); }
</style>
