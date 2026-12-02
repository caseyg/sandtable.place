<script lang="ts">
	import { goto } from '$app/navigation';
	import { onMount } from 'svelte';
	import type { PageData } from './$types';
	import Nav from '$lib/components/Nav.svelte';
	import { TableCardMenu, TableGrid, TableSelectionDock, TABLES_CRUMB } from '$lib/components/tables';
	import { Notice, Page, PageHeader } from '$lib/components/ui';
	import Section from '$lib/components/ui/Section.svelte';
	import { createTable, nameUntitledTables, tableHref, tablesSession, thumbnailUrl, withNewNames, type TablesSession } from '$lib/tables-client';
	import { isUntitled } from '$lib/table-names';
	import type { TableSummary } from '$lib/tables';
	import { useTablesCommands } from '$lib/tables-commands.svelte';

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
		// A failed check keeps what the server sent rather than emptying the page.
		if (fresh.user || !data.own) session = fresh;
		// A table left a moment ago may be getting its name as this list loads.
		if (session.tables) session.tables = await withNewNames(session.tables);
	});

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

	// Choosing several of your tables, to delete them together: started by a long press on one.
	let selected = $state<string[] | null>(null);
	// Long-press or right-click a table: rename, invite, copy as Markdown, delete.
	let cardMenu = $state<TableCardMenu>();
	const openMenu = (table: TableSummary, point: { x: number; y: number; touch: boolean }) => {
		// A long press on one of your own tables selects it, and the others show ticks to tap; its own
		// actions are then on the bar's ⋯. A right-click, or a long press on someone else's, opens the menu.
		if (point.touch && table.owner === session.user?.id && session.tables?.some((one) => one.id === table.id)) {
			selected = [table.id];
			return;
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

	const toggle = (table: TableSummary) => {
		if (!selected) return;
		selected = selected.includes(table.id) ? selected.filter((id) => id !== table.id) : [...selected, table.id];
	};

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
			<TableGrid tables={mine} href={(id) => tableHref(id)} thumbnail={(table) => thumbnailUrl(table)} onNew={newTable} {creating} onmenu={openMenu} {selected} onselect={toggle} />
		</Section>
	{:else if !data.signedIn}
		<Notice>
			<a href="/signin?return=/tables/">Sign in</a> to make tables of your own and set out what you’ve saved on Are.na, Bluesky, Mastodon, Raindrop, your website or Readwise.
		</Notice>
	{/if}

	<Section title="Published">
		<TableGrid tables={published} byline href={(id) => tableHref(id)} thumbnail={(table) => thumbnailUrl(table)} empty="Nobody has published a table yet." onmenu={selected ? undefined : openMenu} />
	</Section>
</Page>

<TableCardMenu bind:this={cardMenu} {session} onrenamed={renamed} ondeleted={deleted} onaction={() => (selected = null)} />
{#if selected}
	<TableSelectionDock {session} tables={mine.filter((table) => selected!.includes(table.id))} ondeleted={(id) => { deleted(id); selected = selected?.filter((one) => one !== id) ?? null; }} ondone={() => (selected = null)} onmore={(table, point) => cardMenu?.openFor(table as TableSummary, point)} />
{/if}

<style>
	/* Cards want more room than a reading column, so the page always starts below the trail and navigation. */
	:global(.tables-page.page--wide) {
		max-width: var(--content-max-width);
		padding-top: calc(var(--nav-lane) + var(--space-5));
	}
</style>
