<script lang="ts" module>
	/** What a look at a source found, as the account page is told it. */
	export interface Survey {
		items: number;
		pictures: number;
		approximate?: boolean;
		places?: { id: string; name: string; count?: number }[];
		tags?: { name: string; count?: number }[];
		earliest?: string;
		problem?: string;
	}

	export interface LinkGiven { account?: string; urls?: string[]; token?: string; scope: import('$lib/source-links').SourceScope }
</script>

<script lang="ts">
	import { Button, Checkbox, Chip, Disclosure, Notice, Switch, TextField } from '$lib/components/ui';
	import SegmentedPill from '$lib/components/ui/SegmentedPill.svelte';
	import { DEFAULT_SPAN, SPANS, spanFrom, type SourceInfo, type SourceLinkView, type SourceScope, type SourceSpan } from '$lib/source-links';
	import type { SourceStatus } from '$lib/source-status';
	import { untrack } from 'svelte';

	interface Props {
		info: SourceInfo;
		link?: SourceLinkView;
		survey?: Survey;
		status?: SourceStatus;
		busy?: boolean;
		/** Sources linked by signing in: whether that is set up here, and how to begin it. */
		connectReady?: boolean;
		/** Begins signing in, with what to include once it is linked (how far back). */
		onconnect?: (input: string, scope: SourceScope) => unknown;
		onlink: (given: LinkGiven) => unknown;
		onunlink: () => unknown;
		onsurvey: () => unknown;
	}

	const MASTODON_SERVERS = ['mastodon.social', 'social.coop', 'hachyderm.io', 'mastodon.online', 'fosstodon.org', 'mas.to', 'infosec.exchange', 'mstdn.social'];

	let { info, link, survey, status, busy = false, connectReady = false, onconnect, onlink, onunlink, onsurvey }: Props = $props();
	const connects = $derived(info.ask.kind === 'connect');
	/** Signing in again while still signed in: the box and button open on asking. */
	let again = $state(false);
	/** What they are known as there, to sign in again with: a Bluesky handle, a Mastodon server. */
	const knownAs = (value?: string) => (info.id === 'mastodon' ? value?.split('@').pop() : value) ?? '';
	let input = $state(untrack(() => knownAs(link?.account)));
	/** Offered as they type: what they signed in with before, and for Mastodon some large servers. */
	const known = $derived([...new Set([knownAs(link?.account), ...(info.id === 'mastodon' ? MASTODON_SERVERS : [])].filter(Boolean))]);
	function begin() {
		void onconnect?.(input.trim(), scope());
	}

	const linked = $derived(!!link);
	let account = $state('');
	let urls = $state('');
	let token = $state('');
	let places = $state<string[]>([]);
	let tags = $state('');
	let from = $state('');
	let to = $state('');
	let pictures = $state(true);
	const day = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
	/** How far back, and the start it set: it holds while the start is left as it set it. */
	let span = $state<SourceSpan>(DEFAULT_SPAN);
	let spanStart = $state('');
	// What was saved comes back into the form whenever it changes.
	$effect(() => {
		account = link?.account ?? '';
		urls = (link?.urls ?? []).join('\n');
		places = link?.scope.places ?? [];
		tags = (link?.scope.tags ?? []).join(', ');
		// A new source starts at the default span; one linked before this was asked, with no dates, has everything.
		const start = link ? link.scope.from?.slice(0, 10) ?? '' : spanFrom(DEFAULT_SPAN) ?? '';
		from = spanStart = start;
		to = link?.scope.to?.slice(0, 10) ?? '';
		pictures = link?.scope.pictures !== false;
		span = link ? link.scope.span ?? 'all' : DEFAULT_SPAN;
	});
	/** The span still in force, or none once dates are picked by hand. */
	const shownSpan = $derived<SourceSpan | ''>(from === spanStart && !to && (span === 'all' ? !from : !!from) ? span : '');
	function pickSpan(next: string) {
		span = next as SourceSpan;
		from = spanStart = spanFrom(span) ?? '';
		to = '';
	}
	const spanHint = $derived(
		shownSpan === 'all' ? 'Everything you’ve saved there, and whatever you save from now on.'
		: shownSpan ? `What you saved since ${day(from)}, and whatever you save from now on.${linked ? '' : ' You can reach further back later.'}`
		: 'The dates picked below.'
	);
	const everyPlace = $derived(!places.length);
	/** What is chosen, in a few words: everything, or how it is narrowed. */
	const chosen = $derived.by(() => {
		const parts = [
			!everyPlace && survey?.places?.length ? `${places.length} of ${survey.places.length} ${(info.placesLabel ?? 'places').toLowerCase()}` : '',
			tags.trim() ? `tagged ${tags.split(',').map((tag) => tag.trim()).filter(Boolean).join(', ')}` : '',
			shownSpan && shownSpan !== 'all' ? `${SPANS.find((one) => one.id === shownSpan)?.label.toLowerCase()} (since ${day(from)})` : from && to ? `${day(from)} to ${day(to)}` : from ? `since ${day(from)}` : to ? `until ${day(to)}` : '',
			pictures ? '' : 'no picture reading'
		].filter(Boolean);
		return parts.length ? parts.join(', ') : 'everything';
	});

	function scope(): SourceScope {
		const chosen: SourceScope = {};
		if (places.length) chosen.places = places;
		const tagList = tags.split(',').map((tag) => tag.trim()).filter(Boolean);
		if (tagList.length) chosen.tags = tagList;
		if (from) chosen.from = from;
		if (to) chosen.to = to;
		if (shownSpan) chosen.span = shownSpan;
		if (!pictures) chosen.pictures = false;
		return chosen;
	}

	function save(event: SubmitEvent) {
		event.preventDefault();
		const given: LinkGiven = { scope: scope() };
		if (info.ask.kind === 'account') given.account = account;
		if (info.ask.kind === 'urls') given.urls = urls.split(/\s+/).filter(Boolean);
		if (info.ask.kind === 'token' && token.trim()) given.token = token.trim();
		void onlink(given);
		token = '';
	}

	function togglePlace(id: string, on: boolean) {
		const all = survey?.places?.map((place) => place.id) ?? [];
		const current = places.length ? places : all;
		const next = on ? [...new Set([...current, id])] : current.filter((one) => one !== id);
		// Every place ticked is the same as none chosen: everything, including places made later.
		places = next.length === all.length ? [] : next;
	}

	const count = (value: number) => value.toLocaleString('en-US');
	const when = (iso: string) => new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
	/** Linked, but missing what copying needs (a sign-in, a token): the copy is kept and nothing new comes in. */
	const paused = $derived(linked && (status?.configured === false || (connects && !link?.connected) || (info.ask.kind === 'token' && !link?.hasToken)));
	const copied = $derived(status?.documents ? `${count(status.documents)} copied${paused ? ', nothing new until it’s set up again' : status.syncing ? ', copying now' : status.synced ? `, last checked ${when(status.synced)}` : ''}.` : '');
</script>

{#snippet howFar()}
	<div class="how-far" role="group" aria-labelledby="{info.id}-how-far">
		<p class="label" id="{info.id}-how-far">How far back to copy</p>
		<SegmentedPill segments={SPANS.map((one) => ({ label: one.short, ariaLabel: one.label, value: one.id }))} size="md" tone="quiet" label="How far back to copy" value={shownSpan} onValueChange={pickSpan} />
		<p class="muted small">{spanHint}</p>
	</div>
{/snippet}

<article class="source" class:private={info.private}>
	<header>
		<h3><span aria-hidden="true">{info.icon}</span> {info.name}</h3>
		{#if info.private}<Chip variant="soft" title="This source reads data that is private on Readwise">Private, only you see it</Chip>{/if}
		{#if paused}<Chip variant="soft">Needs signing in</Chip>{:else if linked}<Chip variant="soft">Linked</Chip>{/if}
	</header>

	<!-- What is read, kept and never touched: one line until opened. -->
	<Disclosure>
		{#snippet summary()}What Sandtable reads from {info.name}, and what it never does{/snippet}
		<dl class="facts">
			<dt>What is read</dt>
			<dd>{info.reads}</dd>
			<dt>What is kept</dt>
			<dd>{info.keeps}</dd>
			<dt>Never</dt>
			<dd>{info.never}</dd>
		</dl>
	</Disclosure>

	{#if connects}
		<!-- Signing in: who you are there, and the button, on one line. -->
		{#if link?.connected}
			<div class="signed">
				<p>Signed in as <strong>{link.account || info.name}</strong>.</p>
				{#if connectReady}<Button variant="quiet" size="sm" disabled={busy} onclick={() => (again = !again)}>{again ? 'Cancel' : 'Sign in again'}</Button>{/if}
			</div>
		{:else if linked}
			<p class="warn">
				{#if link?.account}Linked as <strong>{link.account}</strong>, but not{:else}Not{/if} signed in, so nothing new is being copied from {info.name}.
				{connectReady ? '' : `Signing in to ${info.name} isn’t switched on for this site yet.`}
			</p>
		{:else if !connectReady}
			<p class="muted">Signing in to {info.name} isn’t set up here yet.</p>
		{/if}
		{#if connectReady && !linked}{@render howFar()}{/if}
		{#if connectReady && (!link?.connected || again)}
			<form class="sign-in" onsubmit={(event) => (event.preventDefault(), begin())}>
				{#if info.ask.input}
					<TextField label={info.ask.label} placeholder={info.ask.placeholder} bind:value={input} autocomplete={info.id === 'bluesky' ? 'username' : 'url'} spellcheck="false" list="{info.id}-known" />
					<datalist id="{info.id}-known">{#each known as option (option)}<option value={option}></option>{/each}</datalist>
				{/if}
				<Button type="submit" variant="primary" disabled={busy || (!!info.ask.input && !input.trim())}>{linked ? `Sign in to ${info.name}` : `Connect ${info.name}`}</Button>
			</form>
			{#if !linked}<p class="muted small">You’ll sign in on {info.ask.input && info.id === 'mastodon' ? 'your server’s' : `${info.name}’s`} own page, then come back here.</p>{/if}
		{/if}
	{/if}

	{#if !connects || linked}
	<form onsubmit={save}>
		{#if connects}
			<!-- Who they are came from signing in; only what to include is chosen here. -->
		{:else if info.ask.kind === 'account'}
			<TextField label={info.ask.label} placeholder={info.ask.placeholder} bind:value={account} autocomplete="off" spellcheck="false" />
		{:else if info.ask.kind === 'urls'}
			<TextField label={info.ask.label} placeholder={info.ask.placeholder} hint="One per line, up to 20." multiline bind:value={urls} spellcheck="false" />
		{:else}
			{#if linked && !link?.hasToken}<p class="warn">No token is saved, so nothing is being copied from {info.name}. Paste one below and press Save.</p>{/if}
			<TextField label={info.ask.label} placeholder={link?.hasToken ? 'Saved. Paste a new one to replace it.' : info.ask.placeholder} hint="Copy it from readwise.io/access_token. It is never shown again, and removing Readwise deletes it." type="password" mono bind:value={token} autocomplete="off" />
		{/if}

		{#if linked && survey}
			{#if survey.problem}
				<Notice tone="error">{survey.problem}</Notice>
			{:else}
				<p class="found">
					{survey.approximate ? 'About ' : ''}{count(survey.items)} items{survey.pictures ? `, ${count(survey.pictures)} with pictures` : ''}.
					{#if copied}<span class="muted">{copied}</span>{/if}
				</p>
			{/if}

			<!-- What to include: a line saying what is chosen, the choices when opened. -->
			<Disclosure>
				{#snippet summary()}What to include: {chosen}{/snippet}
				<div class="include">
					{@render howFar()}
					{#if info.placesLabel && survey.places?.length}
						<div role="group" aria-label={info.placesLabel}>
							<p class="label">{info.placesLabel}: {everyPlace ? 'all' : `${places.length} of ${survey.places.length}`}</p>
							<ul class="places">
								{#each survey.places as place (place.id)}
									<li>
										<Checkbox checked={everyPlace || places.includes(place.id)} onCheckedChange={(on) => togglePlace(place.id, on)}>
											{place.name}{#if typeof place.count === 'number'}&nbsp;<span class="muted">{count(place.count)}</span>{/if}
										</Checkbox>
									</li>
								{/each}
							</ul>
						</div>
					{/if}
					{#if info.tags}
						<TextField label="Only items with these tags" hint={survey.tags?.length ? `Separated by commas. Yours include ${survey.tags.slice(0, 6).map((tag) => tag.name).join(', ')}.` : 'Separated by commas. Leave empty for everything.'} bind:value={tags} />
					{/if}
					<div class="dates">
						<TextField label="Saved on or after" type="date" bind:value={from} />
						<TextField label="Saved on or before" type="date" bind:value={to} />
					</div>
					<Switch bind:checked={pictures}>Read pictures for their words and likeness</Switch>
				</div>
			</Disclosure>
		{/if}

		{#if !linked && !connects}{@render howFar()}{/if}

		<div class="actions">
			{#if linked || !connects}<Button type="submit" variant={linked ? 'secondary' : 'primary'} disabled={busy}>{linked ? 'Save' : `Link ${info.name}`}</Button>{/if}
			{#if linked}
				<Button variant="quiet" disabled={busy} onclick={onsurvey}>Look again</Button>
				<Button variant="quiet" disabled={busy} onclick={onunlink}>Remove and delete its copy</Button>
			{/if}
		</div>
	</form>
	{/if}
</article>

<style>
	.source {
		display: grid;
		gap: var(--space-3);
		padding: var(--space-4);
		border: 1px solid var(--border);
		border-radius: var(--radius-md, 10px);
	}

	.source.private {
		border-style: dashed;
	}

	header {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		flex-wrap: wrap;
	}

	h3 {
		margin: 0;
		font-size: 1.05rem;
	}

	.facts {
		display: grid;
		grid-template-columns: max-content 1fr;
		gap: var(--space-1) var(--space-3);
		margin: 0;
		font-size: 0.9rem;
	}

	.facts dt {
		color: var(--text-muted);
	}

	.facts dd {
		margin: 0;
	}

	@media (max-width: 34rem) {
		.facts {
			grid-template-columns: 1fr;
		}

		.facts dd {
			margin-bottom: var(--space-2);
		}
	}

	form,
	.include {
		display: grid;
		gap: var(--space-3);
		min-width: 0;
	}

	.include {
		padding: var(--space-2) 0 0;
	}

	/* Signing in: the box grows, the button sits at its end. */
	.sign-in {
		display: flex;
		flex-wrap: wrap;
		align-items: end;
		gap: var(--space-2);
	}

	.sign-in :global(.text-field) {
		flex: 1 1 14rem;
		margin: 0;
	}

	.sign-in :global(.text-field-control) {
		min-height: 2.5rem;
	}

	.signed {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-2) var(--space-3);
	}

	.signed p,
	.warn {
		margin: 0;
	}

	.warn {
		padding: var(--space-2) var(--space-3);
		border-left: 2px solid var(--text-primary);
		background: var(--surface-sunken);
		font-size: var(--fs-sm);
	}

	.small {
		font-size: var(--fs-sm);
	}

	.places {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(min(14rem, 100%), 1fr));
		gap: var(--space-1) var(--space-3);
		max-height: 16rem;
		margin: 0;
		padding: 0;
		overflow: auto;
		list-style: none;
	}

	.label {
		margin: 0 0 var(--space-1);
		font-weight: 500;
	}

	.how-far {
		display: grid;
		justify-items: start;
		gap: var(--space-1);
		min-width: 0;
	}

	.how-far p {
		margin: 0;
	}

	.how-far .label {
		font-size: var(--fs-sm);
	}

	.how-far :global(.segmented-pill) {
		max-width: 100%;
	}

	.dates {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(10rem, 1fr));
		gap: var(--space-3);
	}

	.found,
	.muted {
		margin: 0;
	}

	.muted {
		color: var(--text-muted);
	}

	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2);
	}
</style>
