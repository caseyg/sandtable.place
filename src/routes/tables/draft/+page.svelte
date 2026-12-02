<script lang="ts">
	import { page } from '$app/state';
	import { onMount } from 'svelte';
	import Nav from '$lib/components/Nav.svelte';
	import { Heading, Page, PageHeader } from '$lib/components/ui';
	import { keptTable, knownPerson } from '$lib/offline-tables';
	import { deviceLicenseKey } from '$lib/tldraw-license';
	import type { Table } from '$lib/tables';
	import { cleanAiChoice, type AiChoice } from '$lib/ai-features';
	import type { PageData } from '../[id]/$types';
	import TablePage from '../[id]/+page.svelte';

	/*
	 * A table made on this device while Sandtable couldn't be reached. It opens as any table does, from
	 * its copy here; the table's page sends it to Sandtable once it can, and moves to its real address.
	 */
	let data = $state<PageData | null>(null);
	let problem = $state('');

	/*
	 * Which AI features work here. A new table has only its owner, so it is the owner's own choice: as last
	 * known on this device at once, then as Sandtable says. Without it a new table opened with no microphone
	 * until it was reloaded at its real address (Casey, 2026-12-02).
	 */
	const AI_KEPT = 'sandtable:ai-choice';
	function keptAi(): AiChoice {
		try { return cleanAiChoice(JSON.parse(localStorage.getItem(AI_KEPT) ?? 'null')); } catch { return {}; }
	}
	async function freshAi(): Promise<AiChoice | null> {
		try {
			const answer = await fetch('/api/account/ai', { headers: { accept: 'application/json' } });
			if (!answer.ok) return null;
			const choice = cleanAiChoice(((await answer.json()) as { choice?: unknown }).choice);
			try { localStorage.setItem(AI_KEPT, JSON.stringify(choice)); } catch { /* private window */ }
			return choice;
		} catch {
			return null;
		}
	}

	onMount(async () => {
		const id = page.url.searchParams.get('id') ?? '';
		const person = knownPerson();
		// The device's database can be held by a page left a moment ago: wait a little, then say so.
		const read = person && id ? keptTable(person.id, id) : Promise.resolve(null);
		const copy = await Promise.race([read, new Promise<'slow'>((resolve) => setTimeout(() => resolve('slow'), 4000))]);
		if (copy === 'slow') {
			problem = 'This device’s storage didn’t answer. Close Sandtable and open it again to get to this table.';
			return;
		}
		// Sandtable has it now: go to it there.
		if (copy?.movedTo) return location.replace(`/tables/${copy.movedTo}`);
		if (!person || !copy) {
			problem = 'This table isn’t on this device. Tables made without a connection are kept only on the device they were made on, until they reach Sandtable.';
			return;
		}
		const table: Table = { id, owner: person.id, name: copy.name ?? 'Untitled table', created: copy.changed, updated: copy.changed, count: 0, preview: [], document: copy.document, published: copy.published ?? false };
		data = { id, table, pass: null, calls: null, by: { name: person.name, handle: person.handle ?? '' }, owner: true, ai: keptAi(), tldrawKey: await deviceLicenseKey() } as unknown as PageData;
		const fresh = await freshAi();
		// In place: a new `data` would open the page afresh.
		if (fresh && data) data.ai = fresh;
	});
</script>

{#if data}
	<TablePage {data} />
{:else if problem}
	<Nav />
	<Page as="main">
		<PageHeader trail={[{ label: 'Tables', href: '/tables', icon: '🗂️' }]} tight>
			<Heading level={1} size="display">{problem.startsWith('This device’s storage') ? 'Couldn’t open this table' : 'Not on this device'}</Heading>
		</PageHeader>
		<p>{problem}</p>
		<p><a href="/tables">Your tables</a></p>
	</Page>
{/if}
