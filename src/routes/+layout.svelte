<script lang="ts">
	import favicon from '$lib/assets/favicon.png';
	import '../app.css';
	import { updated } from '$app/state';
	import { beforeNavigate } from '$app/navigation';
	import { freshenOnReturn } from '$lib/fresh-page';
	import CursorPresence from '$lib/components/cursors/CursorPresence.svelte';
	import { onMount } from 'svelte';
	import { installApp } from '$lib/install-app.svelte';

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
	beforeNavigate(({ willUnload, to }) => {
		if (updated.current && !willUnload && to?.url) location.href = to.url.href;
	});
	onMount(() => (framed() ? undefined : freshenOnReturn(() => updated.check())));
	// The browser's offer to install Sandtable can come on any page; the account page shows it.
	onMount(() => installApp.watch());
</script>

<svelte:head>
	<link rel="icon" type="image/png" sizes="128x128" href={favicon} />
	<link rel="manifest" href="/manifest.webmanifest" />
	<link rel="apple-touch-icon" href="/icons/apple-touch-icon.png" />
</svelte:head>

{@render children?.()}

<!-- Other people's cursors on this page, and chat by your own (press C). -->
<CursorPresence />
