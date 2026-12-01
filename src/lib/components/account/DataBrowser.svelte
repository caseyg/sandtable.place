<script lang="ts" module>
	/** A document in the list, as `/api/sources/items` answers it: a search hit with what is kept for it in brief. */
	export interface BrowseItem {
		key: string;
		source: string;
		kind: string;
		title: string;
		url: string;
		date?: string;
		site?: string;
		author?: string;
		excerpt?: string;
		image?: string;
		tags: string[];
		places: string[];
		private: boolean;
		highlights: number;
		length: number;
		textFrom?: 'source' | 'page';
		likeness: boolean;
		pictureLikeness: boolean;
		pictureKept: boolean;
		pictureRead: boolean;
	}

	export interface Likeness { made: boolean; failed?: boolean; at?: string; dimensions: number; first?: number[]; model?: string }

	/** One document whole, as `/api/sources/items?key=` answers it. */
	export interface StoredItem {
		key: string; source: string; id: string; kind: string; title: string; url: string; openUrl?: string; summary?: string; author?: string; site?: string; image?: string;
		tags: string[]; places: string[]; created?: string; updated?: string; published?: string; private: boolean; extra: Record<string, unknown>; links: string[];
		text: string; textFrom?: 'source' | 'page'; characters: number; words: number;
		highlights: { id: string; text: string; note?: string; created?: string; tags?: string[] }[];
		picture?: { words: string; about: string; model: string | null; at: string };
		pictureFile?: { kept: true; hash: string; type: string; bytes: number; at: string } | { kept: false; why?: string; at: string };
		likeness: { words?: Likeness; picture?: Likeness };
		copied: string; pageRead?: string;
	}

	export interface SourceCount { source: string; name: string; icon: string; documents: number; withText?: number; embedded?: number; highlights?: number }
</script>

<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import { Button, Chip, Disclosure, JsonView, Notice, SegmentedPill, Spinner, TextField } from '$lib/components/ui';
	import type { Segment } from '$lib/components/ui';

	interface Props {
		/** The source to open on, or every source. */
		source?: string;
		/** The document to open on, by key. */
		item?: string;
		/** Keeps the address in step with what is open, so it can be shared with oneself or reloaded. */
		onplace?: (place: { source?: string; item?: string }) => void;
	}

	let { source: startSource, item: startItem, onplace }: Props = $props();

	const PAGE = 40;
	let source = $state(untrack(() => startSource ?? ''));
	let query = $state('');
	let asked = $state('');
	let items = $state<BrowseItem[]>([]);
	let total = $state(0);
	let loading = $state(true);
	let more = $state(false);
	let problem = $state('');
	let counts = $state<SourceCount[]>([]);

	let openKey = $state(untrack(() => startItem ?? ''));
	let open = $state<{ item: StoredItem; raw: string | null; rawBytes: number } | null>(null);
	let opening = $state(false);
	let openProblem = $state('');
	let wholeText = $state(false);

	const named = (id: string) => counts.find((one) => one.source === id);
	const number = (value: number) => value.toLocaleString('en-US');
	const day = (iso?: string) => (iso ? new Date(iso).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' }) : '');
	const time = (iso?: string) => (iso ? new Date(iso).toLocaleString('en-US', { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '');
	const size = (bytes: number) => (bytes < 1024 ? `${bytes} bytes` : bytes < 1024 * 1024 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);
	const picture = (url: string) => `/api/sources?picture=${encodeURIComponent(url)}`;
	const TEXT_SHOWN = 6000;

	const segments = $derived<Segment[]>([
		{ label: 'Everything', value: '', count: counts.reduce((sum, one) => sum + one.documents, 0) || undefined },
		...counts.filter((one) => one.documents > 0 || one.source === source).map((one) => ({ label: one.name, icon: one.icon, value: one.source, count: one.documents }))
	]);
	const chosen = $derived(source ? named(source) : undefined);
	const exportHref = $derived(source ? `/api/sources/export?source=${encodeURIComponent(source)}` : '/api/sources/export');

	async function json<T>(path: string): Promise<T> {
		const response = await fetch(path, { credentials: 'same-origin', cache: 'no-store' });
		const body = (await response.json().catch(() => ({}))) as T & { error?: string };
		if (!response.ok) throw new Error(body.error || 'That didn’t load. Try again in a moment.');
		return body;
	}

	async function list(append = false) {
		problem = '';
		loading = true;
		try {
			const params = new URLSearchParams({ limit: String(PAGE), offset: String(append ? items.length : 0) });
			if (source) params.set('source', source);
			if (asked) params.set('q', asked);
			const page = await json<{ available?: boolean; total: number; items: BrowseItem[] }>(`/api/sources/items?${params}`);
			if (page.available === false) problem = 'What is kept can’t be read right now. Try again in a moment.';
			items = append ? [...items, ...page.items] : page.items;
			total = page.total;
			more = items.length < page.total;
		} catch (cause) {
			problem = (cause as Error).message;
		} finally {
			loading = false;
		}
	}

	async function show(key: string) {
		openKey = key;
		wholeText = false;
		openProblem = '';
		onplace?.({ source: source || undefined, item: key || undefined });
		if (!key) { open = null; return; }
		opening = true;
		try {
			open = await json(`/api/sources/items?key=${encodeURIComponent(key)}`);
		} catch (cause) {
			open = null;
			openProblem = (cause as Error).message;
		} finally {
			opening = false;
		}
	}

	function choose(value: string) {
		if (value === source) return;
		source = value;
		onplace?.({ source: value || undefined, item: openKey || undefined });
		void list();
	}

	function search(event: SubmitEvent) {
		event.preventDefault();
		asked = query.trim();
		void list();
	}

	/** One document as a file of its own: everything shown here, and the service's record. */
	function downloadOne() {
		if (!open) return;
		let raw: unknown = open.raw;
		try { raw = open.raw ? JSON.parse(open.raw) : null; } catch { /* cut short: kept as text */ }
		const blob = new Blob([JSON.stringify({ ...open.item, asSent: raw }, null, '\t')], { type: 'application/json' });
		const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `${open.item.key.replace(/[^\w.-]+/g, '-')}.json` });
		link.click();
		setTimeout(() => URL.revokeObjectURL(link.href), 1000);
	}

	onMount(() => {
		void json<{ sources?: SourceCount[] }>('/api/sources').then((status) => (counts = status.sources ?? [])).catch(() => {});
		void list();
		if (openKey) void show(openKey);
	});

	const textFrom = (value?: 'source' | 'page') => (value === 'page' ? 'the page it links to' : 'the service');
	const facts = (item: BrowseItem) => [named(item.source)?.name ?? item.source, item.kind, item.site, day(item.date)].filter(Boolean).join(' · ');
	const extras = $derived(open ? Object.entries(open.item.extra).filter(([, value]) => value !== '' && value !== null && value !== undefined) : []);
</script>

<div class="browser" class:reading={!!openKey}>
	<div class="bar">
		<SegmentedPill size="md" compact label="Sources" segments={segments} value={source} onValueChange={choose} />
		<form class="find" role="search" onsubmit={search}>
			<TextField label="Find in what is kept" hideLabel placeholder="Find in what is kept" type="search" bind:value={query} />
			<Button type="submit" variant="secondary">Find</Button>
		</form>
	</div>

	<div class="summary">
		<p>
			{#if loading && !items.length}Looking…{:else}
				<strong>{number(total)}</strong> {asked ? `found for “${asked}”` : `item${total === 1 ? '' : 's'}`}{chosen ? ` from ${chosen.name}` : ''}.
				{#if chosen && !asked && chosen.withText !== undefined}
					<span class="muted">{number(chosen.withText ?? 0)} with text, {number(chosen.embedded ?? 0)} with likeness{chosen.highlights ? `, ${number(chosen.highlights)} highlights` : ''}.</span>
				{/if}
			{/if}
		</p>
		<div class="downloads">
			<Button href={exportHref} size="sm" variant="secondary">Download {chosen ? `${chosen.name}’s copy` : 'everything'}</Button>
			<Button href={`${exportHref}${exportHref.includes('?') ? '&' : '?'}likeness`} size="sm" variant="quiet">With likeness numbers</Button>
		</div>
	</div>

	{#if problem}<Notice tone="error" role="alert">{problem}</Notice>{/if}

	<div class="panes">
		<section class="list" aria-label="Items kept">
			{#if !loading && !items.length && !problem}
				<p class="muted empty">{asked ? 'Nothing kept has those words.' : 'Nothing has been copied yet. Link a source on your account page and press Start copying.'}</p>
			{/if}
			<ul>
				{#each items as item (item.key)}
					<li>
						<button type="button" class="row" class:current={item.key === openKey} aria-current={item.key === openKey ? 'true' : undefined} onclick={() => show(item.key)}>
							{#if item.image && item.pictureKept}
								<img src={picture(item.image)} alt="" loading="lazy" />
							{:else}
								<span class="thumb" aria-hidden="true">{named(item.source)?.icon ?? '🔗'}</span>
							{/if}
							<span class="words">
								<span class="title">{item.title || item.url}</span>
								<span class="meta">{facts(item)}</span>
								<span class="kept">
									{#if item.length}<span>Text{item.textFrom === 'page' ? ' (page)' : ''}</span>{/if}
									{#if item.highlights}<span>{item.highlights} highlight{item.highlights === 1 ? '' : 's'}</span>{/if}
									{#if item.pictureKept}<span>Picture</span>{/if}
									{#if item.pictureRead}<span>Picture words</span>{/if}
									{#if item.likeness || item.pictureLikeness}<span>Likeness</span>{/if}
									{#if item.private}<span class="private">Private</span>{/if}
								</span>
							</span>
						</button>
					</li>
				{/each}
			</ul>
			{#if loading && items.length}<p class="muted"><Spinner label="Loading more" /> Loading more…</p>{/if}
			{#if more && !loading}<Button variant="quiet" onclick={() => list(true)}>Show more ({number(total - items.length)} left)</Button>{/if}
		</section>

		<section class="item" aria-label="What is kept for this item" aria-busy={opening}>
			{#if openKey}
				<div class="back"><Button variant="quiet" size="sm" onclick={() => show('')}>← Back to the list</Button></div>
			{/if}
			{#if openProblem}
				<Notice tone="error" role="alert">{openProblem}</Notice>
			{:else if opening && !open}
				<p class="muted"><Spinner label="Opening" /> Opening…</p>
			{:else if open}
				{@const item = open.item}
				<header>
					<p class="eyebrow">{named(item.source)?.icon ?? ''} {named(item.source)?.name ?? item.source} · {item.kind}{item.private ? ' · private' : ''}</p>
					<h2>{item.title || item.url}</h2>
					<div class="actions">
						<Button href={item.openUrl ?? item.url} size="sm" variant="secondary" target="_blank" rel="noreferrer noopener">Open the original</Button>
						<Button size="sm" variant="quiet" onclick={downloadOne}>Download this item</Button>
					</div>
				</header>

				<h3>About it</h3>
				<dl class="facts">
					<dt>Key</dt><dd><code>{item.key}</code></dd>
					<dt>Address</dt><dd><a href={item.url} target="_blank" rel="noreferrer noopener">{item.url}</a></dd>
					{#if item.openUrl && item.openUrl !== item.url}<dt>On {named(item.source)?.name ?? item.source}</dt><dd><a href={item.openUrl} target="_blank" rel="noreferrer noopener">{item.openUrl}</a></dd>{/if}
					{#if item.author}<dt>By</dt><dd>{item.author}</dd>{/if}
					{#if item.site}<dt>Site</dt><dd>{item.site}</dd>{/if}
					{#if item.created}<dt>Saved</dt><dd>{time(item.created)}</dd>{/if}
					{#if item.published}<dt>Published</dt><dd>{day(item.published)}</dd>{/if}
					{#if item.updated}<dt>Changed</dt><dd>{time(item.updated)}</dd>{/if}
					{#if item.places.length}<dt>In</dt><dd class="chips">{#each item.places as place (place)}<Chip variant="soft">{place}</Chip>{/each}</dd>{/if}
					{#if item.tags.length}<dt>Tags</dt><dd class="chips">{#each item.tags as tag (tag)}<Chip variant="soft">{tag}</Chip>{/each}</dd>{/if}
					<dt>Who sees it</dt><dd>{item.private ? 'Private on the service. Only you, here.' : 'Public on the service. Only you can search your copy here.'}</dd>
					<dt>Last copied</dt><dd>{time(item.copied)}</dd>
					{#if item.pageRead}<dt>Page read</dt><dd>{time(item.pageRead)}</dd>{/if}
					{#each extras as [name, value] (name)}<dt>{name}</dt><dd>{String(value)}</dd>{/each}
				</dl>
				{#if item.summary}<p class="quote">{item.summary}</p>{/if}

				<h3>Text</h3>
				{#if item.text}
					<p class="muted">{number(item.words)} words from {textFrom(item.textFrom)}. Searched when you look for things from a table.</p>
					<pre class="text">{wholeText ? item.text : item.text.slice(0, TEXT_SHOWN)}{!wholeText && item.text.length > TEXT_SHOWN ? '…' : ''}</pre>
					{#if item.text.length > TEXT_SHOWN && !wholeText}<Button variant="quiet" size="sm" onclick={() => (wholeText = true)}>Show all {number(item.characters)} characters</Button>{/if}
				{:else}
					<p class="muted">No text is kept for this one, only what is above.</p>
				{/if}

				{#if item.highlights.length}
					<h3>Highlights</h3>
					<ol class="highlights">
						{#each item.highlights as highlight (highlight.id)}
							<li><blockquote>{highlight.text}</blockquote>{#if highlight.note}<p class="muted">{highlight.note}</p>{/if}</li>
						{/each}
					</ol>
				{/if}

				{#if item.image}
					<h3>Picture</h3>
					{#if item.pictureFile?.kept}
						<img class="picture" src={picture(item.image)} alt={item.picture?.about || ''} />
						<p class="muted">A copy is kept here: {item.pictureFile.type}, {size(item.pictureFile.bytes)}, fetched {day(item.pictureFile.at)}.</p>
					{:else}
						<p class="muted">No copy is kept here{item.pictureFile?.why ? `: ${item.pictureFile.why}` : ' yet'}.</p>
					{/if}
					<dl class="facts">
						<dt>From</dt><dd><a href={item.image} target="_blank" rel="noreferrer noopener">{item.image}</a></dd>
						{#if item.picture}
							<dt>Words in it</dt><dd>{item.picture.words || 'None found.'}</dd>
							<dt>What it shows</dt><dd>{item.picture.about || 'Not described.'}</dd>
							<dt>Read by</dt><dd><code>{item.picture.model?.replace(/#\d+$/, '') ?? 'unknown'}</code>, {day(item.picture.at)}</dd>
						{:else}
							<dt>Read</dt><dd>Not yet. Reading pictures is in your AI settings.</dd>
						{/if}
					</dl>
				{/if}

				<h3>Likeness</h3>
				<p class="muted">A list of numbers that places this item near things like it, for Find similar on a table. It isn’t readable on its own.</p>
				{#if item.likeness.words || item.likeness.picture}
					<dl class="facts">
						{#each [['Its words', item.likeness.words], ['Its picture', item.likeness.picture]] as const as [label, vector] (label)}
							{#if vector}
								<dt>{label}</dt>
								<dd>
									{#if vector.made}
										{number(vector.dimensions)} numbers from <code>{vector.model}</code>, made {day(vector.at)}.
										<code class="numbers">[{vector.first?.join(', ')}, …]</code>
									{:else}
										{vector.failed ? 'Couldn’t be worked out.' : 'Not worked out yet.'}
									{/if}
								</dd>
							{/if}
						{/each}
					</dl>
				{:else}
					<p>None yet. Finding similar is in your AI settings.</p>
				{/if}

				<Disclosure>
					{#snippet summary()}As {named(item.source)?.name ?? item.source} sent it{open?.rawBytes ? ` (${size(open.rawBytes)})` : ''}{/snippet}
					{#if open.raw}
						<JsonView text={open.raw} label="The record as the service sent it" />
					{:else}
						<p class="muted">No record from the service is kept for this one.</p>
					{/if}
				</Disclosure>
			{:else}
				<p class="muted hint">Choose an item to see everything kept for it: its text, picture, likeness and the record as the service sent it.</p>
			{/if}
		</section>
	</div>
</div>

<style>
	.browser {
		display: grid;
		gap: var(--space-3);
		min-width: 0;
	}

	.bar {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-2) var(--space-3);
		min-width: 0;
	}

	.bar :global(.segmented-pill) {
		max-width: 100%;
		overflow-x: auto;
	}

	.find {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		flex: 1 1 16rem;
		max-width: 26rem;
	}

	.find :global(.text-field) {
		flex: 1;
		margin: 0;
	}

	.summary {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-2);
	}

	.summary p {
		margin: 0;
	}

	.downloads,
	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2);
	}

	.muted {
		color: var(--text-muted);
	}

	.panes {
		display: grid;
		grid-template-columns: minmax(0, 22rem) minmax(0, 1fr);
		gap: var(--space-4);
		align-items: start;
	}

	.list {
		display: grid;
		gap: var(--space-2);
		max-height: calc(100vh - 12rem);
		overflow: auto;
		position: sticky;
		top: var(--space-3);
		border: 1px solid var(--border);
		border-radius: var(--radius-md, 10px);
		padding: var(--space-1);
	}

	.list ul {
		margin: 0;
		padding: 0;
		list-style: none;
	}

	.empty {
		padding: var(--space-3);
	}

	.row {
		display: grid;
		grid-template-columns: 2.75rem minmax(0, 1fr);
		gap: var(--space-2);
		width: 100%;
		padding: var(--space-2);
		border: 0;
		border-radius: calc(var(--radius-md, 10px) - 4px);
		background: none;
		color: inherit;
		font: inherit;
		text-align: left;
		cursor: pointer;
	}

	.row:hover {
		background: var(--surface-sunken);
	}

	.row.current {
		background: var(--surface-sunken);
		box-shadow: inset 2px 0 0 var(--text-primary);
	}

	.row img,
	.thumb {
		width: 2.75rem;
		height: 2.75rem;
		border-radius: 6px;
		object-fit: cover;
		background: var(--surface-sunken);
	}

	.thumb {
		display: grid;
		place-items: center;
		font-size: 1.2rem;
	}

	.words {
		display: grid;
		gap: 2px;
		min-width: 0;
	}

	.title {
		overflow: hidden;
		font-weight: 500;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.meta,
	.kept {
		overflow: hidden;
		color: var(--text-muted);
		font-size: var(--fs-sm);
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.kept span + span::before {
		content: ' · ';
	}

	.private {
		font-style: italic;
	}

	.item {
		display: grid;
		gap: var(--space-2);
		min-width: 0;
	}

	.item > p {
		margin: 0;
	}

	.item > p.muted {
		font-size: var(--fs-sm);
	}

	.item header {
		display: grid;
		gap: var(--space-2);
	}

	.eyebrow {
		margin: 0;
		color: var(--text-muted);
		font-size: var(--fs-sm);
	}

	h2 {
		margin: 0;
		font-size: 1.35rem;
		overflow-wrap: anywhere;
	}

	h3 {
		margin: var(--space-3) 0 0;
		font-size: 1rem;
	}

	.facts {
		display: grid;
		grid-template-columns: max-content minmax(0, 1fr);
		gap: var(--space-1) var(--space-3);
		margin: 0;
		font-size: 0.92rem;
	}

	.facts dt {
		color: var(--text-muted);
	}

	.facts dd {
		margin: 0;
		overflow-wrap: anywhere;
	}

	.chips {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-1);
	}

	.quote,
	.highlights blockquote {
		margin: 0;
		padding-left: var(--space-3);
		border-left: 2px solid var(--border);
	}

	.highlights {
		display: grid;
		gap: var(--space-2);
		margin: 0;
		padding-left: var(--space-4);
	}

	.highlights p {
		margin: var(--space-1) 0 0;
		font-size: var(--fs-sm);
	}

	.text {
		max-height: 24rem;
		margin: 0;
		padding: var(--space-3);
		overflow: auto;
		border-radius: var(--radius-md, 10px);
		background: var(--surface-sunken);
		font-family: inherit;
		font-size: 0.92rem;
		line-height: 1.5;
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}

	.picture {
		max-width: 100%;
		max-height: 22rem;
		border-radius: var(--radius-md, 10px);
		justify-self: start;
	}

	.numbers {
		display: block;
		margin-top: var(--space-1);
		color: var(--text-muted);
		font-size: var(--fs-sm);
		overflow-wrap: anywhere;
	}

	.hint {
		padding: var(--space-4) 0;
	}

	.back {
		display: none;
	}

	/* A phone: the list, or one item with a way back to it. */
	@media (max-width: 48rem) {
		.panes {
			grid-template-columns: minmax(0, 1fr);
		}

		.list {
			position: static;
			max-height: none;
			border: 0;
			padding: 0;
		}

		.reading .list,
		.browser:not(.reading) .item {
			display: none;
		}

		.back {
			display: block;
		}
	}
</style>
