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
	import { Button, Checkbox, Chip, Notice, Switch, TextField } from '$lib/components/ui';
	import type { SourceInfo, SourceLinkView, SourceScope } from '$lib/source-links';
	import type { SourceStatus } from '$lib/source-status';

	interface Props {
		info: SourceInfo;
		link?: SourceLinkView;
		survey?: Survey;
		status?: SourceStatus;
		busy?: boolean;
		/** Sources linked by signing in: whether that is set up here, and how to begin it. */
		connectReady?: boolean;
		onconnect?: (input: string) => unknown;
		onlink: (given: LinkGiven) => unknown;
		onunlink: () => unknown;
		onsurvey: () => unknown;
	}

	let { info, link, survey, status, busy = false, connectReady = false, onconnect, onlink, onunlink, onsurvey }: Props = $props();
	const connects = $derived(info.ask.kind === 'connect');
	let input = $state('');
	function begin() {
		void onconnect?.(input.trim());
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
	// What was saved comes back into the form whenever it changes.
	$effect(() => {
		account = link?.account ?? '';
		urls = (link?.urls ?? []).join('\n');
		places = link?.scope.places ?? [];
		tags = (link?.scope.tags ?? []).join(', ');
		from = link?.scope.from?.slice(0, 10) ?? '';
		to = link?.scope.to?.slice(0, 10) ?? '';
		pictures = link?.scope.pictures !== false;
	});
	const everyPlace = $derived(!places.length);

	function scope(): SourceScope {
		const chosen: SourceScope = {};
		if (places.length) chosen.places = places;
		const tagList = tags.split(',').map((tag) => tag.trim()).filter(Boolean);
		if (tagList.length) chosen.tags = tagList;
		if (from) chosen.from = from;
		if (to) chosen.to = to;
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
	const copied = $derived(status?.documents ? `${count(status.documents)} copied${status.syncing ? ', copying now' : status.synced ? `, last checked ${when(status.synced)}` : ''}.` : '');
</script>

<article class="source" class:private={info.private}>
	<header>
		<h3><span aria-hidden="true">{info.icon}</span> {info.name}</h3>
		{#if info.private}<Chip variant="soft" title="This source reads data that is private on Readwise">Private source, only you can see it</Chip>{/if}
		{#if linked}<Chip variant="soft">Linked</Chip>{/if}
	</header>

	<dl class="disclosure">
		<dt>What is read</dt>
		<dd>{info.reads}</dd>
		<dt>What is kept</dt>
		<dd>{info.keeps}</dd>
		<dt>Never</dt>
		<dd>{info.never}</dd>
	</dl>

	{#if connects}
		<div class="connect">
			{#if linked}
				<p>Signed in as <strong>{link?.account}</strong>{link?.connected ? '' : ', but the sign-in needs doing again'}.</p>
			{:else if connectReady}
				{#if info.ask.input}
					<TextField label={info.ask.label} placeholder={info.ask.placeholder} bind:value={input} autocomplete="off" spellcheck="false" />
				{/if}
			{:else}
				<p class="muted">Signing in to {info.name} isn’t set up here yet.</p>
			{/if}
			{#if connectReady && (!linked || !link?.connected || info.ask.input)}
				<div class="actions">
					<Button variant={linked ? 'quiet' : 'primary'} disabled={busy || (!!info.ask.input && !linked && !input.trim())} onclick={begin}>{linked ? 'Sign in again' : `Connect ${info.name}`}</Button>
					{#if !linked}<span class="muted">You’ll sign in on {info.name}’s own page, then come back here.</span>{/if}
				</div>
			{/if}
			{#if linked && info.ask.input}
				<TextField label={`To sign in again, your ${info.ask.label.toLowerCase()}`} placeholder={info.ask.placeholder} bind:value={input} autocomplete="off" spellcheck="false" />
			{/if}
		</div>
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

			<fieldset class="include">
				<legend>What to include</legend>
				<p class="muted">Everything, unless you narrow it here.</p>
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
			</fieldset>
		{/if}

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

	.disclosure {
		display: grid;
		grid-template-columns: max-content 1fr;
		gap: var(--space-1) var(--space-3);
		margin: 0;
		font-size: 0.9rem;
	}

	.disclosure dt {
		color: var(--text-muted);
	}

	.disclosure dd {
		margin: 0;
	}

	@media (max-width: 34rem) {
		.disclosure {
			grid-template-columns: 1fr;
		}

		.disclosure dd {
			margin-bottom: var(--space-2);
		}
	}

	form,
	.connect,
	.include {
		display: grid;
		gap: var(--space-3);
		min-width: 0;
	}

	.include {
		margin: 0;
		padding: var(--space-3);
		border: 1px solid var(--border);
		border-radius: var(--radius-sm, 6px);
	}

	legend {
		padding: 0 var(--space-1);
		font-weight: 600;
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
