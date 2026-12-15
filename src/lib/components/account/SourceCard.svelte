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

	export interface LinkGiven { account?: string; urls?: string[]; token?: string; bookmarks?: import('$lib/bookmarks').BookmarkFile; scope: import('$lib/source-links').SourceScope }
</script>

<script lang="ts">
	import SourceLogo from '$lib/components/SourceLogo.svelte';
	import { Button, Checkbox, Chip, Disclosure, Notice, Switch, TextField } from '$lib/components/ui';
	import Icon from '$lib/components/ui/Icon.svelte';
	import SegmentedPill from '$lib/components/ui/SegmentedPill.svelte';
	import ReadwiseHook from './ReadwiseHook.svelte';
	import { costOf, formatDollars, formatDuration } from '$lib/source-estimate';
	import { DEFAULT_SPAN, reachOf, SPANS, spanFrom, type SourceInfo, type SourceLinkView, type SourceScope, type SourceSpan } from '$lib/source-links';
	import type { SourceStatus } from '$lib/source-status';
	import { untrack } from 'svelte';
	import { BOOKMARK_FILE_MAX, isBookmarkFile, packBookmarks, readBookmarks, type BookmarkFile } from '$lib/bookmarks';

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
		/** Saves the link; resolves to an error message when it didn't save. */
		onlink: (given: LinkGiven) => unknown;
		onunlink: () => unknown;
		onsurvey: () => unknown;
		/** Answers a choice reaching back further than a week: yes copies it, no keeps what is copied now. */
		onconfirm?: (accept: boolean) => unknown;
		/** Whether the card is opened past its one-line summary. Supports bind:open. */
		open?: boolean;
		/** Readwise's webhook: whether copying is on, and what its buttons do (`ReadwiseHook`). */
		indexing?: boolean;
		onhook?: (action: 'hook' | 'unhook' | 'hook-secret', secret?: string) => unknown;
		onrefresh?: () => unknown;
		/** Whether the webhook's panel starts open (stories). */
		hookOpen?: boolean;
		/** The site's address the webhook's is shown under (stories); the page's own otherwise. */
		origin?: string;
	}

	const MASTODON_SERVERS = ['mastodon.social', 'social.coop', 'hachyderm.io', 'mastodon.online', 'fosstodon.org', 'mas.to', 'infosec.exchange', 'mstdn.social'];

	let { info, link, survey, status, busy = false, connectReady = false, onconnect, onlink, onunlink, onsurvey, onconfirm, open = $bindable(false), indexing = true, onhook, onrefresh, hookOpen = false, origin }: Props = $props();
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
	/** Dates picked by hand: the date boxes show only then. */
	let custom = $state(false);
	let withPrivate = $state(false);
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
		withPrivate = link?.scope.private === true;
		custom = false;
	});
	/** The span still in force, or none once dates are picked by hand. */
	const shownSpan = $derived<SourceSpan | ''>(from === spanStart && !to && (span === 'all' ? !from : !!from) ? span : '');
	/** The one choice shown: a span, or Custom once dates are picked by hand. */
	const choice = $derived(custom || !shownSpan ? 'custom' : shownSpan);
	function pickSpan(next: string) {
		if (next === 'custom') {
			custom = true;
			return;
		}
		custom = false;
		span = next as SourceSpan;
		from = spanStart = spanFrom(span) ?? '';
		to = '';
	}
	const spanHint = $derived(
		choice === 'custom' ? 'Only what you saved between these dates. Leave one empty to have no limit that way.'
		: choice === 'all' ? 'Everything you’ve saved there, and whatever you save from now on.'
		: `What you saved since ${day(from)}, and whatever you save from now on.`
	);
	/** More than the past week is only copied once the person has seen how much it is, and said yes. */
	const asks = $derived(choice !== 'week');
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
		if (withPrivate && info.id === 'raindrop') chosen.private = true;
		return chosen;
	}

	/** Browser bookmarks: the file chosen, read here, waiting to be saved; and what was wrong with one that wasn't a bookmarks file. */
	let file = $state<BookmarkFile | null>(null);
	let fileTotal = $state(0);
	let fileError = $state('');
	async function chooseFile(event: Event) {
		const input = event.currentTarget as HTMLInputElement;
		const chosen = input.files?.[0];
		file = null;
		fileError = '';
		if (!chosen) return;
		const text = await chosen.text();
		const read = isBookmarkFile(text) ? readBookmarks(text) : null;
		if (!read) {
			fileError = 'That isn’t a bookmarks file. In Chrome’s Bookmark manager, press ⋮ and choose Export bookmarks, then choose the file it saves.';
			input.value = '';
			return;
		}
		file = packBookmarks(read, chosen.name);
		const all = (folder: typeof read): number => folder.items.reduce((sum, item) => sum + ('items' in item ? all(item) : 1), 0);
		fileTotal = all(read);
	}

	/** Why the last Save didn't go through, shown on the card where it was pressed. */
	let saveError = $state('');
	async function save(event: SubmitEvent) {
		event.preventDefault();
		const given: LinkGiven = { scope: scope() };
		if (info.ask.kind === 'account') given.account = account;
		if (info.ask.kind === 'urls') given.urls = urls.split(/\s+/).filter(Boolean);
		if (info.ask.kind === 'token' && token.trim()) given.token = token.trim();
		if (info.ask.kind === 'file' && file) given.bookmarks = file;
		saveError = '';
		const result = await onlink(given);
		// The token stays in the box when it wasn't saved, so it can be fixed rather than pasted again.
		if (typeof result === 'string' && result) saveError = result;
		else {
			token = '';
			file = null;
		}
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
	/** The one line a closed card shows: where it stands, and the most useful number. */
	const brief = $derived.by(() => {
		if (!linked) return connects && !connectReady ? `Signing in to ${info.name} isn’t set up here yet.` : info.ask.kind === 'urls' || info.ask.kind === 'file' ? 'Not added yet.' : 'Not linked yet.';
		const who = info.ask.kind === 'file' && link?.items ? `${count(link.items)} bookmarks` : link?.account && info.ask.kind !== 'urls' ? link.account : info.ask.kind === 'urls' && link?.urls?.length ? `${link.urls.length} ${link.urls.length === 1 ? 'address' : 'addresses'}` : '';
		const state = paused
			? info.ask.kind === 'token' && !link?.hasToken ? 'no token saved, nothing new coming in' : 'nothing new coming in until you sign in again'
			: status?.documents ? `${count(status.documents)} copied${status.syncing ? ', copying now' : status.synced ? `, checked ${when(status.synced)}` : ''}`
			: chosen;
		return [who, state, link?.pending ? `${reachOf(link.pending.scope)} waits for your yes` : ''].filter(Boolean).join(' · ');
	});
	/** What saying yes would bring in, and cost, worked out from the count. */
	const waiting = $derived.by(() => {
		const pending = link?.pending;
		if (!pending) return null;
		const counted = pending.count ?? (survey ? { items: survey.items, pictures: survey.pictures, approximate: true } : undefined);
		const cost = counted ? costOf(info.id, { ...counted, pictures: pending.scope.pictures === false ? 0 : counted.pictures }) : null;
		return { reach: reachOf(pending.scope), now: reachOf(link!.scope), counted, cost };
	});
	const copied = $derived(status?.documents ? `${count(status.documents)} copied${paused ? ', nothing new until it’s set up again' : status.syncing ? ', copying now' : status.synced ? `, last checked ${when(status.synced)}` : ''}.` : '');
</script>

{#snippet howFar()}
	<div class="how-far" role="group" aria-labelledby="{info.id}-how-far">
		<p class="label" id="{info.id}-how-far">How far back to copy</p>
		<SegmentedPill segments={[...SPANS.map((one) => ({ label: one.short, ariaLabel: one.label, value: one.id })), { label: 'Custom', ariaLabel: 'Pick dates', value: 'custom' }]} size="md" tone="quiet" label="How far back to copy" value={choice} onValueChange={pickSpan} />
		{#if choice === 'custom'}
			<div class="dates">
				<TextField label="From" type="date" bind:value={from} />
				<TextField label="Until" type="date" bind:value={to} />
			</div>
		{/if}
		<p class="muted small">{spanHint}</p>
		{#if asks && !link?.pending}<p class="muted small note"><Icon name="triangle" size={12} /> More than a week is copied only after you’ve seen how much it is and said yes.</p>{/if}
	</div>
{/snippet}

<article class="source" class:private={info.private} class:open>
	<!-- Closed, a card is one row: the source, where it stands, a line of what it holds. Pressed, it opens. -->
	<h3 class="head">
		<button type="button" aria-expanded={open} aria-controls="{info.id}-source" onclick={() => (open = !open)}>
			<span class="name"><SourceLogo source={info.id} /> {info.name}</span>
			<span class="chips">
				{#if info.private}<Chip variant="soft" title="Only you see what this source brings in"><Icon name="lock" size={12} /> Private, only you see it</Chip>{/if}
				{#if paused}<Chip variant="soft" class="state-warn"><Icon name="triangle" size={12} /> Needs signing in</Chip>{:else if link?.pending}<Chip variant="soft" class="state-warn"><Icon name="triangle" size={12} /> Waiting for you</Chip>{:else if linked}<Chip variant="soft" class="state-ok"><Icon name="check" size={12} /> Linked</Chip>{/if}
			</span>
			<span class="brief">{brief}</span>
			<span class="mark" aria-hidden="true"><Icon name="chevron" size={14} /></span>
		</button>
	</h3>

	{#if open}
	<div class="body" id="{info.id}-source">
	{#if waiting}
		<!-- A reach of more than a week, waiting: how much it is, what it costs, and the yes or no. -->
		<div class="confirm" role="group" aria-labelledby="{info.id}-confirm">
			<p class="ask" id="{info.id}-confirm"><Icon name="triangle" size={14} /> Bring in {waiting.reach} from {info.name}?</p>
			{#if waiting.counted}
				<p>
					That’s {waiting.counted.approximate ? 'up to' : 'about'} <strong>{count(waiting.counted.items)} items</strong>{waiting.counted.pictures ? `, ${count(waiting.counted.pictures)} with pictures` : ''}.
					{#if waiting.cost}Copying and indexing them should take {formatDuration(waiting.cost.seconds)} and cost <strong>{formatDollars(waiting.cost.dollars)}</strong>.{/if}
				</p>
			{:else}
				<p>How much that is couldn’t be counted yet. Press Look again to count it.</p>
			{/if}
			<p class="muted small">Until you say yes, only {waiting.now} is copied.</p>
			<div class="actions">
				<Button variant="primary" disabled={busy} onclick={() => onconfirm?.(true)}>Bring in {waiting.reach}</Button>
				<Button variant="quiet" disabled={busy} onclick={() => onconfirm?.(false)}>Keep {waiting.now}</Button>
			</div>
		</div>
	{/if}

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
		{:else if info.ask.kind === 'file'}
			<!-- Read here: only the bookmarks are sent, never the file. -->
			<div class="file">
				<p class="muted small">In Chrome, open the Bookmark manager (⌥⌘B), press <strong>⋮</strong> at the top right and choose <strong>Export bookmarks</strong>. Then choose the file it saves.{linked ? ' A newer file replaces the one you chose before.' : ''}</p>
				<label class="pick">
					<span>{linked ? 'Choose a newer file' : 'Choose your bookmarks file'}</span>
					<input type="file" accept=".html,.htm,text/html" onchange={chooseFile} disabled={busy} />
				</label>
				{#if file}
					<p class="found" role="status">
						{count(file.items.length)} bookmarks{file.folders.length ? ` in ${count(file.folders.length)} ${file.folders.length === 1 ? 'folder' : 'folders'}` : ''}{fileTotal > file.items.length ? `: the first ${count(BOOKMARK_FILE_MAX)} of ${count(fileTotal)}` : ''}. Press {linked ? 'Save' : `Link ${info.name}`} to bring them in.
					</p>
				{/if}
				{#if fileError}<Notice tone="error" role="alert">{fileError}</Notice>{/if}
			</div>
		{:else}
			{#if linked && !link?.hasToken}<p class="warn">No token is saved, so nothing is being copied from {info.name}. Paste one below and press Save.</p>{/if}
			<p class="muted small">Get it from <a href="https://readwise.io/access_token" target="_blank" rel="noopener noreferrer">readwise.io/access_token</a>: sign in to Readwise there and press Get Access Token, then copy it here.</p>
			<TextField label={info.ask.label} placeholder={link?.hasToken ? 'Saved. Paste a new one to replace it.' : info.ask.placeholder} hint="It is never shown again, and removing Readwise deletes it." type="password" mono bind:value={token} autocomplete="off" />
		{/if}
		{#if saveError}<Notice tone="error" role="alert">{saveError}</Notice>{/if}

		{#if linked && survey}
			{#if survey.problem}
				<Notice tone="error">{survey.problem}</Notice>
			{:else}
				<p class="found">
					{survey.approximate ? 'About ' : ''}{count(survey.items)} items there in all{survey.pictures ? `, ${count(survey.pictures)} with pictures` : ''}.
					{#if copied}<span class="muted">{copied}</span> <a class="browse" href="/account/data/?source={info.id}">See what’s kept</a>{/if}
				</p>
			{/if}

			{#if info.id === 'raindrop'}
				<!-- Saved as soon as it is switched: whether private bookmarks come in is not a detail to leave unsaved. -->
				<div class="private-choice">
					<Switch bind:checked={() => withPrivate, (on) => { withPrivate = on; void Promise.resolve(onlink({ scope: scope() })).then((result) => { saveError = typeof result === 'string' ? result : ''; }); }} disabled={busy}>Also read Unsorted and private collections</Switch>
					<p class="muted small">{withPrivate ? 'Your private bookmarks are copied too. Only you see them: they never show to people you share a table with.' : 'Off: only public collections are read, so saves to Unsorted or a private collection don’t come in.'}</p>
				</div>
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
					<Switch bind:checked={pictures}>Read pictures for their words and likeness</Switch>
				</div>
			</Disclosure>
		{/if}

		{#if !linked && !connects}{@render howFar()}{/if}

		<div class="actions">
			{#if linked || !connects}<Button type="submit" variant={linked ? 'secondary' : 'primary'} disabled={busy || (info.ask.kind === 'file' && !linked && !file)}>{linked ? 'Save' : `Link ${info.name}`}</Button>{/if}
			{#if linked}
				<Button variant="quiet" disabled={busy} onclick={onsurvey}>Look again</Button>
				<Button variant="quiet" disabled={busy} onclick={onunlink}>Remove and delete its copy</Button>
			{/if}
		</div>
	</form>
	{/if}

	{#if info.id === 'readwise' && link?.hasToken && onhook}
		<!-- Outside the form above: its own buttons and fields aren't the link's. -->
		<ReadwiseHook hook={link.hook} {indexing} {busy} open={hookOpen} onmake={() => onhook('hook')} onoff={() => onhook('unhook')} onsecret={(secret: string) => onhook('hook-secret', secret)} {onrefresh} {origin} />
	{/if}
	</div>
	{/if}
</article>

<style>
	.source {
		display: grid;
		overflow: hidden;
		border: 1px solid var(--border);
		border-radius: var(--radius-md, 10px);
	}

	.file {
		display: grid;
		gap: var(--space-2);
	}

	/* The file picker, drawn as a button; the input stays in it for the keyboard and screen readers. */
	.pick {
		position: relative;
		justify-self: start;
		padding: var(--space-2) var(--space-3);
		border: 1px solid var(--border);
		border-radius: var(--radius-sm, 6px);
		background: var(--surface-1);
		font-weight: 600;
		cursor: pointer;
	}

	.pick:focus-within {
		outline: 2px solid currentColor;
		outline-offset: 2px;
	}

	.pick input {
		position: absolute;
		inset: 0;
		opacity: 0;
		cursor: pointer;
	}

	.source.private {
		border-style: dashed;
	}

	.head {
		margin: 0;
		font-size: 1.05rem;
	}

	/* The row that opens the card: name and chips on one line, the brief under them, the mark at the end. */
	.head button {
		display: grid;
		grid-template-columns: auto 1fr auto;
		grid-template-areas: 'name chips mark' 'brief brief mark';
		align-items: center;
		gap: var(--space-1) var(--space-2);
		width: 100%;
		padding: var(--space-3) var(--space-4);
		border: 0;
		border-radius: inherit;
		background: none;
		color: inherit;
		font: inherit;
		text-align: start;
		cursor: pointer;
	}

	.head button:hover {
		background: var(--surface-1);
	}

	.head button:focus-visible {
		outline: 2px solid currentColor;
		outline-offset: -2px;
	}

	.name {
		grid-area: name;
		font-weight: 600;
	}

	.chips {
		grid-area: chips;
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-1);
		min-width: 0;
		font-weight: 400;
	}

	/* Linked is green with a tick; needing attention is amber with a warning sign. Each says so in words too. */
	.chips :global(.state-ok) {
		background: #17663a;
		color: white;
	}

	.chips :global(.state-warn) {
		background: #f5c542;
		color: #2a1f00;
	}

	.brief {
		grid-area: brief;
		min-width: 0;
		color: var(--text-muted);
		font-size: var(--fs-sm);
		font-weight: 400;
		overflow-wrap: anywhere;
	}

	.mark {
		grid-area: mark;
		display: inline-flex;
		color: var(--text-muted);
		transform: rotate(-90deg);
		transition: transform 0.15s ease;
	}

	.open .mark {
		transform: none;
	}

	.body {
		display: grid;
		gap: var(--space-3);
		min-width: 0;
		padding: var(--space-1) var(--space-4) var(--space-4);
	}

	.small a {
		color: inherit;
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

	.private-choice {
		display: grid;
		gap: var(--space-1);
	}

	.private-choice p {
		margin: 0;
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

	/* Five choices fit across a phone with less room around each. */
	@media (max-width: 34rem) {
		.how-far :global(.segmented-pill.segmented-pill--md) {
			--segment-padding: 0 var(--space-2);
		}
	}

	.how-far .dates {
		justify-self: stretch;
	}

	.how-far .note {
		display: flex;
		align-items: center;
		gap: var(--space-1);
	}

	.how-far :global(.segmented-pill) {
		max-width: 100%;
	}

	.confirm {
		display: grid;
		gap: var(--space-2);
		padding: var(--space-3);
		border-left: 3px solid #f5c542;
		border-radius: var(--radius-sm);
		background: var(--surface-sunken);
	}

	.confirm p {
		margin: 0;
	}

	.confirm .ask {
		display: flex;
		align-items: center;
		gap: var(--space-1);
		font-weight: 600;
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

	.browse {
		white-space: nowrap;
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
