<script lang="ts">
	import SourceLogo from '$lib/components/SourceLogo.svelte';
	import { onMount } from 'svelte';
	import { Button } from '$lib/components/ui';
	import { SANDBOX_KEY } from '$lib/pile-sandbox';

	interface Item { id: string; source: string; kind: string; title: string; url: string; site: string | null; author: string | null; saved_at: string | null; tags: string[]; collections: string[]; private: boolean; excerpt: string | null; score?: number }
	interface Full extends Item { text: string; summary: string | null; highlights: { id: string; text: string; note: string | null }[] }
	interface Connection { source: string; name: string; item_count: number; private_item_count: number }

	const NAMES: Record<string, string> = { arena: 'Are.na', bluesky: 'Bluesky', mastodon: 'Mastodon', raindrop: 'Raindrop', readwise: 'Readwise', websites: 'Website', bookmarks: 'Bookmarks', uploads: 'Uploads' };

	let connections = $state<Connection[]>([]);
	let items = $state<Item[]>([]);
	let total = $state(0);
	let words = $state('');
	let meaning = $state(false);
	let source = $state('');
	let open = $state<Full | null>(null);
	let alike = $state<Item[]>([]);
	let busy = $state(false);
	let problem = $state('');
	let lastCall = $state('/v1/items');

	async function call<T>(path: string): Promise<T> {
		lastCall = path;
		const response = await fetch(path, { headers: { authorization: `Bearer ${SANDBOX_KEY}` }, credentials: 'omit' });
		const answer = (await response.json()) as { error?: { message?: string } };
		if (!response.ok) throw new Error(answer?.error?.message ?? 'That didn’t work.');
		return answer as unknown as T;
	}

	async function load() {
		busy = true;
		problem = '';
		try {
			const query = new URLSearchParams({ limit: '50' });
			if (source) query.set('source', source);
			let path = `/v1/items?${query}`;
			if (words.trim()) {
				query.set('q', words.trim());
				if (meaning) query.set('mode', 'meaning');
				path = `/v1/search?${query}`;
			}
			const list = await call<{ data: Item[]; total: number | null }>(path);
			items = list.data;
			total = list.total ?? list.data.length;
		} catch (cause) {
			problem = (cause as Error).message;
		} finally {
			busy = false;
		}
	}

	async function show(item: Item) {
		open = await call<Full>(`/v1/items/${item.id}`);
		alike = [];
		alike = (await call<{ data: Item[] }>(`/v1/items/${item.id}/similar?limit=5`).catch(() => ({ data: [] }))).data;
	}

	onMount(() => {
		void call<{ data: Connection[] }>('/v1/connections').then((list) => (connections = list.data.filter((one) => one.item_count > 0)));
		void load();
	});

	function pickSource(next: string) {
		source = source === next ? '' : next;
		void load();
	}
	const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '');
	const curl = $derived(`curl "${typeof location === 'undefined' ? '' : location.origin}${lastCall}" \\\n  -H "Authorization: Bearer ${SANDBOX_KEY}"`);
</script>

<svelte:head>
	<title>Sandbox - Sandpile</title>
	<meta name="description" content="Explore Sandpile with sample saves from Bluesky, Mastodon, Are.na, Raindrop, Readwise and more, before linking your own." />
</svelte:head>

<main class="sandbox">
	<header>
		<a class="brand" href="/pile">⏳ Sandpile</a>
		<p class="pill">Sandbox · sample data</p>
		<h1>One search over everything you saved</h1>
		<p class="lede">These are made-up saves from eight places someone might keep things: Bluesky, Mastodon, Are.na, Raindrop, Readwise, their own website, browser bookmarks and an upload. Search them by words or by meaning, open one, and see what’s like it. With your own saves it works the same.</p>
	</header>

	<form class="search" onsubmit={(event) => { event.preventDefault(); void load(); }}>
		<input type="search" placeholder="Try “attention”, “own your data”, or “maps”" bind:value={words} aria-label="Search the sample saves" />
		<label class="toggle"><input type="checkbox" bind:checked={meaning} onchange={() => words.trim() && load()} /> By meaning</label>
		<Button type="submit" variant="primary" disabled={busy}>{busy ? 'Searching…' : 'Search'}</Button>
	</form>

	{#if connections.length}
		<div class="sources" role="group" aria-label="Only one source">
			{#each connections as one (one.source)}
				<button type="button" class:on={source === one.source} aria-pressed={source === one.source} onclick={() => pickSource(one.source)}><SourceLogo source={one.source} /> {NAMES[one.source] ?? one.name} <span class="count">{one.item_count}</span></button>
			{/each}
		</div>
	{/if}

	{#if problem}<p class="bad">{problem}</p>{/if}

	<div class="split" class:opened={!!open}>
		<section aria-label="Saves">
			<p class="muted small">{total} {total === 1 ? 'save' : 'saves'}{words.trim() ? ` for “${words.trim()}”` : ''}{source ? ` in ${NAMES[source] ?? source}` : ''}</p>
			<ul class="list">
				{#each items as item (item.id)}
					<li>
						<button type="button" class:on={open?.id === item.id} onclick={() => show(item)}>
							<span class="src">{NAMES[item.source] ?? item.source}{item.private ? ' · private' : ''}</span>
							<span class="title">{item.title}</span>
							{#if item.excerpt}<span class="excerpt muted">{item.excerpt}</span>{/if}
						</button>
					</li>
				{/each}
			</ul>
		</section>

		{#if open}
			<aside class="detail" aria-label="The save">
				<button type="button" class="close" onclick={() => (open = null)} aria-label="Close">×</button>
				<p class="src">{NAMES[open.source] ?? open.source} · {day(open.saved_at)}{open.private ? ' · private' : ''}</p>
				<h2><a href={open.url} target="_blank" rel="noopener noreferrer">{open.title}</a></h2>
				{#if open.author}<p class="muted small">{open.author}</p>{/if}
				{#if open.tags.length || open.collections.length}<p class="tags">{#each [...open.collections, ...open.tags] as tag (tag)}<span>{tag}</span>{/each}</p>{/if}
				<p>{open.text}</p>
				{#each open.highlights as highlight (highlight.id)}
					<blockquote>{highlight.text}{#if highlight.note}<span class="note">{highlight.note}</span>{/if}</blockquote>
				{/each}
				{#if alike.length}
					<h3>Like this</h3>
					<ul class="alike">{#each alike as one (one.id)}<li><button type="button" onclick={() => show(one)}>{one.title} <span class="muted small">{NAMES[one.source] ?? one.source}</span></button></li>{/each}</ul>
				{/if}
			</aside>
		{/if}
	</div>

	<details class="code">
		<summary>The same call from your code</summary>
		<pre><code>{curl}</code></pre>
		<p class="muted small">The sandbox key is public and reads only these samples. It works with the <a href="/docs">API</a>, the <a href="/docs#mcp">MCP server</a> and <a href="/docs#cli"><code>pile</code></a>.</p>
	</details>

	<section class="next" aria-labelledby="next-title">
		<div>
			<h2 id="next-title">Now bring your own</h2>
			<p>Link the places you save things and this is your pile: searchable, yours to export, private unless you say otherwise.</p>
		</div>
		<div class="actions">
			<Button variant="primary" href="/signin?return=/account/%3Fwelcome%3D1">Link my saves</Button>
			<Button variant="quiet" href="/start">Try one of mine first</Button>
		</div>
	</section>
</main>

<style>
	.sandbox { max-width: 64rem; margin: 0 auto; padding: var(--space-6) var(--space-5) calc(var(--space-7) * 2); font-size: var(--fs-base); line-height: 1.55; display: grid; gap: var(--space-4); }
	header { display: grid; gap: var(--space-2); justify-items: start; }
	.brand { font-weight: 600; color: inherit; text-decoration: none; }
	.pill { margin: 0; font-size: var(--fs-xs); text-transform: uppercase; letter-spacing: 0.08em; padding: 0 var(--space-2); border-radius: 999px; background: #f5c542; color: #222; }
	h1 { margin: 0; font-size: var(--fs-3xl); line-height: 1.15; }
	h2 { margin: 0; font-size: var(--fs-lg); }
	h3 { margin: var(--space-3) 0 0; font-size: var(--fs-md); }
	p { margin: 0; }
	.lede { max-width: 44rem; }
	.muted { color: var(--text-muted); }
	.small { font-size: var(--fs-sm); }
	.bad { color: #ffd0d0; }

	.search { display: grid; grid-template-columns: minmax(0, 1fr) auto auto; gap: var(--space-3); align-items: center; }
	.search input[type='search'] { font: inherit; padding: var(--space-2) var(--space-3); border-radius: var(--radius-md, 8px); border: 1px solid var(--border-strong); background: rgb(0 0 0 / 0.15); color: inherit; min-width: 0; }
	.toggle { display: flex; gap: var(--space-1); align-items: center; font-size: var(--fs-sm); white-space: nowrap; }

	.sources { display: flex; flex-wrap: wrap; gap: var(--space-2); }
	.sources button { font: inherit; font-size: var(--fs-sm); color: inherit; background: transparent; border: 1px solid var(--border-strong); border-radius: 999px; padding: 0 var(--space-3); cursor: pointer; }
	.sources button.on { background: var(--accent); border-color: var(--accent); color: white; }
	.count { opacity: 0.7; }

	.split { display: grid; gap: var(--space-5); }
	.split.opened { grid-template-columns: minmax(0, 1fr) minmax(0, 1.1fr); align-items: start; }
	.list, .alike { list-style: none; margin: var(--space-2) 0 0; padding: 0; display: grid; gap: var(--space-1); }
	.list button { display: grid; gap: 2px; width: 100%; text-align: left; font: inherit; color: inherit; background: transparent; border: 1px solid transparent; border-bottom-color: var(--border-subtle); padding: var(--space-2) var(--space-2); cursor: pointer; border-radius: 6px; }
	.list button:hover, .list button.on { background: rgb(255 255 255 / 0.08); border-color: var(--border-subtle); }
	.src { font-size: var(--fs-xs); text-transform: uppercase; letter-spacing: 0.06em; color: var(--text-muted); }
	.title { font-weight: 600; }
	.excerpt { font-size: var(--fs-sm); overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2; -webkit-box-orient: vertical; }

	.detail { position: sticky; top: var(--space-4); display: grid; gap: var(--space-2); padding: var(--space-4); border: 1px solid var(--border-strong); border-radius: var(--radius-lg, 12px); }
	.detail a { color: inherit; }
	.close { justify-self: end; margin-bottom: calc(var(--space-5) * -1); font: inherit; font-size: var(--fs-lg); background: none; border: 0; color: inherit; cursor: pointer; }
	.tags { display: flex; flex-wrap: wrap; gap: var(--space-1); }
	.tags span { font-size: var(--fs-xs); padding: 0 var(--space-2); border-radius: 999px; background: rgb(255 255 255 / 0.12); }
	blockquote { margin: 0; padding-left: var(--space-3); border-left: 3px solid #f5c542; display: grid; gap: var(--space-1); }
	.note { font-size: var(--fs-sm); color: var(--text-muted); }
	.alike button { font: inherit; color: inherit; background: none; border: 0; padding: 0; text-align: left; cursor: pointer; text-decoration: underline; text-decoration-color: var(--border-strong); }

	.code summary { cursor: pointer; font-size: var(--fs-sm); }
	.code pre { margin: var(--space-2) 0; padding: var(--space-3); border-radius: var(--radius-md, 8px); background: rgb(0 0 0 / 0.25); font-size: var(--fs-sm); overflow: auto; }
	.code a { color: inherit; }

	.next { position: sticky; bottom: var(--space-3); display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: var(--space-4); align-items: center; padding: var(--space-4); border-radius: var(--radius-lg, 12px); background: #5f5f5f; border: 1px solid var(--accent); box-shadow: 0 8px 30px rgb(0 0 0 / 0.25); }
	.next > div:first-child { display: grid; gap: var(--space-1); }
	.actions { display: flex; flex-wrap: wrap; gap: var(--space-2); }

	@media (max-width: 760px) {
		.split.opened { grid-template-columns: 1fr; }
		.detail { position: static; }
		.search { grid-template-columns: 1fr auto; }
		.search :global(button) { grid-column: 1 / -1; }
		.next { grid-template-columns: 1fr; }
	}
</style>
