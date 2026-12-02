<script lang="ts">
	import { page } from '$app/state';
	import { onMount } from 'svelte';
	import Nav from '$lib/components/Nav.svelte';
	import { Heading, Page, PageHeader } from '$lib/components/ui';
	import { isLocalTable, keptTable, knownPerson } from '$lib/offline-tables';
	import { siteLicenseKey } from '$lib/tldraw-license';
	import type { Table } from '$lib/tables';
	import type { PageData } from '../[id]/$types';
	import TablePage from '../[id]/+page.svelte';

	/*
	 * A table made on this device while Sandtable couldn't be reached. It opens as any table does, from
	 * its copy here; the table's page sends it to Sandtable once it can, and moves to its real address.
	 */
	let data = $state<PageData | null>(null);
	let problem = $state('');

	onMount(async () => {
		const id = page.url.searchParams.get('id') ?? '';
		const person = knownPerson();
		const copy = person && isLocalTable(id) ? await keptTable(person.id, id) : null;
		// Sandtable has it now: go to it there.
		if (copy?.movedTo) return location.replace(`/tables/${copy.movedTo}`);
		if (!person || !copy?.local) {
			problem = 'This table isn’t on this device. Tables made without a connection are kept only on the device they were made on, until they reach Sandtable.';
			return;
		}
		const table: Table = { id, owner: person.id, name: copy.name ?? 'Untitled table', created: copy.changed, updated: copy.changed, count: 0, preview: [], document: copy.document, published: false };
		data = { id, table, pass: null, calls: null, by: { name: person.name, handle: person.handle ?? '' }, owner: true, ai: {}, tldrawKey: siteLicenseKey() } as unknown as PageData;
	});
</script>

{#if data}
	<TablePage {data} />
{:else if problem}
	<Nav />
	<Page as="main">
		<PageHeader trail={[{ label: 'Tables', href: '/tables', icon: '🗂️' }]} tight>
			<Heading level={1} size="display">Not on this device</Heading>
		</PageHeader>
		<p>{problem}</p>
		<p><a href="/tables">Your tables</a></p>
	</Page>
{/if}
