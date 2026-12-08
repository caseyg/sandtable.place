<script lang="ts">
	import { flushSync, tick, untrack } from 'svelte';
	import { blockKey, mergeBlocks, placedTest, typedLink, type Block, type LinkAs } from '$lib/tables';
	import { likeKey, type FeedItem, type LikeThing } from '$lib/table-feed';
	import type { LiveSaves } from '$lib/live-saves.svelte';
	import { linkedBlock } from '$lib/table-sources';
	import { siftPieces } from '$lib/table-pieces';
	import type { SearchPart, SourceFilter } from '$lib/table-sources';
	import { PDF_PAGE_CHOICES } from '$lib/table-menus';
	import type { PdfPages } from '$lib/table-render';
	import Button from '../ui/Button.svelte';
	import SegmentedPill from '../ui/SegmentedPill.svelte';
	import TextField from '../ui/TextField.svelte';
	import SidePanel from '../ui/SidePanel.svelte';
	import BlockFeed from './BlockFeed.svelte';
	import BlockList from './BlockList.svelte';
	import { mutualGroups, type MutualList } from '$lib/mutual';

	type Tab = 'page' | 'similar' | 'recent' | 'mutual' | 'site';

	interface Props {
		/** Finds site content; resolves null when there is no search index. */
		search: (query: string, filter: SourceFilter, limit?: number, onpart?: SearchPart) => Promise<Block[] | null>;
		/** Adds blocks to the middle of the table. Blocks can also be dragged onto it. */
		onadd: (blocks: Block[]) => void;
		onclose?: () => void;
		/** Blocks already on the table, by `placedKeys`; they stay listed, in gray. */
		placed?: string[];
		/** Goes to a block that is on the table already: what a click on a gray line does. */
		ongoto?: (block: Block) => void;
		/**
		 * The block selected on the table: its page's pictures, posts and paragraphs are offered first. When
		 * it changes while the picker is open, the lists turn to the new one, and what was being looked
		 * for is dropped. A list the person chose (Recent, or a search under way) stays showing.
		 */
		source?: Block;
		/** Reads a block's page into pieces. */
		pieces?: (block: Block) => Promise<Block[]>;
		/** The signed-in owner also gets a Raindrop filter for their bookmarks, which only they can see. */
		owner?: boolean;
		/**
		 * Everything posted and saved since a time. With it the picker has a Recent list: a group for each
		 * day, newest first, for a roundup of the week.
		 */
		recent?: (since: Date) => Promise<FeedItem[]>;
		/** Live mode for Recent: watching for new saves while the table is open. */
		live?: LiveSaves;
		/** Linked sources nothing new is copied from, by name, for Recent to say so. */
		paused?: string[];
		/**
		 * Everything selected on the table, to find the like of: blocks, and stickies and text
		 * boxes by their words. Left out, it is `source` alone.
		 */
		like?: LikeThing[];
		/** The ids on the table of what `like` lists. Things added from Similar are linked from them by a dashed line: `onaddlinked`, or a drag. */
		linkFrom?: string[];
		/** The id on the table of `source`. Pieces of its page are linked from it by a solid line (pages it links to, with 🔗 on the line): `onaddlinked`, or a drag. */
		sourceFrom?: string[];
		/** Adds blocks to be linked from what they came of (`from`, ids on the table): pieces from their block, the like of the selection from the selection. Left out, they are added like any others. */
		onaddlinked?: (blocks: Block[], from: string[], as: LinkAs) => void;
		/** Saved things like what is selected. With it, the picker also offers what is like the selection. What is found along the way is shown as it is told to `onpart`; `signal` ends the looking when the selection moves on. */
		similar?: (things: LikeThing[], onpart?: (blocks: Block[]) => void, signal?: AbortSignal) => Promise<Block[]>;
		/** With it, the selected block's list has Screenshot: its page as a picture beside it. */
		onscreenshot?: (pages?: PdfPages) => void;
		/** The selected block is a PDF: its first page or all its pages are offered in place of a screenshot. */
		pdf?: boolean;
		/** A screenshot is being taken. */
		shooting?: boolean;
		/** Kept open as a sidebar down the right of the page instead of a menu. */
		pinned?: boolean;
		/** With it, the picker has a button that moves it between the menu and the sidebar. */
		onpin?: (pinned: boolean) => void;
		/** The list showing. It starts on Recent in the sidebar and on Search in the menu. */
		tab?: Tab;
		/**
		 * The list to open on when the selection has both pieces and likes; left out, its pieces. Recent
		 * or Search is opened on as asked even with something selected (a selected link's next-node buttons).
		 */
		prefer?: 'page' | 'similar' | 'recent' | 'site';
		/**
		 * Told the lines that can be added from the list showing, top to bottom, and whether more are on
		 * their way: what a spoken "add the second one" counts along. The Recent feed isn't counted.
		 */
		onlisted?: (blocks: Block[], busy: boolean) => void;
		/**
		 * On a call with other signed-in people: what this person and they have both saved, from this
		 * person's own copy. With it the picker has a Mutual list, read again when `mutualKey` (who is on the call) changes.
		 */
		mutual?: () => Promise<MutualList | null>;
		mutualKey?: string;
		/** Numbers the lines that can be added, for adding by voice ("add the second one"). */
		numbered?: boolean;
		/** Starting query and filter, for stories. */
		query?: string;
		filter?: SourceFilter;
	}

	let { search, onadd, ongoto, onclose, placed = [], source, like, linkFrom, sourceFrom, onaddlinked, pieces, onscreenshot, pdf = false, shooting = false, owner = false, recent, live, paused, similar, mutual, mutualKey = '', pinned = false, onpin, prefer, onlisted, numbered = false, tab = $bindable(), query = $bindable(''), filter = $bindable('all') }: Props = $props();

	const onTable = $derived(placedTest(placed));
	/** A list's lines: the same link from several sources as one, and what is on the table in gray. */
	const rows = (blocks: Block[]) => mergeBlocks(blocks).map((block) => ({ block, placed: onTable(block) }));
	const left = (lines: { block: Block; placed: boolean }[]) => lines.filter((line) => !line.placed).map((line) => line.block);
	let found = $state<Block[]>([]);
	const resultRows = $derived(rows(found));
	const results = $derived(left(resultRows));

	// Where the picker rests with nothing selected: the week's feed in the sidebar, search in the menu.
	const home = $derived<Tab>(recent && pinned ? 'recent' : 'site');
	const showing = $derived(tab ?? home);

	// The selected block's page, read once per block, and what is like the selection; the picker
	// opens on the block's pieces when it has any, else on what is like what is selected.
	let parts = $state<Block[] | null>(null);
	let alike = $state<Block[] | null>(null);
	/** The block's page couldn't be read: said in the list's place, with a way to try again. */
	let unread = $state(false);
	/** What is like the selection so far, while more is looked for. */
	let alikeSoFar = $state<Block[]>([]);
	const sourceKey = $derived(source ? blockKey(source) : '');
	const things = $derived<LikeThing[]>(like ?? (source ? [{ block: source }] : []));
	const thingsKey = $derived(similar ? things.map(likeKey).join('\n') : '');
	const cut = $derived(pieces && sourceKey ? pieces : undefined);
	// A page that can be pictured keeps its list, even with nothing to take from it.
	const shot = $derived(!!onscreenshot && !!sourceKey);
	/** The lists have been turned to a selection once already: after that, a list the person chose stays. */
	let turned = false;
	$effect(() => {
		const key = `${sourceKey}\n${thingsKey}`;
		const first = !turned;
		turned = true;
		parts = null;
		alike = null;
		unread = false;
		alikeSoFar = [];
		sift = '';
		if (!key.trim() || (!cut && !thingsKey && !shot)) {
			// Nothing selected any more: back to the list the picker rests on.
			if (untrack(() => tab === 'page' || tab === 'similar')) tab = undefined;
			return;
		}
		let live = true;
		const looking = new AbortController();
		const from = untrack(() => source), likened = untrack(() => things);
		// The selection moved while the picker was open: Recent, once chosen, and a search under way stay; Similar stays Similar.
		const was = untrack(() => tab);
		const kept = !first && (was === 'recent' || was === 'mutual' || (was === 'site' && !!untrack(() => query).trim()) || (was === undefined && !!untrack(() => query).trim()));
		const wanted = untrack(() => prefer) === 'similar' || (!first && was === 'similar');
		const asked = untrack(() => prefer);
		if (asked === 'recent' || asked === 'site') tab = asked;
		else if (!kept) tab = (cut || shot) && !(wanted && thingsKey) ? 'page' : thingsKey ? 'similar' : 'page';
		const settle = () => {
			if (!live) return;
			// Leave a list that turned out empty for the next one that has something.
			if (tab === 'page' && parts?.length === 0 && !shot && !unread) tab = thingsKey && alike?.length !== 0 ? 'similar' : undefined;
			if (tab === 'similar' && alike?.length === 0) tab = parts?.length || shot || unread ? 'page' : undefined;
		};
		read = () => {
			parts = null;
			unread = false;
			void (cut && from ? cut(from).catch(() => { if (live) unread = true; return []; }) : Promise.resolve([])).then((next) => {
				if (live) parts = next;
				settle();
			});
		};
		read();
		void (similar && thingsKey ? similar(likened, (sofar) => { if (live) alikeSoFar = sofar; }, looking.signal).catch(() => []) : Promise.resolve([])).then((next) => {
			if (live) alike = next;
			settle();
		});
		return () => {
			live = false;
			// What was being looked for is no longer wanted.
			looking.abort();
		};
	});
	/** Reads the selected block's page, again when it couldn't be read. */
	let read = () => {};
	/** Adding from a list whose things are joined to what they came of. */
	const linked = (from: string[] | undefined, as: LinkAs) => (onaddlinked && from?.length ? (blocks: Block[]) => onaddlinked(blocks, from, as) : onadd);
	/** Words typed to narrow the pieces down. */
	let sift = $state('');
	const allParts = $derived(rows(parts ?? []));
	const partRows = $derived(siftPieces(allParts, sift));
	// A passage found inside a page is listed under that page, set in.
	const alikeRows = $derived(rows(alike ?? alikeSoFar).map((row, at, all) => (row.block.kind === 'quote' && at > 0 && all.slice(0, at).findLast((one) => one.block.kind !== 'quote')?.block.title === row.block.title ? { ...row, inner: true } : row)));
	const partsLeft = $derived(left(partRows));
	const alikeLeft = $derived(left(alikeRows));
	// What a voice counts along: the lines of the list showing that can still be added.
	$effect(() => {
		if (!onlisted) return;
		if (showing === 'page' && sourceKey) onlisted(partsLeft, parts === null);
		else if (showing === 'similar' && thingsKey) onlisted(alikeLeft, alike === null);
		else if (showing === 'recent' && recent) onlisted([], false);
		else if (showing === 'mutual' && mutual) onlisted(sharedLeft, shared === null);
		else onlisted(results, phase === 'loading');
	});
	// Mutual is read when it is first shown, and again once someone joins or leaves the call.
	let shared = $state<MutualList | null>(null);
	let sharedFor: string | null = null;
	$effect(() => {
		const key = mutualKey;
		if (!mutual) {
			shared = null;
			sharedFor = null;
			if (untrack(() => tab) === 'mutual') tab = undefined;
			return;
		}
		if (showing !== 'mutual' || sharedFor === key) return;
		sharedFor = key;
		shared = null;
		// Only the answer for who is on the call now is shown.
		void mutual().then((list) => { if (sharedFor === key) shared = list ?? { people: [], items: [] }; });
	});
	const sharedGroups = $derived(shared ? mutualGroups(shared).map((group) => ({ label: group.label, rows: rows(group.blocks) })) : []);
	const sharedLeft = $derived(sharedGroups.flatMap((group) => left(group.rows)));
	const tabs = $derived.by(() => {
		const all = [
			...(sourceKey && ((pieces && parts?.length !== 0) || shot || unread) ? [{ label: 'Pieces', value: 'page', icon: '✂️' }] : []),
			...(thingsKey && alike?.length !== 0 ? [{ label: 'Similar', value: 'similar', icon: '🧲' }] : []),
			...(recent ? [{ label: 'Recent', value: 'recent', icon: '🗓️' }] : []),
			...(mutual ? [{ label: 'Mutual', value: 'mutual', icon: '🤝' }] : []),
			{ label: 'Search', value: 'site', icon: '🔎' }
		];
		// Every list reads the same way, emoji and word, however many there are: a row too long for the menu scrolls sideways.
		return all;
	});
	/** A list longer than this gets a box to filter it. */
	const SIFT_FROM = 5;
	let phase = $state<'idle' | 'loading' | 'done' | 'unavailable'>('idle');
	/** What is typed in the search box is an address: it can be added as a link. */
	const linking = $derived(typedLink(query));

	// The person's own sources; a search of everything looks in all of them.
	const filters = $derived([
		{ label: 'All', value: 'all' },
		...(owner
			? [
					{ label: 'Are.na', value: 'arena', icon: '✳️' },
					{ label: 'Bluesky', value: 'bluesky', icon: '🦋' },
					{ label: 'Mastodon', value: 'mastodon', icon: '🐘' },
					{ label: 'Raindrop', value: 'raindrop', icon: '💧' },
					{ label: 'Websites', value: 'websites', icon: '🌐' },
					{ label: 'Bookmarks', value: 'bookmarks', icon: '🔖' },
					{ label: 'Readwise', value: 'readwise', icon: '📖' },
					{ label: 'Uploads', value: 'uploads', icon: '🖼️' }
				]
			: [])
	]);

	// Each keystroke starts a search; only the latest one's results are shown.
	let latest = 0;
	$effect(() => {
		const run = ++latest;
		const q = query;
		const f = filter;
		phase = 'loading';
		const timer = setTimeout(async () => {
			// What each source finds is shown as it comes, under what is there already.
			const matches = await search(q, f, undefined, (sofar) => { if (run === latest) found = sofar; }).catch(() => []);
			if (run !== latest) return;
			found = matches ?? [];
			phase = matches === null ? 'unavailable' : 'done';
		}, q ? 150 : 0);
		return () => clearTimeout(timer);
	});

	let searchForm = $state<HTMLFormElement>();
	/**
	 * Puts the cursor in the search box, when that is the list showing: opening the menu to search
	 * shouldn't take a second tap. Called from the tap that opened it, so a phone raises its keyboard:
	 * the box is drawn at once (`flushSync`), since iOS only does so for a focus made during the tap.
	 */
	export function focusSearch() {
		const focus = () => searchForm?.querySelector('input')?.focus({ preventScroll: true });
		try {
			flushSync();
			focus();
		} catch {
			void tick().then(focus);
		}
	}
	/** Choosing a list; Search takes the cursor. */
	function choose(value: Tab) {
		tab = value;
		if (value === 'site') focusSearch();
	}

	/** Enter in the search box: an address typed there goes on the table as a link. */
	async function addLink(event: SubmitEvent) {
		event.preventDefault();
		if (!linking) return;
		const typed = query;
		query = '';
		// One of the site's posts or Casey's Are.na channels comes in drawn as itself.
		const block = await linkedBlock(typed, [], location.origin);
		if (block) onadd([block]);
	}

	const emptyMessage = $derived(phase === 'unavailable' ? (owner ? 'Search isn’t available here.' : 'Paste a link to add it. Sign in to search what you’ve saved.') : query.trim() && !linking ? 'Nothing matches.' : undefined);
</script>

{#snippet tabList()}
	<div class="tab-row"><SegmentedPill segments={tabs} size="sm" label="Add from" value={showing} onValueChange={(value) => choose(value as Tab)} /></div>
{/snippet}

{#snippet lists()}
	{#if showing === 'page' && sourceKey}
		{#if onscreenshot || unread || allParts.length > SIFT_FROM}
			<div class="page-actions">
				{#if allParts.length > SIFT_FROM}<div class="sift"><TextField label="Filter pieces" hideLabel type="search" bind:value={sift} placeholder="Filter" autocomplete="off" autocapitalize="off" /></div>{/if}
				{#if onscreenshot}
					{#if pdf}
						{#each PDF_PAGE_CHOICES as choice (choice.value)}
							<Button variant="secondary" size="sm" icon={choice.icon} disabled={shooting} aria-busy={shooting} onclick={() => onscreenshot(choice.value as PdfPages)}>{choice.label}</Button>
						{/each}
					{:else}
						<Button variant="secondary" size="sm" icon="camera" disabled={shooting} aria-busy={shooting} onclick={() => onscreenshot()}>Screenshot</Button>
					{/if}
				{/if}
				{#if unread}<Button variant="secondary" size="sm" icon="redo" onclick={() => read()}>Try again</Button>{/if}
			</div>
		{/if}
		<BlockList groups={[{ rows: partRows }]} clipped onadd={linked(sourceFrom, 'piece')} {ongoto} link={sourceFrom} linkAs="piece" {numbered} naming="kind" busy={parts === null} empty={unread ? 'That page couldn’t be read.' : sift.trim() ? 'Nothing matches.' : parts?.length === 0 ? 'Nothing to take from that page.' : undefined} />
	{:else if showing === 'similar' && thingsKey}
		<BlockList groups={[{ rows: alikeRows }]} clipped onadd={linked(linkFrom, 'alike')} {ongoto} link={linkFrom} linkAs="alike" {numbered} busy={alike === null} />
	{:else if showing === 'mutual' && mutual}
		<BlockList groups={sharedGroups} {onadd} {ongoto} {numbered} busy={shared === null} empty="Nothing you’ve both saved yet. Only what the others keep in public saves counts." />
	{:else if showing === 'recent' && recent}
		<BlockFeed load={recent} {onadd} {ongoto} {placed} {live} {paused} />
	{:else}
		<!-- One box for both: words search, and an address is added as a link. -->
		<form class="search" bind:this={searchForm} onsubmit={addLink}>
			<TextField label={owner ? 'Search posts, books, wiki, Are.na, Raindrop and Readwise, or paste a link' : 'Search posts, books, wiki and Are.na, or paste a link'} hideLabel type="search" bind:value={query} placeholder="Search or paste a link" autocomplete="off" autocapitalize="off" />
			{#if linking}<Button type="submit" variant="secondary" size="sm" icon="link">Add link</Button>{/if}
		</form>
		<div class="filters">
			<SegmentedPill segments={filters} size="sm" label="Show" compact={owner ? 'always' : false} value={filter} onValueChange={(value) => (filter = value as SourceFilter)} />
		</div>
		<BlockList groups={[{ rows: resultRows }]} clipped {onadd} {ongoto} {numbered} busy={phase === 'loading' && (!!query.trim() || filter !== 'all')} empty={emptyMessage} />
	{/if}
{/snippet}

{#if pinned}
	<!-- Kept open down the right of the page, beside the docked chat when that is open, for work that goes back and forth with the table. -->
	<SidePanel class="block-picker-panel" label="Add to table" compact {onclose}>
		{#snippet header()}<h2 class="heading">Add to table</h2>{/snippet}
		{#snippet actions()}
			{#if onpin}<Button variant="icon" size="sm" icon="sidebar" label="Back to a menu" pressed onclick={() => onpin(false)} />{/if}
		{/snippet}
		<div class="pinned">
			{#if tabs.length > 1}<div class="tabs">{@render tabList()}</div>{/if}
			{@render lists()}
		</div>
	</SidePanel>
{:else}
	<section class="block-picker" aria-label="Add to table">
		<!-- The lists to add from are the menu's heading: no title row above them. -->
		<header class="head">
			{#if tabs.length > 1}{@render tabList()}{:else}<h2 class="heading">Add to table</h2>{/if}
			<span class="head-actions">
				{#if onpin}<span class="pin"><Button variant="icon" size="sm" icon="sidebar" label="Keep open as a sidebar" onclick={() => onpin(true)} /></span>{/if}
				{#if onclose}<Button variant="icon" size="sm" icon="close" label="Close" onclick={onclose} />{/if}
			</span>
		</header>
		{@render lists()}
	</section>
{/if}

<style>
	.block-picker {
		display: flex;
		flex-direction: column;
		box-sizing: border-box;
		height: 100%;
		min-height: 0;
		padding: var(--space-3);
		border: 1px solid var(--border);
		border-radius: var(--radius-md);
		background: var(--bg-primary);
		box-shadow: 0 6px 24px rgb(0 0 0 / 0.18);
		/* The list scrolls, not the menu: its controls stay in reach. */
		overflow: hidden;
		font-size: var(--fs-sm);
		font-weight: var(--fw-regular);
		line-height: var(--lh-normal);
	}

	.head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-2);
	}

	.heading {
		margin: 0;
		font-size: var(--fs-base);
		font-weight: var(--fw-semibold);
	}

	/* The lists to add from, on one line: when they don't all fit beside the menu's buttons, they scroll sideways. */
	.tab-row {
		min-width: 0;
		overflow-x: auto;
		scrollbar-width: none;
	}

	.tab-row::-webkit-scrollbar {
		display: none;
	}

	.head-actions {
		display: flex;
		align-items: center;
		gap: var(--space-1);
	}

	/* The sidebar: the lists fill the panel, and each scrolls inside it. */
	.pinned {
		display: flex;
		flex-direction: column;
		height: 100%;
		/* Day headings stay put over the panel's blurred ground. */
		--block-list-ground: var(--bg-primary);
	}

	:global(.block-picker-panel) {
		--side-panel-width: var(--block-picker-width, 22rem);
	}

	:global(.block-picker-panel .side-panel-body) {
		display: flex;
		flex-direction: column;
		overflow: hidden;
	}

	.tabs {
		margin-top: var(--space-2);
	}

	/* A phone has no room for a sidebar beside the table. */
	@media (max-width: 600px) {
		.pin {
			display: none;
		}
	}

	.search {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		margin-top: var(--space-2);
	}

	.search :global(.text-field) {
		flex: 1;
		min-width: 0;
		margin: 0;
	}

	.search :global(.button) {
		flex: none;
	}

	.page-actions {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-2);
		margin-top: var(--space-2);
	}

	.sift {
		flex: 1;
		min-width: 8rem;
	}

	.filters {
		margin: var(--space-2) 0 var(--space-1);
		overflow-x: auto;
		scrollbar-width: none;
	}
</style>
