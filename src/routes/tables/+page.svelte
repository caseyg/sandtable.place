<script lang="ts">
	import { goto } from '$app/navigation';
	import { onMount } from 'svelte';
	import type { PageData } from './$types';
	import Nav from '$lib/components/Nav.svelte';
	import { TableGrid, TABLES_CRUMB } from '$lib/components/tables';
	import { Notice, Page, PageHeader } from '$lib/components/ui';
	import Section from '$lib/components/ui/Section.svelte';
	import { createTable, nameUntitledTables, tableHref, tablesSession, thumbnailUrl, withNewNames, type TablesSession } from '$lib/tables-client';
	import { isUntitled } from '$lib/table-names';
	import { useTablesCommands } from '$lib/tables-commands.svelte';
	import { installApp } from '$lib/install-app.svelte';

	let { data }: { data: PageData } = $props();

	// Signed in, the server already sent who you are and your tables: the page works from those
	// even if the browser's own check below never answers.
	let session = $state<TablesSession>(data.own ? { mode: 'owner', user: data.own.user as TablesSession['user'], csrf: data.own.csrf, tables: data.own.tables } : { mode: 'visitor' });
	let creating = $state(false);
	let failure = $state('');

	const mine = $derived(session.tables ?? []);
	const published = $derived(session.published ?? data.tables);
	const signedIn = $derived(!!session.user);

	onMount(async () => {
		const fresh = await tablesSession();
		// A failed check (or no connection) keeps what the server sent rather than emptying the page.
		if (!fresh.offline && (fresh.user || !data.own)) session = fresh;
		// A table left a moment ago may be getting its name as this list loads.
		if (session.tables) session.tables = await withNewNames(session.tables);
		keepForOffline();
	});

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

	async function newTable() {
		creating = true;
		failure = '';
		try {
			const table = await createTable(session);
			await goto(tableHref(table.id));
		} catch (cause) {
			failure = cause instanceof Error ? cause.message : 'The table couldn’t be made.';
			creating = false;
		}
	}

	useTablesCommands(() => ({ tables: [...mine, ...published.filter((table) => !mine.some((own) => own.id === table.id))], mode: session.mode, onNew: signedIn ? newTable : undefined, untitled, onNameUntitled: untitled && !naming ? nameUntitled : undefined }));
</script>

<svelte:head>
	<title>Tables - Sandtable</title>
	<meta name="description" content="Tables on Sandtable: links, pictures, posts and bookmarks set out on a shared canvas" />
	<meta property="og:title" content="Tables - Sandtable" />
	<meta property="og:type" content="website" />
</svelte:head>

<Nav currentPage="tables" />

<Page as="main" width="wide" class="tables-page">
	<PageHeader trail={[{ ...TABLES_CRUMB, current: true }]} title="Tables" description="Links, pictures, posts and bookmarks, set out on tables to see side by side, alone or together on a call." />

	{#if failure}<Notice tone="error">{failure}</Notice>{/if}
	{#if naming}<Notice>Naming untitled tables…</Notice>{:else if named !== null}<Notice>{named === 0 ? 'No untitled table could be named.' : named === 1 ? 'Named 1 table.' : `Named ${named} tables.`}</Notice>{/if}

	{#if signedIn}
		<Section title="Your tables">
			<TableGrid tables={mine} href={(id) => tableHref(id)} thumbnail={(table) => thumbnailUrl(table)} onNew={newTable} {creating} />
		</Section>
	{:else if !data.signedIn}
		<Notice>
			<a href="/signin?return=/tables/">Sign in</a> to make tables of your own and set out what you’ve saved on Are.na, Bluesky, Mastodon, Raindrop, your website or Readwise.
		</Notice>
	{/if}

	<Section title="Published">
		<TableGrid tables={published} byline href={(id) => tableHref(id)} thumbnail={(table) => thumbnailUrl(table)} empty="Nobody has published a table yet." />
	</Section>
</Page>

<style>
	/* Cards want more room than a reading column, so the page always starts below the trail and navigation. */
	:global(.tables-page.page--wide) {
		max-width: var(--content-max-width);
		padding-top: calc(var(--nav-lane) + var(--space-5));
	}
</style>
