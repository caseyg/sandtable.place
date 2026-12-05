<script lang="ts">
	import Nav from '$lib/components/Nav.svelte';
	import { Button, Page } from '$lib/components/ui';
	import FallingSand from '$lib/components/home/FallingSand.svelte';
	import ServiceMark from '$lib/components/home/ServiceMark.svelte';
	import { accountSession } from '$lib/account-client';
	import { onMount } from 'svelte';

	// This page is the same file for everyone; once it is up, someone already signed in is offered their tables instead of signing in.
	let signedIn = $state(false);
	onMount(() => { void accountSession().then(({ user }) => (signedIn = !!user)); });
</script>

<svelte:head>
	<title>Sandtable</title>
	<meta name="description" content="Sandtable is a shared canvas for the things you’ve saved: pull from Are.na, Bluesky, Mastodon, Raindrop, your website and Readwise, arrange it together on a table, and talk it through on a call." />
</svelte:head>

<FallingSand />

<Nav currentPage="home" />

<Page as="main" class="home">
	<section class="hero">
		<h1>Sandtable</h1>
		<p class="lede">A shared canvas for the things you’ve saved. Bring in what you keep on <span class="service"><ServiceMark service="arena" />Are.na</span>, <span class="service"><ServiceMark service="bluesky" />Bluesky</span>, <span class="service"><ServiceMark service="mastodon" />Mastodon</span>, <span class="service"><ServiceMark service="raindrop" />Raindrop</span>, your own website and <span class="service"><ServiceMark service="readwise" />Readwise</span>, then spread it out on a table, arrange it with friends, and talk it through.</p>
		<div class="actions">
			{#if signedIn}
				<Button href="/tables/" variant="primary">Your tables</Button>
			{:else}
				<Button href="/signin/" variant="primary">Sign in</Button>
				<Button href="/tables/">See published tables</Button>
			{/if}
		</div>
		<p class="small">Sandtable is invite-only for now.</p>
	</section>

	<section class="points">
		<div>
			<h2>Your things, findable</h2>
			<p>Link your sources and search all of it from any table, by words, or by likeness if you turn that on. Only public things are read, unless you choose to add <span class="service"><ServiceMark service="readwise" />Readwise</span> or private Raindrop collections, or bring in your browser’s bookmarks.</p>
		</div>
		<div>
			<h2>Tables together</h2>
			<p>Everyone on a table moves things at once, with live cursors, a video call, and voice notes that turn into blocks.</p>
		</div>
		<div>
			<h2>Private by default</h2>
			<p>Your copy is yours alone. Download it or delete it any time. <a href="/about/data/">How your data is handled</a>.</p>
		</div>
		<div>
			<h2>AI only if you ask</h2>
			<p>Voice notes, naming tables, finding similar things and reading pictures all use AI, and all start off. Turn on just the parts you want. They run on a cooperative provider on renewable power unless you choose a corporate one. On a shared table, a part works only if everyone there has it on.</p>
		</div>
	</section>
</Page>

<style>
	/* Above the sand, which sits fixed behind the page. */
	:global(.home) {
		position: relative;
		z-index: 1;
	}

	.hero {
		padding: var(--space-6, 3rem) 0 var(--space-5);
	}

	h1 {
		margin: 0 0 var(--space-3);
		font-size: clamp(2.2rem, 7vw, 3.6rem);
		letter-spacing: -0.02em;
	}

	.lede {
		max-width: 38rem;
		font-size: 1.15rem;
	}

	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2);
		margin: var(--space-4) 0 var(--space-2);
	}

	/* Keep each mark on the same line as its name. */
	.service {
		white-space: nowrap;
	}

	.small {
		color: var(--text-muted);
		font-size: var(--font-size-sm, 0.875rem);
	}

	.points {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(15rem, 100%), 1fr));
		gap: var(--space-5);
		padding-bottom: var(--space-6, 3rem);
	}

	.points h2 {
		margin: 0 0 var(--space-2);
		font-size: 1.05rem;
	}

	.points p {
		margin: 0;
		color: var(--text-muted);
	}
</style>
