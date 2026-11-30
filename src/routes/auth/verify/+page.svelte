<script lang="ts">
	import type { PageData } from './$types';
	import Nav from '$lib/components/Nav.svelte';
	import { Button, Page, PageHeader } from '$lib/components/ui';

	let { data }: { data: PageData } = $props();
</script>

<svelte:head>
	<title>Sign in - Sandtable</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<Nav />

<Page as="main" class="verify-page">
	<PageHeader trail={[{ label: 'Sandtable', href: '/', icon: '⏳' }, { label: 'Sign in', href: '', current: true }]} title="Sign in to Sandtable" description="This link works once, for 15 minutes." />
	<form method="POST">
		<input type="hidden" name="token" value={data.token} />
		<Button type="submit" variant="primary">Sign in</Button>
	</form>
</Page>

<style>
	form {
		margin-top: var(--space-5);
	}
</style>
