<script lang="ts">
	import { untrack } from 'svelte';
	import { goto } from '$app/navigation';
	import { accountSession } from '$lib/account-client';
	import { pageCommands, sitePalette } from '$lib/page-commands.svelte';
	import { visibleSections } from '$lib/site-sections';
	import { CommandPalette, PullDown, type CommandOption, type CommandSection } from '$lib/components/ui';

	let { open = $bindable(false) }: { open?: boolean } = $props();
	let query = $state('');

	// `sitePalette.open` says whether the palette is open, however it was opened: a page's own button
	// can open it there, and a page can close it there (a table opening tldraw's palette in its place).
	$effect(() => {
		const wanted = sitePalette.open;
		untrack(() => (open = wanted));
	});
	$effect(() => {
		const shown = open;
		untrack(() => (sitePalette.open = shown));
	});

	let who = $state({ signedIn: false, admin: false });
	$effect(() => {
		if (open) void accountSession().then(({ user }) => (who = { signedIn: !!user, admin: !!user?.admin }));
	});
	const places: CommandOption[] = $derived([
		...visibleSections(who).map(({ href, label, icon, keywords }) => ({ value: `go:${href}`, label, icon, keywords })),
		who.signedIn ? { value: 'go:/account/', label: 'Account and sources', icon: '👤', keywords: ['link', 'are.na', 'bluesky', 'mastodon', 'raindrop', 'readwise', 'export', 'delete'] } : { value: 'go:/signin/', label: 'Sign in', icon: '👤', keywords: ['log in', 'account'] }
	]);

	const term = $derived(query.trim());
	const forPage = $derived(pageCommands());

	// A page's section can search for what was typed (tables by what is on them); its results join the section.
	let found = $state<Record<string, CommandOption[]>>({});
	const searchers = $derived(forPage.filter((section) => section.search));
	$effect(() => {
		const typed = term;
		const asking = searchers;
		if (typed.length < 2 || !asking.length) {
			found = {};
			return;
		}
		const controller = new AbortController();
		const timer = setTimeout(() => {
			for (const section of asking) {
				section.search!(typed, controller.signal)
					.then((items) => {
						if (!controller.signal.aborted) found = { ...found, [section.label]: items.map((item) => ({ ...item, always: true })) };
					})
					.catch(() => undefined);
			}
		}, 200);
		return () => {
			clearTimeout(timer);
			controller.abort();
		};
	});
	const withFound = (label: string, items: CommandOption[]) => {
		const more = found[label] ?? [];
		const values = new Set(more.map((item) => item.value));
		return [...more, ...items.filter((item) => !values.has(item.value))];
	};

	const sections: CommandSection[] = $derived([...forPage.map(({ label, items }) => ({ label, items: withFound(label, items) })), { label: 'Go to', items: places }]);

	// Commands that go to a page are links too, so ⌘-click can open them in a new tab.
	const LINK = /^(?:go|open):(.+)$/;
	const linked = (item: CommandOption): CommandOption => ({ ...item, href: item.href ?? item.value.match(LINK)?.[1], items: item.items?.map(linked) });
	const linkedSections = $derived(sections.map((section) => ({ ...section, items: section.items.map(linked) })));

	function onAction(value: string) {
		const page = forPage.find((section) => section.run && withFound(section.label, section.items).some((item) => item.value === value));
		if (page && !value.startsWith('go:')) return page.run?.(value);
		const [kind, ...rest] = value.split(':');
		const target = rest.join(':');
		if (kind === 'go') return goto(target);
		if (kind === 'open') return void window.location.assign(target);
	}
</script>

<!-- On a phone, with no keyboard shortcut, pulling down from the top of the page opens it. -->
<PullDown onPull={() => (open = true)} disabled={open} />
<CommandPalette sections={linkedSections} {onAction} bind:open bind:query />
