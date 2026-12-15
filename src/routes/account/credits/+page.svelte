<script lang="ts">
	import type { ActionData, PageData } from './$types';
	import Nav from '$lib/components/Nav.svelte';
	import { Button, Checkbox, Notice, Page, PageHeader, TextField } from '$lib/components/ui';
	import Section from '$lib/components/ui/Section.svelte';

	let { data, form }: { data: PageData; form: ActionData } = $props();

	const n = (count: number) => count.toLocaleString('en-US');
	const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;
	const day = (iso: string) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
	const KINDS: Record<string, string> = { purchase: 'Bought', gift: 'Gift', returned: 'Gift declined, back to you', grant: 'Given by Sandpile' };
	const STATUS: Record<string, string> = { pending: 'Waiting for them', accepted: 'Accepted', declined: 'Declined, credits came back to you' };

	let giftEmail = $state('');
	let giftNote = $state('');
	let giftFree = $state(false);
	const canGift = $derived(data.billing || data.admin);
</script>

<svelte:head>
	<title>Credits - Sandpile</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<Nav />

<Page as="main">
	<PageHeader
		trail={[{ label: 'Sandtable', href: '/', icon: '⏳' }, { label: 'Account', href: '/account/' }, { label: 'Credits', href: '', current: true }]}
		title="Credits"
		description="One credit processes one link: its page read, a screenshot, a summary and its meaning. You pay what that costs Sandpile, and nothing more."
	/>

	{#if form?.problem}<Notice tone="error">{form.problem}</Notice>{/if}
	{#if data.paid}<Notice role="status">Thanks. Your credits arrive as soon as Stripe confirms the payment, usually within a few seconds.</Notice>{/if}
	{#if form && 'gifted' in form}<Notice role="status">Gift sent. They’ll see it next time they sign in.</Notice>{/if}
	{#if form && 'answered' in form}<Notice role="status">{form.answered === 'accepted' ? 'Gift accepted. The credits are yours.' : 'Gift declined. The credits went back to the giver.'}</Notice>{/if}

	<section class="left" aria-label="What’s left">
		<p class="big">{n(data.left)} <span>requests left</span></p>
		{#if data.keys.length}
			<p class="small">
				On your starter key <code>pile_…{data.keys[0]}</code>{data.keys.length > 1 ? ` and ${data.keys.length - 1} more` : ''}: the same key keeps working as you add credits.
				{n(data.used)} used of {n(data.allowance)} free{data.balance ? ` and ${n(data.balance)} in credits` : ''}.
			</p>
		{:else}
			<p class="small">{n(data.balance)} in credits. <a href="/start">Get a starter key</a> to process links with them.</p>
		{/if}
	</section>

	{#if data.waiting.length}
		<Section title="Gifts for you">
			<ul class="gifts">
				{#each data.waiting as gift (gift.id)}
					<li>
						<div>
							<strong>{gift.other}</strong> gave you {n(gift.requests)} requests.
							{#if gift.note}<q>{gift.note}</q>{/if}
							<p class="small">They’ll see whether you accept, never what you do with them.</p>
						</div>
						<form method="POST" action="?/answer" class="row">
							<input type="hidden" name="csrf" value={data.csrf} />
							<input type="hidden" name="gift" value={gift.id} />
							<Button type="submit" name="answer" value="decline" variant="secondary">Decline</Button>
							<Button type="submit" name="answer" value="accept" variant="primary">Accept</Button>
						</form>
					</li>
				{/each}
			</ul>
		</Section>
	{/if}

	<Section title="Add credits">
		{#if !data.billing}
			<Notice>Buying credits opens when Sandpile leaves invite-only. Until then, ask for an invite and credits come with it.</Notice>
		{/if}
		<div class="packs">
			{#each data.packs as pack (pack.requests)}
				<form method="POST" action="?/buy" class="pack">
					<input type="hidden" name="csrf" value={data.csrf} />
					<input type="hidden" name="requests" value={pack.requests} />
					<p class="count">{n(pack.requests)} <span>requests</span></p>
					<p class="price">{money(pack.cents)}</p>
					<p class="small">{money(pack.work)} of processing + {money(pack.fee)} Stripe fee</p>
					<Button type="submit" variant="primary" disabled={!data.billing}>{data.billing ? "Buy" : "Opens soon"}</Button>
				</form>
			{/each}
		</div>
		<p class="small">At cost: about {money(data.perThousand)} per 1,000 requests for Browser Rendering, Workers AI and storage, plus Stripe’s 2.9% + 30¢ on each payment. Credits don’t expire.</p>
	</Section>

	<Section title="Give credits to a friend">
		<form method="POST" action="?/gift" class="gift">
			<input type="hidden" name="csrf" value={data.csrf} />
			<TextField label="Their email" name="email" type="email" bind:value={giftEmail} autocomplete="off" hint="The address they sign in to Sandpile with." />
			<label class="field">
				<span>How many</span>
				<select name="requests">
					{#each data.packs as pack (pack.requests)}<option value={pack.requests}>{n(pack.requests)} requests · {money(pack.cents)}</option>{/each}
				</select>
			</label>
			<TextField label="A note (optional)" name="note" bind:value={giftNote} autocomplete="off" />
			{#if data.admin}<Checkbox bind:checked={giftFree} name="free" value="yes">Give it free, as Sandpile’s admin</Checkbox>{/if}
			<p class="small">They choose to accept or decline. You’ll see which, and never what they process. If they decline, the credits come back to you.</p>
			<div><Button type="submit" variant="primary" disabled={!canGift || (!data.billing && !giftFree)}>{giftFree ? 'Give' : 'Pay and give'}</Button></div>
		</form>
	</Section>

	{#if data.given.length}
		<Section title="Gifts you’ve given">
			<ul class="list">
				{#each data.given as gift (gift.id)}
					<li><span>{n(gift.requests)} requests to {gift.other}</span><span class="small">{STATUS[gift.status] ?? gift.status} · {day(gift.created)}</span></li>
				{/each}
			</ul>
		</Section>
	{/if}

	{#if data.ledger.length}
		<Section title="History">
			<ul class="list">
				{#each data.ledger as row (row.id)}
					<li>
						<span>{row.requests > 0 ? '+' : ''}{n(row.requests)} · {KINDS[row.kind] ?? row.kind}{row.from ? ` from ${row.from}` : ''}</span>
						<span class="small">{row.cents ? `${money(row.cents)} · ` : ''}{day(row.created)}</span>
					</li>
				{/each}
			</ul>
		</Section>
	{/if}
</Page>

<style>
	.left {
		display: grid;
		gap: var(--space-2);
		padding: var(--space-4) 0;
	}

	.big {
		margin: 0;
		font-size: var(--fs-2xl);
		font-weight: 600;
		font-variant-numeric: tabular-nums;
	}

	.big span,
	.count span {
		font-size: var(--fs-base);
		font-weight: 400;
		color: var(--text-muted);
	}

	.small {
		margin: 0;
		font-size: var(--fs-sm);
		color: var(--text-muted);
	}

	.packs {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(11rem, 1fr));
		gap: var(--space-3);
		margin-bottom: var(--space-3);
	}

	.pack {
		display: grid;
		gap: var(--space-1);
		padding: var(--space-4);
		border: 1px solid var(--border-subtle);
		border-radius: var(--radius-lg, 12px);
	}

	.pack p {
		margin: 0;
	}

	.count {
		font-weight: 600;
	}

	.price {
		font-size: var(--fs-xl);
		font-variant-numeric: tabular-nums;
	}

	.gift {
		display: grid;
		gap: var(--space-3);
		max-width: 30rem;
	}

	.field {
		display: grid;
		gap: var(--space-1);
	}

	select {
		font: inherit;
		padding: var(--space-2);
		border-radius: var(--radius-md, 8px);
		border: 1px solid var(--border-strong);
		background: var(--surface-input, transparent);
		color: inherit;
	}

	.gifts,
	.list {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		gap: var(--space-3);
	}

	.gifts li {
		display: flex;
		gap: var(--space-3);
		justify-content: space-between;
		align-items: center;
		flex-wrap: wrap;
	}

	.list li {
		display: flex;
		justify-content: space-between;
		gap: var(--space-3);
		flex-wrap: wrap;
	}

	.row {
		display: flex;
		gap: var(--space-2);
	}
</style>
