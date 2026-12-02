<script lang="ts">
	import favicon from '$lib/assets/favicon.png';
	import '../app.css';
	import { updated } from '$app/state';
	import { beforeNavigate } from '$app/navigation';
	import { freshenOnReturn } from '$lib/fresh-page';
	import CursorPresence from '$lib/components/cursors/CursorPresence.svelte';
	import { onMount } from 'svelte';
	import { installApp } from '$lib/install-app.svelte';
	import { page } from '$app/state';
	import { offlineSync } from '$lib/offline-sync.svelte';
	import { deviceLicenseKey } from '$lib/tldraw-license';
	import SyncStatus from '$lib/components/offline/SyncStatus.svelte';
	import { usePageTransitions } from '$lib/page-transitions';

	let { children } = $props();

	const framed = () => {
		try {
			return window.self !== window.top;
		} catch {
			return true;
		}
	};
	// A tab open since before a deploy runs the code it loaded then. Coming back to it loads the page
	// again, and so does following a link from it, so nobody is left on an old version of the site.
	beforeNavigate(({ willUnload, to, cancel }) => {
		if (willUnload || !to?.url || to.url.origin !== location.origin) return;
		if (updated.current) location.href = to.url.href;
		// Offline, moving within the site can't fetch the next page's data, and SvelteKit would show its
		// error page. Loading the page whole lets the service worker answer: a kept table, or the offline page.
		else if (navigator.onLine === false || offlineSync.offline) {
			cancel();
			// What a table page has waiting goes on the device first: loading the next page ends this one.
			const href = to.url.href;
			void offlineSync.keepAll().then(() => (location.href = href));
		}
	});
	onMount(() => (framed() ? undefined : freshenOnReturn(() => updated.check())));
	// The browser's offer to install Sandtable can come on any page; the account page shows it.
	onMount(() => installApp.watch());
	/** The table whose page is open, if any: it sends its own changes and shows its own status. */
	const openTable = () => (page.url.pathname === '/tables/draft' ? page.url.searchParams.get('id') : (/^\/tables\/([a-z0-9-]+)\/?$/.exec(page.url.pathname)?.[1] ?? null));
	// Whatever page is open sends what this device kept without a connection (`$lib/offline-sync`).
	let syncing = $state(false);
	onMount(() => {
		if (framed()) return;
		syncing = true;
		// A table made on this device opens without the server, so keep tldraw's key here ahead of time.
		void deviceLicenseKey();
		return offlineSync.watch(openTable);
	});
	// Opening a table zooms its card into the board; leaving shrinks it back (`$lib/page-transitions`).
	usePageTransitions();
</script>

<svelte:head>
	<link rel="icon" type="image/png" sizes="128x128" href={favicon} />
	<link rel="manifest" href="/manifest.webmanifest" />
	<link rel="apple-touch-icon" href="/icons/apple-touch-icon.png" />
</svelte:head>

{@render children?.()}

{#if syncing && !openTable() && page.url.pathname !== '/offline-status'}<SyncStatus />{/if}

<!-- Other people's cursors on this page, and chat by your own (press C). -->
<CursorPresence />
