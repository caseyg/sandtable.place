<script lang="ts">
	import type { PageData } from './$types';
	import Nav from '$lib/components/Nav.svelte';
	import DataBrowser from '$lib/components/account/DataBrowser.svelte';
	import { Page, PageHeader } from '$lib/components/ui';

	let { data }: { data: PageData } = $props();

	/** Keeps the address in step with what is open, without a new entry in the history for each. */
	function place(at: { source?: string; item?: string }) {
		const url = new URL(location.href);
		url.search = '';
		if (at.source) url.searchParams.set('source', at.source);
		if (at.item) url.searchParams.set('item', at.item);
		history.replaceState(history.state, '', url);
	}
</script>

<svelte:head>
	<title>What we keep for you - Sandtable</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<Nav />

<Page as="main" width="full" class="data-page">
	<PageHeader
		trail={[{ label: 'Sandtable', href: '/', icon: '⏳' }, { label: 'Account', href: '/account/' }, { label: 'What we keep', href: '', current: true }]}
		title="What we keep for you"
		description="Everything copied from your sources, exactly as it is kept: the text, pictures, what was read in them, likeness, and the record each service sent. Only you can see this page."
	/>
	<DataBrowser source={data.source || undefined} item={data.item || undefined} onplace={place} />
</Page>
