<script lang="ts">
	import { goto, replaceState } from '$app/navigation';
	import { page } from '$app/state';
	import { onMount } from 'svelte';
	import type { PageData } from './$types';
	import Nav from '$lib/components/Nav.svelte';
	import { TableCardMenu, TableGrid, TableSelectionDock, TABLES_CRUMB } from '$lib/components/tables';
	import { Notice, Page, PageHeader, TextField } from '$lib/components/ui';
	import Section from '$lib/components/ui/Section.svelte';
	import { createTable, draftHref, nameUntitledTables, tableHref, tablesSession, thumbnailUrl, withNewNames, type TablesSession } from '$lib/tables-client';
	import { isUntitled } from '$lib/table-names';
	import { useTablesCommands } from '$lib/tables-commands.svelte';
	import { installApp } from '$lib/install-app.svelte';
	import { keptTables, knownPerson, localTables, sendLocalTable, startLocalTable } from '$lib/offline-tables';
	import { offlineSync } from '$lib/offline-sync.svelte';
	import { UNTITLED } from '$lib/table-names';
	import { summarizeDocument, type TableSummary } from '$lib/tables';
	import { itemHash } from '$lib/table-search';
	import { findInTables, loadWords, type TableFound, type TableWords } from '$lib/table-words';

	let { data }: { data: PageData } = $props();

	// Signed in, the server already sent who you are and your tables: the page works from those
	// even if the browser's own check below never answers.
	let session = $state<TablesSession>(data.own ? { mode: 'owner', user: data.own.user as TablesSession['user'], csrf: data.own.csrf, tables: data.own.tables } : { mode: 'visitor' });
	let creating = $state(false);
	let failure = $state('');

	/** Tables made on this device without a connection, not on Sandtable yet. */
	let madeHere = $state<(TableSummary & { local: true })[]>([]);
	const mine = $derived([...madeHere.filter((table) => !session.tables?.some((one) => one.id === table.id)), ...(session.tables ?? [])]);
	const published = $derived(session.published ?? data.tables);
	const signedIn = $derived(!!session.user);

	onMount(async () => {
		const fresh = await tablesSession();
		// A failed check (or no connection) keeps what the server sent rather than emptying the page.
		if (!fresh.offline && (fresh.user || !data.own)) session = fresh;
		// A table left a moment ago may be getting its name as this list loads.
		if (session.tables) session.tables = await withNewNames(session.tables);
		await showMadeHere(fresh.offline ? null : fresh);
		keepForOffline();
		void refreshWords();
	});

	// Tables sent from this device just now (by any page): list them as Sandtable has them.
	$effect(() => {
		if (!offlineSync.sent) return;
		void (async () => {
			const fresh = await tablesSession();
			if (!fresh.offline && fresh.user) session = fresh;
			await showMadeHere(null);
			// Untitled ones are being named from what is on them: show the names as they come.
			if (session.tables) session.tables = await withNewNames(session.tables);
			void refreshWords();
		})();
	});

	/*
	 * Search: as you type, the lists keep only the tables holding every word, in their names or
	 * anywhere on them (blocks, notes, text, areas, transcripts), and say where. The words are kept on
	 * the device and only changed tables' are fetched (`$lib/table-words`), so it works offline too.
	 */
	let query = $state(page.url.searchParams.get('q') ?? '');
	let words = $state.raw<Map<string, TableWords>>(new Map());
	const searching = $derived(query.trim().length > 0);
	const mineFound = $derived(findInTables(mine, query, words));
	const publishedFound = $derived(findInTables(published, query, words));
	const foundAt = $derived(new Map([...mineFound, ...publishedFound].flatMap(({ table, found }) => (found ? [[table.id, found] as const] : []))));
	const shownCount = $derived(new Set([...mineFound, ...publishedFound].map(({ table }) => table.id)).size);

	function refreshWords() {
		const person = session.user?.id ?? knownPerson()?.id ?? null;
		return loadWords([...mine, ...published], person, (fresh) => (words = fresh));
	}

	// The search is in the address, so going back to the list finds it as it was left.
	let mounted = $state(false);
	onMount(() => (mounted = true));
	$effect(() => {
		const typed = query.trim();
		if (!mounted) return;
		const url = new URL(location.href);
		if (typed === (url.searchParams.get('q') ?? '')) return;
		if (typed) url.searchParams.set('q', typed);
		else url.searchParams.delete('q');
		replaceState(url, page.state);
	});

	let searchBox = $state<HTMLElement>();
	function onkeydown(event: KeyboardEvent) {
		const target = event.target as HTMLElement | null;
		const typing = !!target?.closest('input, textarea, select, [contenteditable="true"]');
		// "/" finds, as on many sites; Escape in the box empties it.
		if (event.key === '/' && !typing && !event.metaKey && !event.ctrlKey && !event.altKey) {
			event.preventDefault();
			searchBox?.querySelector('input')?.focus();
		} else if (event.key === 'Escape' && searchBox?.contains(target) && query) {
			event.preventDefault();
			query = '';
		}
	}

	/** A table found by its words opens showing the thing that has them. */
	const openHref = (id: string) => {
		const at = madeHere.some((table) => table.id === id) ? draftHref(id) : tableHref(id);
		return searching ? `${at}${itemHash(foundAt.get(id)?.item)}` : at;
	};
	const found = (table: TableSummary): TableFound | undefined => (searching ? foundAt.get(table.id) : undefined);

	/** Lists the tables made on this device; with a connection, sends them to Sandtable first. */
	async function showMadeHere(online: TablesSession | null) {
		const person = session.user?.id ?? knownPerson()?.id;
		if (!person) return;
		let local = await localTables(person);
		if (online?.user?.id === person && online.csrf && local.length) {
			for (const copy of local) {
				try {
					const made = await sendLocalTable(person, copy.table, (name, document, id) => createTable(online, name, document, id));
					if (made) session.tables = [made, ...(session.tables ?? [])];
				} catch {
					break; // Gone again: next time.
				}
			}
			local = await localTables(person);
		}
		madeHere = local.map((copy) => ({ id: copy.table, owner: person, name: copy.name ?? UNTITLED, created: copy.changed, updated: copy.changed, ...summarizeDocument(copy.document), published: false, local: true as const }));
		// A list kept for offline use, or changes made here since: each card counts what is on the canvas on this device.
		const copies = new Map((await keptTables(person)).filter((copy) => !copy.local).map((copy) => [copy.table, copy]));
		if (session.tables) session.tables = session.tables.map((table) => {
			const copy = copies.get(table.id);
			return copy && (copy.unsent || (copy.synced ?? '') > table.updated) ? { ...table, ...summarizeDocument(copy.document), updated: copy.unsent ? copy.changed : (copy.synced ?? table.updated) } : table;
		});
	}

	/** In the installed app, the latest of your own tables are kept on the device, so they open without a connection. */
	function keepForOffline() {
		const worker = navigator.serviceWorker?.controller;
		if (!worker || !installApp.standalone || !navigator.onLine || !session.tables?.length) return;
		const latest = [...session.tables].sort((a, b) => b.updated.localeCompare(a.updated)).slice(0, 12);
		worker.postMessage({ type: 'keep-pages', pages: latest.map((table) => ({ href: tableHref(table.id), updated: table.updated })) });
	}

	// Untitled tables can be named from what is on them (⌘K: Name untitled tables).
	let naming = $state(false);
	let named = $state<number | null>(null);
	const untitled = $derived(signedIn ? mine.filter((table) => isUntitled(table) && table.count > 0).length : 0);

	async function nameUntitled() {
		if (naming) return;
		naming = true;
		named = null;
		failure = '';
		try {
			named = await nameUntitledTables(session, (fresh) => {
				const names = new Map(fresh.map((table) => [table.id, table.name]));
				session.tables = session.tables?.map((table) => (names.has(table.id) ? { ...table, name: names.get(table.id)! } : table));
			});
		} catch (cause) {
			failure = cause instanceof Error ? cause.message : 'The tables couldn’t be named.';
		}
		naming = false;
	}

	/**
	 * Local first: the table is made on this device and opens at once; its page gives it to Sandtable
	 * straight after, or whenever Sandtable can next be reached (`$lib/offline-tables`).
	 */
	async function newTable() {
		creating = true;
		failure = '';
		const person = session.user?.id ?? knownPerson()?.id;
		if (person) {
			try {
				const href = draftHref(await startLocalTable(person, UNTITLED));
				// Offline, the page has to come whole from the app's copy (see the layout).
				if (offlineSync.offline) location.assign(href);
				else await goto(href);
				return;
			} catch {
				/* No storage here (private browsing): make it on Sandtable as before. */
			}
		}
		try {
			const table = await createTable(session);
			await goto(tableHref(table.id));
		} catch (cause) {
			failure = cause instanceof Error ? cause.message : 'The table couldn’t be made.';
			creating = false;
		}
	}

	// Choosing several of your tables, to delete them together: started by a long press on one, a
	// right-click, or a ⌘- or ⇧-click.
	let selected = $state<string[] | null>(null);
	/** The table the last pick was made on, where a ⇧-click's run starts. */
	let anchor: string | null = null;
	/** Your tables that can be chosen: on Sandtable already, in the order they are shown. */
	const choosable = (table: TableSummary) => !madeHere.some((one) => one.id === table.id) && table.owner === session.user?.id && !!session.tables?.some((one) => one.id === table.id);
	// Long-press or right-click a table: rename, duplicate, invite, copy as Markdown, delete.
	let cardMenu = $state<TableCardMenu>();
	const openMenu = (table: TableSummary, point: { x: number; y: number; touch: boolean }) => {
		// A long press on one of your own tables selects it, and the others show ticks to tap; its own
		// actions are then on the bar's ⋯. A right-click on one of yours selects it too (the ticks show
		// on the rest) and opens its menu. On someone else's, either opens the menu alone.
		// A table made on this device and not yet on Sandtable has nothing to rename or delete there yet.
		if (madeHere.some((one) => one.id === table.id)) return;
		if (choosable(table)) {
			anchor = table.id;
			if (point.touch) {
				selected = [table.id];
				return;
			}
			selected = selected?.includes(table.id) ? selected : [...(selected ?? []), table.id];
		}
		cardMenu?.openFor(table, point);
	};
	const renamed = (table: TableSummary) => {
		const swap = (list?: TableSummary[]) => list?.map((one) => (one.id === table.id ? { ...one, name: table.name, updated: table.updated } : one));
		session.tables = swap(session.tables);
		if (session.published) session.published = swap(session.published);
	};
	const deleted = (id: string) => {
		session.tables = session.tables?.filter((one) => one.id !== id);
		session.published = (session.published ?? data.tables).filter((one) => one.id !== id);
	};

	// A copy is a new draft of your own: it goes at the top of your tables.
	const duplicated = (table: TableSummary) => {
		session.tables = [table, ...(session.tables ?? []).filter((one) => one.id !== table.id)];
		void refreshWords();
	};

	const select = (table: TableSummary, how: 'toggle' | 'range') => {
		if (!choosable(table)) return;
		const list = mineFound.map(({ table: one }) => one).filter(choosable).map((one) => one.id);
		const from = anchor && selected?.length ? list.indexOf(anchor) : -1;
		if (how === 'range' && from >= 0) {
			const to = list.indexOf(table.id);
			const run = list.slice(Math.min(from, to), Math.max(from, to) + 1);
			selected = [...new Set([...(selected ?? []), ...run])];
			return;
		}
		anchor = table.id;
		selected = !selected ? [table.id] : selected.includes(table.id) ? selected.filter((id) => id !== table.id) : [...selected, table.id];
	};

	useTablesCommands(() => ({ tables: [...mine, ...published.filter((table) => !mine.some((own) => own.id === table.id))], mode: session.mode, onNew: signedIn ? newTable : undefined, untitled, onNameUntitled: untitled && !naming ? nameUntitled : undefined }));
</script>

<svelte:head>
	<title>Tables - Sandtable</title>
	<meta name="description" content="Tables on Sandtable: links, pictures, posts and bookmarks set out on a shared canvas" />
	<meta property="og:title" content="Tables - Sandtable" />
	<meta property="og:type" content="website" />
</svelte:head>

<svelte:window {onkeydown} />

<Nav currentPage="tables" />

<Page as="main" width="wide" class="tables-page">
	<PageHeader trail={[{ ...TABLES_CRUMB, current: true }]} title="Tables" description="Links, pictures, posts and bookmarks, set out on tables to see side by side, alone or together on a call." />

	<search class="tables-search" bind:this={searchBox}>
		<TextField label="Search tables" hideLabel type="search" bind:value={query} placeholder="Search tables: names, notes, blocks, transcripts" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="search" />
		<p class="search-count" role="status">{#if searching}{shownCount === 0 ? 'No tables' : shownCount === 1 ? '1 table' : `${shownCount} tables`}{/if}</p>
	</search>

	{#if failure}<Notice tone="error">{failure}</Notice>{/if}
	{#if naming}<Notice>Naming untitled tables…</Notice>{:else if named !== null}<Notice>{named === 0 ? 'No untitled table could be named.' : named === 1 ? 'Named 1 table.' : `Named ${named} tables.`}</Notice>{/if}

	{#if signedIn}
		<Section title="Your tables">
			<TableGrid tables={mineFound.map(({ table }) => table)} href={openHref} thumbnail={(table) => (madeHere.some((one) => one.id === table.id) ? undefined : thumbnailUrl(table))} onNew={searching ? undefined : newTable} {creating} {query} {found} empty={searching ? `None of your tables has “${query.trim()}” on it.` : undefined} onmenu={openMenu} {selected} onselect={select} />
		</Section>
	{:else if !data.signedIn}
		<Notice>
			<a href="/signin?return=/tables/">Sign in</a> to make tables of your own and set out what you’ve saved on Are.na, Bluesky, Mastodon, Raindrop, your website or Readwise.
		</Notice>
	{/if}

	<Section title="Published">
		<TableGrid tables={publishedFound.map(({ table }) => table)} byline href={openHref} thumbnail={(table) => thumbnailUrl(table)} {query} {found} empty={searching ? `No published table has “${query.trim()}” on it.` : 'Nobody has published a table yet.'} onmenu={selected ? undefined : openMenu} />
	</Section>
</Page>

<TableCardMenu bind:this={cardMenu} {session} onrenamed={renamed} ondeleted={deleted} onduplicated={duplicated} onaction={() => (selected = null)} />
{#if selected}
	<TableSelectionDock {session} tables={mine.filter((table) => selected!.includes(table.id))} ondeleted={(id) => { deleted(id); selected = selected?.filter((one) => one !== id) ?? null; }} ondone={() => (selected = null)} onmore={(table, point) => cardMenu?.openFor(table as TableSummary, point)} />
{/if}

<style>
	/* Cards want more room than a reading column, so the page always starts below the trail and navigation. */
	:global(.tables-page.page--wide) {
		max-width: var(--content-max-width);
		padding-top: calc(var(--nav-lane) + var(--space-5));
	}

	.tables-search {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		max-width: 36rem;
		margin-bottom: var(--space-4);
	}

	.tables-search :global(.text-field) {
		flex: 1;
		margin: 0;
	}

	.search-count {
		margin: 0;
		color: var(--text-muted);
		font-size: var(--fs-sm);
		white-space: nowrap;
	}
</style>
