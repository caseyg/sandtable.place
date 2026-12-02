<script lang="ts">
	import { onMount } from 'svelte';
	import { offlineSync, CHANGED_STEPS, MADE_STEPS, type SendState } from '$lib/offline-sync.svelte';
	import { forgetDevice, keptTables, knownPerson, syncLog, type KeptTable, type SyncEvent } from '$lib/offline-tables';
	import { reachable, size, technicalHtml, technicalText, worker, type Diagnostics } from '$lib/offline-diagnostics';

	/*
	 * The Offline page: what this device keeps and how much room it takes, the outbox with each table's
	 * way through sending, step by step, and removing everything. The root layout sends what's waiting
	 * from here as from any page (`$lib/offline-sync`), so this page shows it going. Diagnostics fold
	 * away at the bottom, with a copy for bug reports.
	 */

	let tables = $state<KeptTable[]>([]);
	let log = $state<SyncEvent[]>([]);
	let estimate = $state<StorageEstimate | null>(null);
	let persisted = $state<boolean | null>(null);
	let loaded = $state(false);
	let technical = $state('');
	let copyText = '';
	let copied = $state('');
	let removed = $state(false);
	let dialog: HTMLDialogElement | undefined = $state();

	async function read() {
		const person = knownPerson();
		[tables, log, estimate, persisted] = await Promise.all([
			person ? keptTables(person.id) : Promise.resolve([]),
			syncLog(),
			navigator.storage?.estimate?.().catch(() => null) ?? null,
			navigator.storage?.persisted?.().catch(() => null) ?? null
		]);
		loaded = true;
	}

	async function diagnose() {
		const [sw, net] = await Promise.all([worker().catch((error) => ({ error: String(error) })), reachable()]);
		const facts: Diagnostics = { sw, net, who: knownPerson(), persisted, estimate, tables, log };
		technical = technicalHtml(facts);
		copyText = technicalText(facts);
	}

	onMount(() => {
		void read().then(diagnose);
	});

	// Read the device again as sending moves along, so the outbox and the lists stay true.
	$effect(() => {
		void offlineSync.sending;
		void offlineSync.unsent;
		if (loaded) void read();
	});

	const bytes = (table: KeptTable) => {
		try {
			return new Blob([JSON.stringify(table.document ?? null), JSON.stringify(table.base ?? null)]).size;
		} catch {
			return 0;
		}
	};
	const tablesSize = $derived(tables.reduce((sum, table) => sum + bytes(table), 0));
	const usedShare = $derived(estimate?.usage && estimate.quota ? Math.min(1, estimate.usage / estimate.quota) : 0);

	const ago = (iso?: string | null) => {
		if (!iso) return '';
		const ms = Date.now() - new Date(iso).getTime();
		if (isNaN(ms)) return '';
		if (ms < 60_000) return 'just now';
		if (ms < 3_600_000) return `${Math.round(ms / 60_000)} min ago`;
		return new Date(iso).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' });
	};
	const nameOf = (table: KeptTable) => table.name || `Table ${table.table}`;
	const hrefOf = (table: KeptTable) => (table.local ? `/tables/draft?id=${table.table}` : `/tables/${table.table}`);

	/** What the last try at sending a table came to, from the log, for a table not being sent right now. */
	function lastTry(table: string): string {
		const event = log.find((one) => one.table === table && ['sent', 'made-on-sandtable', 'merged', 'offline', 'failed'].includes(one.what));
		if (!event) return '';
		if (event.what === 'offline') return `no connection, ${ago(event.at)}`;
		if (event.what === 'failed') return `didn’t work, ${ago(event.at)}: ${String(event.detail ?? '').replace(/^sending from \S+: /, '')}`;
		return '';
	}

	/** The outbox: tables still to send, and any sent while this page was open (until it's left). */
	const outbox = $derived(tables.filter((table) => table.unsent || offlineSync.tables[table.table]));
	const ready = $derived(tables.filter((table) => !outbox.includes(table)));

	/** A table's steps: as sending has them, or, before any try, kept and waiting. */
	function stateOf(table: KeptTable): SendState {
		return offlineSync.tables[table.table] ?? { steps: table.local ? MADE_STEPS : CHANGED_STEPS, done: 1 };
	}
	const sentAll = (state: SendState) => state.done >= state.steps.length;
	const busy = (state: SendState) => offlineSync.sending && !state.failed && !sentAll(state) && state.done > 1;

	function summary(state: SendState, table: KeptTable): string {
		if (sentAll(state)) return 'Sent';
		if (state.failed) return `Stopped: ${state.failed}`;
		if (busy(state)) return `${state.steps[state.done]}…`;
		if (offlineSync.offline) return 'Waiting for a connection';
		const tried = lastTry(table.table);
		return tried ? `Waiting to try again (last try ${tried})` : 'Waiting to send';
	}

	async function remove() {
		await forgetDevice();
		removed = true;
		await read();
		await diagnose();
	}

	async function copy() {
		try {
			await navigator.clipboard.writeText(copyText);
			copied = 'Copied.';
		} catch {
			copied = 'Couldn’t copy here.';
		}
	}

	const waiting = $derived(tables.filter((table) => table.unsent).length);
</script>

<svelte:head><title>Offline · Sandtable</title></svelte:head>

<main class="offline-page">
	<p><a href="/tables" data-sveltekit-reload>← Tables</a></p>
	<h1>Offline</h1>
	<p class="lede">Open, change and start tables on this device without a connection.</p>
	<p class="notice" role="note"><span aria-hidden="true">⚠︎</span> Anyone who can use this browser can open the tables kept here. On a computer you share, remove them when you’re done.</p>

	{#if removed}<p class="status ok" role="status"><strong>Removed.</strong> Nothing of yours is kept on this device now.</p>{/if}

	<section aria-labelledby="keep-heading">
		<h3 id="keep-heading">Kept on this device</h3>
		<p class="muted">Sandtable keeps the tables you open as their owner on this device, with the pages to open them. Offline you can open and change them and start new ones, and what you change waits in the outbox. Signing out removes all of it.</p>
		{#if loaded}
			<p class="status" class:ok={!waiting && !offlineSync.offline} class:warn={waiting || offlineSync.offline} role="status">
				{#if offlineSync.offline}
					<strong>Offline.</strong> {waiting ? `${waiting === 1 ? '1 table is' : `${waiting} tables are`} saved here and will send when you’re back online.` : 'Everything is saved here, and nothing is waiting to send.'}
				{:else if offlineSync.sending}
					<strong>Sending {Math.min(offlineSync.progress.done + 1, offlineSync.progress.of)} of {offlineSync.progress.of}.</strong> You can leave this page; sending carries on from any page.
				{:else if waiting}
					<strong>{waiting === 1 ? '1 table' : `${waiting} tables`} waiting to send.</strong>
				{:else}
					<strong>All synced.</strong> Everything kept here is also on Sandtable.
				{/if}
			</p>
		{/if}
	</section>

	<section aria-labelledby="storage-heading">
		<h3 id="storage-heading">Storage</h3>
		{#if estimate?.usage != null}
			<div class="bar" role="meter" aria-valuemin="0" aria-valuemax={estimate.quota} aria-valuenow={estimate.usage} aria-label="Storage used on this device">
				<span style:width="{Math.max(usedShare * 100, 0.8)}%"></span>
			</div>
			<p class="muted">Sandtable uses {size(estimate.usage)} on this device{estimate.quota ? `, of ${size(estimate.quota)} the browser allows` : ''}. Your {tables.length === 1 ? 'table takes' : `${tables.length} tables take`} {size(tablesSize)}; the rest is the site itself and the pages kept to open them offline.</p>
		{:else}
			<p class="muted">This browser doesn’t say how much room Sandtable uses. Your {tables.length === 1 ? 'table takes' : `${tables.length} tables take`} about {size(tablesSize)}.</p>
		{/if}
		{#if persisted === false}<p class="muted">The browser may clear this when the device is short of room. Installing Sandtable to the Home Screen asks it to keep it.</p>{/if}
	</section>

	<section aria-labelledby="outbox-heading">
		<h2 id="outbox-heading">Outbox</h2>
		<p class="muted">Tables you made or changed without a connection. Sandtable sends them from any page once this device is online again.</p>
		{#if outbox.length}
			<ul class="tables">
				{#each outbox as table (table.table)}
					{@const state = stateOf(table)}
					<li>
						<div class="head">
							<a href={hrefOf(table)} data-sveltekit-reload>{nameOf(table)}</a>
							<span class="muted">{table.local ? 'New table' : 'Changed here'} · {size(bytes(table))}</span>
						</div>
						<div class="bar" class:done={sentAll(state)} class:failed={!!state.failed} role="progressbar" aria-valuemin="0" aria-valuemax={state.steps.length} aria-valuenow={state.done} aria-label="Sending {nameOf(table)}">
							<span style:width="{(Math.min(state.done, state.steps.length) / state.steps.length) * 100}%"></span>
						</div>
						<p class="now" class:ok={sentAll(state)} class:bad={!!state.failed}>{#if busy(state)}<span class="spinner" aria-hidden="true"></span>{/if}{summary(state, table)}</p>
						<ol class="steps">
							{#each state.steps as step, index (step)}
								<li class:finished={index < state.done} class:current={index === state.done && !sentAll(state)} class:stopped={index === state.done && !!state.failed}>
									<span class="mark" aria-hidden="true">{index < state.done ? '✓' : index === state.done && state.failed ? '✕' : index === state.done && busy(state) ? '•' : '○'}</span>
									{step}<span class="visually-hidden">{index < state.done ? ', done' : index === state.done && busy(state) ? ', now' : ''}</span>
								</li>
							{/each}
						</ol>
					</li>
				{/each}
			</ul>
			{#if !offlineSync.offline && !offlineSync.sending && waiting}
				<button type="button" onclick={() => void offlineSync.sync()}>Send now</button>
			{/if}
		{:else if loaded}
			<p class="empty">Nothing is waiting to be sent.</p>
		{/if}
	</section>

	<section aria-labelledby="kept-heading">
		<h2 id="kept-heading">Ready to open offline</h2>
		{#if ready.length}
			<ul class="tables">
				{#each ready as table (table.table)}
					<li>
						<div class="head">
							<a href={hrefOf(table)} data-sveltekit-reload>{nameOf(table)}</a>
							<span class="muted">{size(bytes(table))}</span>
						</div>
						<span class="ok">Up to date</span>{#if table.synced}<span class="muted"> · synced {ago(table.synced)}</span>{/if}
					</li>
				{/each}
			</ul>
		{:else if loaded}
			<p class="muted">None yet. Each table you open while online is kept here.</p>
		{/if}
	</section>

	<section class="row" aria-labelledby="remove-heading">
		<div>
			<h3 id="remove-heading">Remove everything from this device</h3>
			<p class="muted">For when you give this device away or stop using it. Your tables on Sandtable stay.</p>
		</div>
		<button type="button" class="danger" onclick={() => dialog?.showModal()}>Remove everything…</button>
	</section>

	<dialog bind:this={dialog} aria-labelledby="confirm-heading" onclose={() => dialog?.returnValue === 'remove' && void remove()}>
		<form method="dialog">
			<h3 id="confirm-heading">Remove everything from this device?</h3>
			<p>
				{#if waiting}{waiting === 1 ? '1 table has' : `${waiting} tables have`} changes that haven’t reached Sandtable yet, and {waiting === 1 ? 'it' : 'they'} will be lost.{/if}
				The tables, pages and sign-in kept here go. Your tables on Sandtable stay.
			</p>
			<div class="actions">
				<button value="cancel" class="quiet">Cancel</button>
				<button value="remove" class="danger">Remove everything</button>
			</div>
		</form>
	</dialog>

	<details class="technical" ontoggle={(event) => (event.currentTarget as HTMLDetailsElement).open && void diagnose()}>
		<summary>Technical details</summary>
		<div class="actions">
			<button type="button" onclick={copy}>Copy these details</button>
			<button type="button" onclick={() => void read().then(diagnose)}>Check again</button>
			<span class="muted" role="status">{copied}</span>
		</div>
		<!-- eslint-disable-next-line svelte/no-at-html-tags -- built from escaped values in $lib/offline-diagnostics -->
		<div class="diagnostics">{@html technical}</div>
	</details>
</main>

<style>
	.offline-page {
		margin: 0 auto;
		padding: 1rem 1rem 4rem;
		max-width: 46rem;
		box-sizing: border-box;
		color: white;
		font: 1rem/1.5 var(--font-body, ff-dagny-web-pro, 'Avenir Next', Avenir, 'Helvetica Neue', system-ui, sans-serif);
	}
	h1 { margin: 0.5rem 0 0.25rem; font-size: 1.75rem; font-weight: 500; letter-spacing: -0.015em; }
	h2 { margin: 1.75rem 0 0.5rem; font-size: 1.25rem; font-weight: 500; }
	h3 { margin: 0 0 0.25rem; font-size: 1rem; font-weight: 500; }
	p { color: rgb(255 255 255 / 0.86); }
	a { color: white; }
	.lede { font-size: 1.05rem; margin-top: 0; }
	.notice { border: 1px solid #ffe08a; background: rgb(255 224 138 / 0.12); color: #ffe08a; border-radius: 6px; padding: 0.75rem 1rem; }
	.muted { color: rgb(255 255 255 / 0.68); font-size: 0.875rem; }
	.ok { color: #c9f7c9; }
	.warn { color: #ffe08a; }
	.bad { color: #ffb4b4; }
	.status { font-size: 1.05rem; }
	section { border-top: 1px solid rgb(255 255 255 / 0.22); padding-top: 1rem; margin-top: 1.5rem; }
	section:has(> h2) { border-top: 0; padding-top: 0; }
	.tables { list-style: none; padding: 0; margin: 0; }
	.tables > li { padding: 0.75rem 0; border-bottom: 1px solid rgb(255 255 255 / 0.15); }
	.tables > li:last-child { border-bottom: 0; }
	.head { display: flex; justify-content: space-between; gap: 1rem; align-items: baseline; flex-wrap: wrap; }
	.head a { font-weight: 500; }
	.empty { color: rgb(255 255 255 / 0.86); }
	.bar { height: 6px; border-radius: 3px; background: rgb(255 255 255 / 0.2); overflow: hidden; margin: 0.5rem 0; }
	.bar > span { display: block; height: 100%; background: #ffe08a; border-radius: inherit; transition: width 300ms ease; }
	#storage-heading + .bar > span { background: white; }
	.bar.done > span { background: #c9f7c9; }
	.bar.failed > span { background: #ffb4b4; }
	.now { margin: 0.25rem 0; display: flex; align-items: center; gap: 0.5rem; }
	.steps { list-style: none; padding: 0; margin: 0.25rem 0 0; font-size: 0.875rem; color: rgb(255 255 255 / 0.6); }
	.steps li { display: flex; gap: 0.5rem; }
	.steps .mark { width: 1em; text-align: center; }
	.steps .finished { color: rgb(255 255 255 / 0.86); }
	.steps .finished .mark { color: #c9f7c9; }
	.steps .current { color: white; }
	.steps .stopped, .steps .stopped .mark { color: #ffb4b4; }
	.spinner { width: 0.9em; height: 0.9em; border: 2px solid rgb(255 255 255 / 0.35); border-top-color: white; border-radius: 50%; animation: spin 0.8s linear infinite; flex: none; }
	@media (prefers-reduced-motion: reduce) { .spinner { animation-duration: 2.4s; } .bar > span { transition: none; } }
	@keyframes spin { to { rotate: 1turn; } }
	.row { display: flex; gap: 1rem; align-items: center; justify-content: space-between; flex-wrap: wrap; }
	.row > div { flex: 1 1 16rem; }
	.row p { margin: 0; }
	.actions { display: flex; flex-wrap: wrap; gap: 0.75rem; align-items: center; margin-top: 0.75rem; }
	button { font: inherit; font-size: 0.875rem; padding: 0.5rem 1rem; border: 0; border-radius: 4px; background: blue; color: white; cursor: pointer; }
	button:hover { background: rgb(73, 73, 255); }
	button.danger { background: transparent; color: #ffb4b4; border: 1px solid rgb(255 180 180 / 0.6); }
	button.danger:hover { background: rgb(255 180 180 / 0.12); }
	button.quiet { background: transparent; border: 1px solid rgb(255 255 255 / 0.5); }
	button:focus-visible, a:focus-visible { outline: 2px solid white; outline-offset: 2px; }
	dialog { background: #5a5a5a; color: white; border: 0; border-radius: 8px; max-width: min(28rem, calc(100vw - 2rem)); padding: 1.25rem; }
	dialog::backdrop { background: rgb(0 0 0 / 0.5); }
	dialog .actions { justify-content: flex-end; }
	details.technical { margin-top: 2rem; }
	details.technical > summary { cursor: pointer; color: rgb(255 255 255 / 0.86); padding: 0.5rem 0; }
	.diagnostics :global(h2) { font-size: 1.1rem; border-top: 1px solid rgb(255 255 255 / 0.22); padding-top: 1rem; }
	.diagnostics :global(dl) { display: grid; grid-template-columns: max-content 1fr; gap: 0.25rem 1rem; margin: 0; }
	.diagnostics :global(dt) { color: rgb(255 255 255 / 0.68); }
	.diagnostics :global(dd) { margin: 0; overflow-wrap: anywhere; }
	.diagnostics :global(ul) { padding-left: 1.1rem; margin: 0; }
	.diagnostics :global(.log li) { font-size: 0.875rem; margin-bottom: 0.35rem; }
	.diagnostics :global(.ok) { color: #c9f7c9; }
	.diagnostics :global(.warn) { color: #ffe08a; }
	.diagnostics :global(.bad) { color: #ffb4b4; }
	.diagnostics :global(.muted), .diagnostics :global(time) { color: rgb(255 255 255 / 0.68); font-size: 0.8125rem; }
	.visually-hidden { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
</style>
