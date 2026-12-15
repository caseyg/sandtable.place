<script lang="ts">
	import { onMount } from 'svelte';
	import type { PageData } from './$types';
	import Nav from '$lib/components/Nav.svelte';
	import SourceCard, { type LinkGiven, type Survey } from '$lib/components/account/SourceCard.svelte';
	import AiSettings from '$lib/components/account/AiSettings.svelte';
	import InstallApp from '$lib/components/account/InstallApp.svelte';
	import type { AiChoice } from '$lib/ai-features';
	import { Button, ConfirmDialog, Notice, Page, PageHeader, ProgressBar, TextField } from '$lib/components/ui';
	import Section from '$lib/components/ui/Section.svelte';
	import { knownPerson, unsentTables } from '$lib/offline-tables';
	import { addPasskey, passkeyError, passkeysSupported, removePasskey, signOut, type PasskeySummary } from '$lib/account-client';
	import { SOURCES, type SourceId, type SourceLinkView, type SourceScope } from '$lib/source-links';
	import { formatDollars, formatDuration, type SourceEstimate } from '$lib/source-estimate';
	import type { SourceStatus } from '$lib/source-status';
	import Hourglass, { type PileSource } from '$lib/components/pile/Hourglass.svelte';

	let { data }: { data: PageData } = $props();

	interface Overview {
		available: boolean;
		indexing?: boolean;
		links?: SourceLinkView[];
		estimate?: SourceEstimate;
		surveys?: Partial<Record<SourceId, Survey>>;
		status?: SourceStatus[];
	}

	const csrf = $derived(data.csrf);
	let problem = $state('');
	let saved = $state('');

	async function call<T>(path: string, body: unknown): Promise<T> {
		const response = await fetch(path, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json', 'x-csrf-token': csrf }, body: JSON.stringify(body) });
		const result = (await response.json().catch(() => ({}))) as T & { error?: string };
		if (!response.ok) throw new Error(result.error || 'That didn’t go through. Try again in a moment.');
		return result;
	}

	/* Profile */
	let name = $state('');
	let handle = $state('');
	$effect(() => {
		name = data.user.name;
		handle = data.user.handle ?? '';
	});
	async function saveProfile(event: SubmitEvent) {
		event.preventDefault();
		problem = saved = '';
		try {
			await call('/api/account/profile', { name, handle });
			saved = 'Saved.';
		} catch (cause) {
			problem = (cause as Error).message;
		}
	}

	/* Passkeys */
	let passkeys = $state<PasskeySummary[]>([]);
	let canPasskey = $state(false);
	$effect(() => {
		passkeys = data.passkeys;
	});
	async function newPasskey() {
		problem = '';
		try {
			passkeys = await addPasskey(csrf, navigator.platform ? `Passkey on ${navigator.platform}` : 'Passkey');
		} catch (cause) {
			problem = passkeyError(cause);
		}
	}
	async function dropPasskey(id: string) {
		problem = '';
		try {
			passkeys = await removePasskey(csrf, id);
		} catch (cause) {
			problem = (cause as Error).message;
		}
	}

	/* Sources */
	let overview = $state<Overview | null>(null);
	let busy = $state<SourceId | 'all' | null>(null);
	const links = $derived(new Map((overview?.links ?? []).map((link) => [link.source, link])));
	const statuses = $derived(new Map((overview?.status ?? []).map((status) => [status.source, status])));
	const anyLinked = $derived(!!overview?.links?.length);
	/** The pile: for each linked source, what there is to process (its survey, or what's copied so far) and what has been read. */
	const pile = $derived<PileSource[]>((overview?.links ?? []).map((link) => {
		const status = statuses.get(link.source);
		const surveyed = overview?.surveys?.[link.source]?.items ?? 0;
		const total = Math.max(surveyed, status?.documents ?? 0);
		return { id: link.source, name: SOURCES.find((info) => info.id === link.source)?.name ?? link.source, total, processed: Math.min(total, status?.withText ?? 0) };
	}).filter((one) => one.total > 0));
	const copying = $derived(overview?.status?.some((status) => status.syncing) ?? false);
	const progress = $derived.by(() => {
		const status = overview?.status ?? [];
		const syncing = status.filter((one) => one.progress);
		if (!syncing.length) return null;
		return { fraction: syncing.reduce((sum, one) => sum + (one.progress?.fraction ?? 0), 0) / syncing.length, label: syncing.map((one) => `${one.name}: ${one.progress?.label}`).join(' · ') };
	});

	async function load() {
		try {
			const response = await fetch('/api/sources/links', { credentials: 'same-origin', cache: 'no-store' });
			overview = response.ok ? ((await response.json()) as Overview) : { available: false };
		} catch {
			overview = { available: false };
		}
	}

	/** Does what a card asks; resolves to the error, if any. A Save's error is shown on its own card, the rest up top. */
	async function act(source: SourceId | 'all', body: Record<string, unknown>): Promise<string | undefined> {
		problem = '';
		busy = source;
		try {
			const result = await call<Overview>('/api/sources/links', body);
			overview = { ...overview, ...result, available: true };
			if (body.action !== 'survey') await load();
		} catch (cause) {
			const message = (cause as Error).message;
			if (body.action !== 'link') problem = message;
			return message;
		} finally {
			busy = null;
		}
	}

	let unlinking = $state<SourceId | null>(null);

	/* Linking by signing in: the service's own page, then back here. */
	async function connect(source: SourceId, input: string, scope: SourceScope) {
		problem = '';
		busy = source;
		try {
			const { url } = await call<{ url: string }>(`/api/sources/connect/${source}`, { input, scope });
			location.assign(url);
		} catch (cause) {
			problem = (cause as Error).message;
			busy = null;
		}
	}

	/* AI */
	let ai = $state<AiChoice>({});
	let aiChosen = $state<string | null>(null);
	let aiBusy = $state(false);
	let aiSaved = $state('');
	$effect(() => {
		ai = data.ai.choice;
		aiChosen = data.ai.chosen;
	});
	async function saveAi(choice: AiChoice) {
		problem = aiSaved = '';
		aiBusy = true;
		try {
			const result = await call<{ choice: AiChoice; chosen: string }>('/api/account/ai', { choice });
			ai = result.choice;
			aiChosen = result.chosen;
			aiSaved = Object.keys(result.choice).some((key) => key !== 'cooperative') ? 'Saved. Only the parts you turned on are used.' : 'Saved. AI stays off.';
		} catch (cause) {
			problem = (cause as Error).message;
		} finally {
			aiBusy = false;
		}
	}
	// The first time, AI is asked about before anything else; once answered it moves down the page.
	const aiFirst = $derived(!aiChosen || (!!aiSaved && !data.ai.chosen));

	onMount(() => {
		canPasskey = passkeysSupported();
		void load();
		// While copying, check how it is going every so often.
		const timer = setInterval(() => {
			if (copying && document.visibilityState === 'visible') void load();
		}, 15_000);
		return () => clearInterval(timer);
	});

	/* Deleting */
	let deleteSources = $state(false);
	let deleteAccount = $state(false);
	let confirmEmail = $state('');
	let deleteProblem = $state('');
	async function removeSources() {
		deleteProblem = '';
		try {
			await call('/api/account/delete', { what: 'sources' });
			deleteSources = false;
			saved = 'Every source and everything copied from them is deleted.';
			await load();
		} catch (cause) {
			deleteProblem = (cause as Error).message;
		}
	}
	async function removeAccount() {
		deleteProblem = '';
		try {
			await call('/api/account/delete', { what: 'account', confirm: confirmEmail });
			location.assign('/');
		} catch (cause) {
			deleteProblem = (cause as Error).message;
		}
	}

	async function leave() {
		// Signing out takes this person's tables off the device too (`forgetDevice`), so ask first if
		// some changes haven't reached Sandtable yet: they'd be lost.
		const person = knownPerson();
		const waiting = person ? await unsentTables(person.id) : [];
		if (waiting.length && !confirm(`${waiting.length === 1 ? '1 table has' : `${waiting.length} tables have`} changes that haven’t reached Sandtable yet. Signing out removes them from this device. Sign out anyway?`)) return;
		await signOut().catch(() => {});
		location.assign('/');
	}

	const dateOnly = (iso: string) => new Date(iso).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
</script>

<svelte:head>
	<title>Your account - Sandtable</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<Nav />

<Page as="main" width="wide" class="account-page">
	<PageHeader
		trail={[{ label: 'Sandtable', href: '/', icon: '⏳' }, { label: 'Account', href: '', current: true }]}
		title="Your account"
		description="Link the places you keep things, choose what is included, and see what we hold for you."
	/>

	{#if data.welcome}
		<Notice role="status">Welcome to Sandtable. A quick way to start is your browser’s bookmarks: in Chrome, open the Bookmark manager, press ⋮ and choose Export bookmarks, then choose that file under <a href="#bookmarks-source">Browser bookmarks</a> below. Or link another source, or <a href="/tables/">make a table</a> right away.</Notice>
	{/if}
	{#if data.connected}
		<Notice role="status">{SOURCES.find((one) => one.id === data.connected)?.name ?? 'That source'} is linked. Choose what to include below, then press Start copying.</Notice>
	{/if}
	{#if data.connectError}<Notice tone="error" role="alert">{data.connectError}</Notice>{/if}
	{#if problem}<Notice tone="error" role="alert">{problem}</Notice>{/if}
	{#if saved}<Notice role="status">{saved}</Notice>{/if}

	{#if aiFirst}
		<Section title="First, AI">
			<p>Sandtable has a few things AI can help with. None of them are on. Here is what each one does, so you can choose.</p>
			{#if aiSaved}<Notice role="status">{aiSaved}</Notice>{/if}
			<AiSettings choice={ai} cooperativeReady={data.ai.cooperativeReady} busy={aiBusy} firstTime onsave={saveAi} />
		</Section>
	{/if}

	<Section title="Your sources">
		<p class="lead">
			Every source reads only what is already public, except Readwise, which you can choose to add with your own token, and your browser’s bookmarks, from a file you choose. What is copied is
			yours alone: it is searchable from your tables, nobody else can search it, and you can download or delete it here at any time.
			<a href="/about/data/">How your data is handled</a>.
		</p>

		{#if overview && !overview.available}
			<Notice tone="error">Sources aren’t available right now. Try again in a moment.</Notice>
		{:else}
			{#if pile.length}<div class="pile"><Hourglass sources={pile} label="Your pile" /></div>{/if}
			<div class="sources">
				{#each SOURCES as info (info.id)}
					<SourceCard
						{info}
						link={links.get(info.id)}
						survey={overview?.surveys?.[info.id]}
						status={statuses.get(info.id)}
						busy={busy !== null}
						connectReady={data.connect[info.id] ?? false}
						open={data.connected === info.id || !!links.get(info.id)?.pending || (!!data.welcome && info.id === 'bookmarks' && !links.get(info.id))}
						onconnect={(input: string, scope: SourceScope) => connect(info.id, input, scope)}
						onlink={(given: LinkGiven) => act(info.id, { action: 'link', source: info.id, ...given })}
						onsurvey={() => act(info.id, { action: 'survey', source: info.id })}
						onconfirm={(accept: boolean) => act(info.id, { action: 'confirm', source: info.id, accept })}
						onunlink={() => (unlinking = info.id)}
						indexing={overview?.indexing ?? false}
						onhook={(action: 'hook' | 'unhook' | 'hook-secret', secret?: string) => act(info.id, { action, source: info.id, ...(secret !== undefined ? { secret } : {}) })}
						onrefresh={load}
					/>
				{/each}
			</div>
		{/if}
	</Section>

	{#if anyLinked && overview?.estimate}
		{@const estimate = overview.estimate}
		<Section title="Copying and indexing">
			<p class="estimate">
				{estimate.approximate ? 'At most about' : 'About'} <strong>{estimate.items.toLocaleString('en-US')}</strong> items{estimate.pictures ? `, ${estimate.pictures.toLocaleString('en-US')} with pictures` : ''}.
				The first copy should take <strong>{formatDuration(estimate.seconds)}</strong> and cost <strong>{formatDollars(estimate.dollars)}</strong>
				to index, then {formatDollars(estimate.monthly)} a month to keep. Casey covers this, so it costs you nothing.
			</p>
			{#if estimate.parts.length > 1}
				<ul class="parts">
					{#each estimate.parts as part (part.source)}
						<li>{SOURCES.find((one) => one.id === part.source)?.name}: {part.items.toLocaleString('en-US')} items, {formatDuration(part.seconds)}, {formatDollars(part.dollars)}</li>
					{/each}
				</ul>
			{/if}
			{#if progress}
				<ProgressBar value={progress.fraction} label={progress.label} />
			{/if}
			<div class="actions">
				{#if overview.indexing}
					<Button disabled={busy !== null} onclick={() => act('all', { action: 'pause' })}>Pause copying</Button>
					<span class="muted">{copying ? 'Copying now.' : 'Kept up to date every few minutes.'}</span>
				{:else}
					<Button variant="primary" disabled={busy !== null} onclick={() => act('all', { action: 'start' })}>Start copying</Button>
					<span class="muted">Nothing is copied until you press Start.</span>
				{/if}
			</div>
		</Section>
	{/if}

	{#if !aiFirst}
		<Section title="AI">
			{#if aiSaved}<Notice role="status">{aiSaved}</Notice>{/if}
			<AiSettings choice={ai} cooperativeReady={data.ai.cooperativeReady} busy={aiBusy} onsave={saveAi} />
		</Section>
	{/if}

	<Section title="Your data">
		<p>Look through everything we keep for you, item by item, or download it: your account, your links (without the Readwise token), every copied item with its text, and your tables, as one JSON Lines file. Or take just your saves as Markdown files for a notes app, or as a SQLite database.</p>
		<div class="actions">
			<Button href="/account/data/" variant="secondary">See what we keep</Button>
			<Button href="/api/sources/export" variant="quiet">Download my data</Button>
			<Button href="/api/sources/export?format=markdown" variant="quiet">Saves as Markdown</Button>
			<Button href="/api/sources/export?format=sql" variant="quiet">Saves as SQLite</Button>
			<Button href="/account/developers/" variant="quiet">API and MCP tokens</Button>
		</div>
		<p>Deleting is immediate and can’t be undone. Nothing is held back afterwards.</p>
		<div class="actions">
			<Button onclick={() => { deleteProblem = ''; deleteSources = true; }}>Delete all my sources</Button>
			<Button onclick={() => { deleteProblem = ''; confirmEmail = ''; deleteAccount = true; }}>Delete my account</Button>
		</div>
	</Section>

	<Section title="Profile">
		<form class="profile" onsubmit={saveProfile}>
			<TextField label="Name" hint="Shown on your tables and in calls." bind:value={name} autocomplete="name" />
			<TextField label="Handle" hint="Optional. Letters, numbers and hyphens." bind:value={handle} autocomplete="username" spellcheck="false" />
			<p class="muted">Signed in as {data.user.email}, since {dateOnly(data.user.created)}. Your email is never shown to anyone.</p>
			<div class="actions"><Button type="submit">Save profile</Button></div>
		</form>
	</Section>

	<Section title="Passkeys">
		<p>A passkey lets this device sign you in without an email.</p>
		{#if passkeys.length}
			<ul class="passkeys">
				{#each passkeys as passkey (passkey.id)}
					<li><span>{passkey.name} <span class="muted">added {dateOnly(passkey.created)}</span></span> <Button variant="quiet" onclick={() => dropPasskey(passkey.id)}>Remove</Button></li>
				{/each}
			</ul>
		{/if}
		<div class="actions">
			{#if canPasskey}<Button onclick={newPasskey}>Add a passkey</Button>{/if}
			<Button variant="quiet" onclick={leave}>Sign out</Button>
		</div>
	</Section>

	<InstallApp />

	{#if data.user.admin}
		<p class="muted"><a href="/admin/">Invites and people</a></p>
	{/if}
</Page>

<ConfirmDialog open={!!unlinking} title="Remove this source?" confirm="Remove and delete" onconfirm={async () => { const source = unlinking; unlinking = null; if (source) await act(source, { action: 'unlink', source }); }} error={problem}>
	<p>Everything copied from {SOURCES.find((one) => one.id === unlinking)?.name} is deleted now{unlinking === 'readwise' ? ', and so is your token' : ''}. Blocks already on your tables stay there.</p>
</ConfirmDialog>

<ConfirmDialog bind:open={deleteSources} title="Delete all your sources?" confirm="Delete everything copied" onconfirm={removeSources} error={deleteProblem}>
	<p>Every link, token, copied item, index entry and kept picture is deleted now. Your account and tables stay.</p>
</ConfirmDialog>

<ConfirmDialog bind:open={deleteAccount} title="Delete your account?" confirm="Delete my account" onconfirm={removeAccount} error={deleteProblem}>
	<p>This deletes your sources, everything copied from them, every table you made, and your account. Type your email to confirm.</p>
	<TextField label="Your email" type="email" bind:value={confirmEmail} autocomplete="off" />
</ConfirmDialog>

<style>
	.lead {
		max-width: 46rem;
	}

	.pile { max-width: 30rem; margin-bottom: var(--space-4); }
	.sources {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(min(26rem, 100%), 1fr));
		gap: var(--space-4);
		margin-top: var(--space-4);
	}

	.actions {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-2);
		margin: var(--space-3) 0;
	}

	.muted {
		color: var(--text-muted);
	}

	.parts,
	.passkeys {
		padding-left: var(--space-4);
	}

	.passkeys li {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-2);
		max-width: 32rem;
	}

	.profile {
		display: grid;
		gap: var(--space-3);
		max-width: 28rem;
	}
</style>
