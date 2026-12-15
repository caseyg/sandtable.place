<script lang="ts">
	import SourceLogo from '$lib/components/SourceLogo.svelte';
	import { Button, Notice, TextField } from '$lib/components/ui';
	import type { PileSource } from '$lib/components/pile/Hourglass.svelte';
	import PileLive, { type LiveSave } from '$lib/components/pile/PileLive.svelte';

	type Site = 'bluesky' | 'mastodon' | 'arena' | 'raindrop';
	interface RecentItem { url: string; title: string; when: string | null; kind: string; image: string | null }
	interface Recent { site: Site; user: string; name: string | null; total: number | null; items: RecentItem[]; estimate_all: { items: number; dollars: number } | null }
	interface Processed {
		url: string; title: string; site: string | null; description: string | null; image: string | null; text: string; words: number;
		screenshot_url: string | null; tags: string[]; embedding: { model: string; dimensions: number; vector: number[] } | null;
		starter_key: { key?: string; remaining: number; claimed: boolean; expires_at: string | null };
	}

	const SITES: { id: Site | 'link'; name: string; hint: string; placeholder: string }[] = [
		{ id: 'bluesky', name: 'Bluesky', hint: 'Your handle', placeholder: 'name.bsky.social' },
		{ id: 'mastodon', name: 'Mastodon', hint: 'Your full address', placeholder: 'name@mastodon.social' },
		{ id: 'arena', name: 'Are.na', hint: 'Your username', placeholder: 'your-name' },
		{ id: 'raindrop', name: 'Raindrop', hint: 'Your username', placeholder: 'your-name' },
		{ id: 'link', name: 'Any link', hint: 'A public https link', placeholder: 'https://…' }
	];

	let site = $state<Site | 'link'>('bluesky');
	let typed = $state('');
	let recent = $state<Recent | null>(null);
	/** Every account looked up here, and how many of its saves were processed: the pile grows with each. */
	let pile = $state<PileSource[]>([]);
	function addToPile(found: Recent) {
		const id = found.site;
		const name = `${SITES.find((one) => one.id === id)?.name ?? id} · ${found.user}`;
		const total = Math.max(found.total ?? 0, found.items.length);
		const had = pile.find((one) => one.id === id);
		pile = had ? pile.map((one) => (one.id === id ? { ...one, name, total: Math.max(one.total, total) } : one)) : [...pile, { id, name, total, processed: 0 }];
	}
	/** The source of each save sent off to be processed, and the one going through the neck now. */
	let runs = $state<string[]>([]);
	let through = $state<LiveSave | null>(null);
	let chosen = $state('');
	let result = $state<Processed | null>(null);
	let key = $state('');
	let problem = $state('');
	let busy = $state<'' | 'looking' | 'processing'>('');
	let showJson = $state(false);
	let copied = $state(false);

	const current = $derived(SITES.find((one) => one.id === site)!);
	const siteName = $derived(recent ? SITES.find((one) => one.id === recent!.site)?.name ?? '' : '');
	const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : '');
	const origin = $derived(typeof location === 'undefined' ? '' : location.origin);

	function pick(next: Site | 'link') {
		site = next;
		typed = '';
		recent = null;
		chosen = '';
		problem = '';
	}

	async function look(event: SubmitEvent) {
		event.preventDefault();
		problem = '';
		if (site === 'link') { chosen = typed.trim(); return process(); }
		busy = 'looking';
		recent = null;
		chosen = '';
		try {
			const response = await fetch(`/v1/try/recent?site=${site}&user=${encodeURIComponent(typed.trim())}`);
			const answer = (await response.json()) as { error?: { message?: string } };
			if (!response.ok) throw new Error(answer?.error?.message ?? 'That didn’t work.');
			recent = answer as unknown as Recent;
			addToPile(recent);
			if (!recent.items.length) problem = 'Nothing public there yet. Try another site, or a link.';
			chosen = recent.items[0]?.url ?? '';
		} catch (cause) {
			problem = (cause as Error).message;
		} finally {
			busy = '';
		}
	}

	async function process() {
		if (!chosen) return;
		problem = '';
		busy = 'processing';
		const mine = recent && pile.some((one) => one.id === recent!.site) ? recent : null;
		if (mine) {
			runs = [...runs, mine.site];
			through = { title: mine.items.find((one) => one.url === chosen)?.title ?? chosen, url: chosen, facts: null };
		}
		try {
			const response = await fetch('/v1/try', {
				method: 'POST',
				headers: { 'content-type': 'application/json', ...(key ? { authorization: `Bearer ${key}` } : {}) },
				body: JSON.stringify({ url: chosen, ...(recent ? { site: recent.site, user: recent.user } : {}) })
			});
			const answer = (await response.json()) as { error?: { message?: string } };
			if (!response.ok) throw new Error(answer?.error?.message ?? 'That didn’t work.');
			result = answer as unknown as Processed;
			if (result.starter_key.key) key = result.starter_key.key;
			if (mine) through = { title: result.title || through!.title, url: result.url, facts: { words: result.words, screenshot: result.screenshot_url, tags: result.tags, dimensions: result.embedding?.dimensions ?? null, vector: result.embedding?.vector.slice(0, 28) ?? [] } };
			if (recent) pile = pile.map((one) => (one.id === recent!.site ? { ...one, processed: Math.min(one.total, one.processed + 1) } : one));
			// Kept on this device (not just this tab), so signing in by an emailed link in another tab still finds it.
			localStorage.setItem('pile-try', JSON.stringify({ key, site: recent?.site ?? null, user: recent?.user ?? null, total: recent?.total ?? null, estimate: recent?.estimate_all ?? null, title: result.title, screenshot: result.screenshot_url, expires: result.starter_key.expires_at }));
			copied = false;
		} catch (cause) {
			problem = (cause as Error).message;
			// It never went through: its grain goes back in the pile.
			if (mine) { runs = runs.slice(0, -1); through = null; }
		} finally {
			busy = '';
		}
	}

	/** "23 h", "40 min": how long an unclaimed key has left. */
	function left(iso: string | null): string {
		if (!iso) return '';
		const minutes = Math.max(0, Math.round((Date.parse(iso) - Date.now()) / 60_000));
		return minutes >= 90 ? `${Math.round(minutes / 60)} h` : `${minutes} min`;
	}
	const masked = (value: string) => `${value.slice(0, 9)}…${value.slice(-4)}`;
	const dollars = (value: number) => (value < 0.01 ? '0.01' : value.toFixed(2));

	async function copyKey() {
		await navigator.clipboard.writeText(key).catch(() => {});
		copied = true;
	}

	const json = $derived(result ? JSON.stringify({ ...result, text: result.text.length > 400 ? `${result.text.slice(0, 400)}…` : result.text, embedding: result.embedding ? { ...result.embedding, vector: [...result.embedding.vector.slice(0, 6), `… ${result.embedding.dimensions - 6} more`] } : null }, null, 2) : '');
</script>

<svelte:head>
	<title>Try Sandpile</title>
	<meta name="description" content="Pick something you’ve saved. Sandpile turns it into clean text, a screenshot, tags and a vector. No account needed." />
</svelte:head>

<main class="start">
	<header>
		<p class="brand">⏳ Sandpile</p>
		<h1>Try it on something you’ve saved</h1>
		<p class="lede">Pick a site and type your username, then choose one of your recent public saves. Sandpile turns it into clean text, a screenshot, tags and a vector. No account needed.</p>
		<p class="small">No saves handy? <a href="/sandbox">Explore the sandbox</a>: sample saves from eight sites, to search and poke at.</p>
	</header>

	<section class="step" aria-labelledby="step-site">
		<h2 id="step-site"><span class="n">1</span> Where do you save things?</h2>
		<div class="sites" role="radiogroup" aria-label="Site">
			{#each SITES as one (one.id)}
				<button type="button" role="radio" aria-checked={site === one.id} class:on={site === one.id} onclick={() => pick(one.id)}>{#if one.id !== 'link'}<SourceLogo source={one.id} />{' '}{/if}{one.name}</button>
			{/each}
		</div>
		<form class="who" onsubmit={look}>
			<TextField label={current.hint} placeholder={current.placeholder} bind:value={typed} autocomplete="off" spellcheck="false" />
			<Button type="submit" variant="primary" disabled={!typed.trim() || !!busy}>{busy === 'looking' ? 'Looking…' : site === 'link' ? (busy === 'processing' ? 'Processing…' : 'Process it') : 'Show my saves'}</Button>
		</form>
	</section>

	{#if problem}<Notice tone="error">{problem}</Notice>{/if}

	{#if pile.length}
		<section class="pile" aria-label="Your pile so far">
			<PileLive sources={pile} {runs} busy={busy === 'processing'} save={through} label="Your pile so far" />
			<p class="muted small">Every grain is something you’ve saved, waiting to be processed. Look up another site to add its saves, pick one below to send it through the neck, and sign in for them all to fall through.</p>
		</section>
	{/if}
	{#if recent?.items.length}
		<section class="step" aria-labelledby="step-pick">
			<h2 id="step-pick"><span class="n">2</span> Pick one{recent.name ? `, ${recent.name}` : ''}</h2>
			<ul class="recent" role="radiogroup" aria-label="Your recent public saves">
				{#each recent.items as item (item.url)}
					<li>
						<label class:on={chosen === item.url}>
							<input type="radio" name="item" value={item.url} bind:group={chosen} />
							{#if item.image}<img src={item.image} alt="" loading="lazy" referrerpolicy="no-referrer" />{:else}<span class="ph" aria-hidden="true">{item.kind === 'link' ? '🔗' : '✳️'}</span>{/if}
							<span class="what">
								<span class="title">{item.title}</span>
								<span class="muted small">{new URL(item.url).host}{item.when ? ` · ${day(item.when)}` : ''}</span>
							</span>
						</label>
					</li>
				{/each}
			</ul>
			<div class="go"><Button variant="primary" onclick={process} disabled={!chosen || !!busy}>{busy === 'processing' ? 'Processing… about 10 seconds' : key ? 'Process it with my starter key' : 'Process it, free'}</Button></div>
		</section>
	{/if}

	{#if result}
		<section class="step result" aria-labelledby="step-result" aria-live="polite">
			<h2 id="step-result"><span class="n">{recent ? 3 : 2}</span> Here it is, as Sandpile keeps it</h2>
			<article class="card">
				{#if result.screenshot_url}<img class="shot" src={result.screenshot_url} alt="Screenshot of {result.title}" />{/if}
				<div class="body">
					<p class="muted small">{result.site}</p>
					<h3><a href={result.url} rel="noopener noreferrer" target="_blank">{result.title}</a></h3>
					{#if result.tags.length}<p class="tags">{#each result.tags as tag (tag)}<span>{tag}</span>{/each}</p>{/if}
					<dl class="facts">
						<div><dt>Text</dt><dd>{result.words.toLocaleString('en-US')} words, as Markdown</dd></div>
						<div><dt>Vector</dt><dd>{result.embedding ? `${result.embedding.dimensions} numbers, for finding saves like it` : 'Not made this time'}</dd></div>
						<div><dt>Screenshot</dt><dd>{result.screenshot_url ? 'Kept' : 'Not taken this time'}</dd></div>
					</dl>
					{#if result.text}<pre class="text">{result.text.slice(0, 900)}{result.text.length > 900 ? '…' : ''}</pre>{/if}
				</div>
			</article>
			<button type="button" class="link" onclick={() => (showJson = !showJson)} aria-expanded={showJson}>{showJson ? 'Hide' : 'See'} the API response</button>
			{#if showJson}<pre class="json">{json}</pre>{/if}
		</section>

		{#if key}
			<section class="keycard" aria-labelledby="key-title">
				<div class="keyrow">
					{#if result.screenshot_url}<img class="thumb" src={result.screenshot_url} alt="" />{/if}
					<div class="keytext">
						<div class="keyhead">
							<h2 id="key-title">Your starter key</h2>
							{#if result.starter_key.expires_at}<span class="pill">Expires in {left(result.starter_key.expires_at)}</span>{/if}
						</div>
						<p class="token"><code title={key}>{masked(key)}</code> <Button size="sm" onclick={copyKey}>{copied ? 'Copied' : 'Copy key'}</Button></p>
						<p class="muted small">{result.starter_key.remaining > 0 ? `${result.starter_key.remaining === 1 ? 'One more request' : `${result.starter_key.remaining} more requests`} before it needs claiming.` : 'Used up until you claim it.'}</p>
					</div>
				</div>
				<details>
					<summary>Use it from your code</summary>
					<pre><code>{`curl -X POST ${origin}/v1/try \
  -H "Authorization: Bearer ${masked(key)}" \
  -H "Content-Type: application/json" \
  -d '{"url":"https://…"}'`}</code></pre>
				</details>
				<div class="claimrow">
					<div>
						<h3>Claim it to keep it</h3>
						<p>Sign in and this key is yours: the same key, on your account, topped up with credits as you go.{#if recent?.estimate_all}{' '}Then bring all <strong>{recent.estimate_all.items.toLocaleString('en-US')}</strong> of your {siteName} saves, for about <strong>${dollars(recent.estimate_all.dollars)}</strong> at cost.{/if}</p>
					</div>
					<Button variant="primary" href="/start/claim">Claim key</Button>
				</div>
				<p class="fine muted small">Yours to download or delete at any time. Public saves only, unless you say otherwise, one site at a time.</p>
			</section>
		{/if}
	{/if}

	<footer class="muted small">
		<a href="/docs/">API docs</a> · Free requests read public pages only, and are limited per visitor each day.
	</footer>
</main>

<style>
	.start {
		max-width: 44rem;
		margin: 0 auto;
		padding: var(--space-7) var(--space-5) var(--space-7);
		font-size: var(--fs-base);
		line-height: 1.55;
		display: grid;
		gap: var(--space-6);
	}

	header { display: grid; gap: var(--space-2); }
	.brand { margin: 0; font-weight: 600; }
	h1 { margin: 0; font-size: var(--fs-3xl); line-height: 1.15; }
	h2 { margin: 0; font-size: var(--fs-lg); display: flex; align-items: center; gap: var(--space-2); }
	h3 { margin: 0; font-size: var(--fs-lg); line-height: 1.3; }
	p { margin: 0; }
	.lede { font-size: var(--fs-md); }
	header a { color: inherit; }

	.n {
		display: inline-grid;
		place-items: center;
		width: 1.6em;
		height: 1.6em;
		border-radius: 50%;
		border: 1px solid currentColor;
		font-size: var(--fs-sm);
	}

	.step { display: grid; gap: var(--space-3); }
	.pile { display: grid; gap: var(--space-2); }

	.sites { display: flex; flex-wrap: wrap; gap: var(--space-2); }
	.sites button {
		font: inherit;
		color: inherit;
		background: transparent;
		border: 1px solid var(--border-strong);
		border-radius: 999px;
		padding: var(--space-1) var(--space-4);
		cursor: pointer;
	}
	.sites button.on { background: var(--accent); border-color: var(--accent); color: white; }

	.who { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: end; gap: var(--space-3); }
	.who :global(.text-field) { margin: 0; }

	.recent { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--space-2); }
	.recent label {
		display: grid;
		grid-template-columns: auto 3rem 1fr;
		align-items: center;
		gap: var(--space-3);
		padding: var(--space-2) var(--space-3);
		border: 1px solid var(--border-subtle);
		border-radius: var(--radius-md, 8px);
		cursor: pointer;
	}
	.recent label.on { border-color: var(--accent); box-shadow: 0 0 0 1px var(--accent); }
	.recent img, .ph { width: 3rem; height: 3rem; object-fit: cover; border-radius: 6px; display: grid; place-items: center; background: rgb(255 255 255 / 0.08); }
	.what { display: grid; min-width: 0; }
	.title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.go { display: flex; justify-content: flex-end; }

	.card { border: 1px solid var(--border-subtle); border-radius: var(--radius-lg, 12px); overflow: hidden; }
	.shot { display: block; width: 100%; max-height: 22rem; object-fit: cover; object-position: top; border-bottom: 1px solid var(--border-subtle); }
	.body { padding: var(--space-4); display: grid; gap: var(--space-3); }
	.body a { color: inherit; }
	.tags { display: flex; flex-wrap: wrap; gap: var(--space-1); }
	.tags span { font-size: var(--fs-sm); padding: 0 var(--space-2); border-radius: 999px; background: rgb(255 255 255 / 0.12); }
	.facts { margin: 0; display: grid; gap: var(--space-1); font-size: var(--fs-sm); }
	.facts div { display: flex; gap: var(--space-2); }
	.facts dt { min-width: 6rem; color: var(--text-muted); }
	.facts dd { margin: 0; }
	.text, .json {
		margin: 0;
		max-height: 14rem;
		overflow: auto;
		padding: var(--space-3);
		border-radius: var(--radius-md, 8px);
		background: rgb(255 255 255 / 0.08);
		font-size: var(--fs-sm);
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}
	.link { justify-self: start; font: inherit; font-size: var(--fs-sm); color: inherit; background: none; border: 0; padding: 0; text-decoration: underline; cursor: pointer; }

	.keycard { display: grid; gap: var(--space-3); padding: var(--space-4); border: 1px solid var(--border-strong); border-radius: var(--radius-lg, 12px); }
	.keyrow { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: var(--space-4); align-items: center; }
	.thumb { width: 7rem; aspect-ratio: 4 / 3; object-fit: cover; object-position: top; border-radius: 8px; border: 1px solid var(--border-subtle); }
	.keytext { display: grid; gap: var(--space-1); min-width: 0; }
	.keyhead { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--space-2); }
	.pill { font-size: var(--fs-xs); padding: 0 var(--space-2); border-radius: 999px; border: 1px solid var(--border-strong); white-space: nowrap; }
	.token { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); }
	.token code { font-size: var(--fs-md); user-select: all; }
	details summary { cursor: pointer; font-size: var(--fs-sm); }
	details pre { margin: var(--space-2) 0 0; padding: var(--space-3); border-radius: var(--radius-md, 8px); background: rgb(255 255 255 / 0.08); font-size: var(--fs-sm); overflow: auto; }
	.claimrow { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: var(--space-4); padding-top: var(--space-3); border-top: 1px solid var(--border-subtle); }
	.claimrow > div { display: grid; gap: var(--space-1); }
	.fine { margin-top: calc(var(--space-1) * -1); }

	.muted { color: var(--text-muted); }
	.small { font-size: var(--fs-sm); }
	footer a { color: inherit; }

	@media (max-width: 600px) {
		.start { padding: var(--space-6) var(--space-4); }
		.keyrow, .claimrow { grid-template-columns: 1fr; }
		.thumb { width: 100%; }
		h1 { font-size: var(--fs-2xl); }
	}
</style>
