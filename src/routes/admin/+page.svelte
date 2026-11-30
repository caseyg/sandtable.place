<script lang="ts">
	import { onMount } from 'svelte';
	import type { PageData } from './$types';
	import Nav from '$lib/components/Nav.svelte';
	import { Button, Notice, Page, PageHeader, Switch, TextField } from '$lib/components/ui';
	import Section from '$lib/components/ui/Section.svelte';

	let { data }: { data: PageData } = $props();

	interface Invite { code: string; note: string; uses: number | null; created: string; expires: string | null; url: string }
	interface Person { id: string; name: string; handle: string | null; email: string; admin: boolean; created: string }

	let invites = $state<Invite[]>([]);
	let people = $state<Person[]>([]);
	let open = $state(false);
	let problem = $state('');
	let note = $state('');
	let uses = $state('1');
	let days = $state('14');
	let made = $state<Invite | null>(null);

	async function load() {
		const response = await fetch('/api/admin', { credentials: 'same-origin', cache: 'no-store' });
		const body = (await response.json().catch(() => ({}))) as { invites?: Invite[]; users?: Person[]; settings?: { openSignup: boolean }; error?: string };
		if (!response.ok) return void (problem = body.error ?? 'Couldn’t load.');
		invites = body.invites ?? [];
		people = body.users ?? [];
		open = body.settings?.openSignup ?? false;
	}

	async function post(body: unknown) {
		problem = '';
		const response = await fetch('/api/admin', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json', 'x-csrf-token': data.csrf }, body: JSON.stringify(body) });
		const result = (await response.json().catch(() => ({}))) as { invite?: Invite; error?: string };
		if (!response.ok) throw new Error(result.error ?? 'That didn’t go through.');
		return result;
	}

	async function invite(event: SubmitEvent) {
		event.preventDefault();
		try {
			made = (await post({ action: 'invite', note, uses: uses.trim() === '' ? null : Number(uses), days: Number(days) || null })).invite ?? null;
			note = '';
			await load();
		} catch (cause) {
			problem = (cause as Error).message;
		}
	}

	async function revoke(code: string) {
		try {
			await post({ action: 'revoke', code });
			await load();
		} catch (cause) {
			problem = (cause as Error).message;
		}
	}

	let ready = false;
	$effect(() => {
		const value = open;
		if (!ready) return;
		post({ action: 'open', value }).catch((cause) => (problem = (cause as Error).message));
	});

	onMount(async () => {
		await load();
		ready = true;
	});

	const day = (iso: string) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
	const copy = (text: string) => navigator.clipboard?.writeText(text);
</script>

<svelte:head>
	<title>Invites and people - Sandtable</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<Nav />

<Page as="main" width="wide">
	<PageHeader trail={[{ label: 'Sandtable', href: '/', icon: '⏳' }, { label: 'Admin', href: '', current: true }]} title="Invites and people" description="Only names, emails and join dates are shown here. Nobody’s sources, copies or drafts can be reached from this page." />

	{#if problem}<Notice tone="error" role="alert">{problem}</Notice>{/if}

	<Section title="Sign-up">
		<Switch bind:checked={open}>Anyone can sign up without an invite</Switch>
	</Section>

	<Section title="New invite">
		<form class="invite" onsubmit={invite}>
			<TextField label="Note" hint="Who it’s for. Only you see this." bind:value={note} />
			<TextField label="Uses" hint="Leave empty for unlimited." inputmode="numeric" bind:value={uses} />
			<TextField label="Days until it expires" hint="Leave empty for never." inputmode="numeric" bind:value={days} />
			<div><Button type="submit" variant="primary">Make an invite link</Button></div>
		</form>
		{#if made}
			<Notice role="status">Invite ready: <code>{made.url}</code> <Button variant="quiet" onclick={() => copy(made!.url)}>Copy</Button></Notice>
		{/if}
	</Section>

	<Section title="Invites">
		{#if invites.length}
			<ul class="rows">
				{#each invites as one (one.code)}
					<li>
						<span><strong>{one.note || 'No note'}</strong> <span class="muted">{one.uses === null ? 'unlimited' : `${one.uses} left`}{one.expires ? `, until ${day(one.expires)}` : ''}</span></span>
						<span><Button variant="quiet" onclick={() => copy(one.url)}>Copy link</Button> <Button variant="quiet" onclick={() => revoke(one.code)}>Revoke</Button></span>
					</li>
				{/each}
			</ul>
		{:else}
			<p class="muted">No invites yet.</p>
		{/if}
	</Section>

	<Section title="People">
		<ul class="rows">
			{#each people as person (person.id)}
				<li><span><strong>{person.name}</strong>{person.handle ? ` @${person.handle}` : ''}{person.admin ? ' (admin)' : ''} <span class="muted">{person.email}</span></span> <span class="muted">joined {day(person.created)}</span></li>
			{/each}
		</ul>
	</Section>
</Page>

<style>
	.invite {
		display: grid;
		gap: var(--space-3);
		max-width: 28rem;
	}

	.rows {
		display: grid;
		gap: var(--space-2);
		padding: 0;
		list-style: none;
	}

	.rows li {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-2);
		padding-bottom: var(--space-2);
		border-bottom: 1px solid var(--border);
	}

	.muted {
		color: var(--text-muted);
	}

	code {
		word-break: break-all;
	}
</style>
