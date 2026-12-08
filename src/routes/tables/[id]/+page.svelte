<script lang="ts">
	import { rememberLicenseKey } from '$lib/tldraw-license';
	import { flushSync, onMount, tick, untrack } from 'svelte';
	import { watchKeyboardGhost } from '$lib/keyboard-ghost';
	import { blockOrigin } from '$lib/block-origin';
	import type { PageData } from './$types';
	import Nav from '$lib/components/Nav.svelte';
	import { BlockPicker, MindMapHelp, NewChannelDialog, RenameTable, TableCanvas, TableContextMenu, TableControls, TableDocumentMenu, TableHistoryBar, TableWireframe, TABLES_CRUMB, type HistoryMoment, type TableApi, type TableState } from '$lib/components/tables';
	import { PageHeader } from '$lib/components/ui';
	import { page } from '$app/state';
	import { goto, replaceState } from '$app/navigation';
	import { askName, createTable, duplicateTable, listTables, nameOnLeave, saveTable, tableHistory, tableHref, tablesSession, type TablesPerson, type TablesSession } from '$lib/tables-client';
	import { versionLabel, type HistoryReader } from '$lib/table-history';
	import { isUntitled, NAME_WHILE_OPEN_MS, UNTITLED } from '$lib/table-names';
	import { useTablesCommands } from '$lib/tables-commands.svelte';
	import { hashItem } from '$lib/table-search';
	import { withOwnerSources } from '$lib/table-sources';
	import { likeKey, recentFeed, similarBlocks, type FeedItem, type LikeThing } from '$lib/table-feed';
	import { LiveSaves } from '$lib/live-saves.svelte';
	import { LiveFill } from '$lib/live-fill';
	import { BLOCK_SHAPE } from '$lib/tables';
	import { askLinked, joinsFor, linksForSelection, type LinkLine } from '$lib/page-links';
	import { pausedSources, type SourceStatus } from '$lib/source-status';
	import { isLookupOp, lookupOp } from '$lib/table-page-ops';
	import { mutualSaves } from '$lib/mutual';
	import type { TableBars } from '$lib/table-bars';
	import type { TableCamera } from '$lib/table-camera';
	import { layoutLabel, layoutOp, type LayoutScope, type SelectionAction } from '$lib/table-menus';
	import type { TableTool } from '$lib/components/tables/canvas/TableEditor';
	import { blockPieces, pagePieces, pickPieces } from '$lib/table-pieces';
	import { clippedByDefault, useClipContext } from '$lib/table-clipping';
	import { PDF_PAGE_COPY, PDF_PAGES_ALL, PDF_PAGES_AT_ONCE, askKind, askRender, askScreenshotSize, canRender, namesPdf, type DrawPdf, type PdfPages, pdfName, pdfPageBlock, pdfPageSrc, pdfPages, pdfSource, renderBlock, renderSize, type PdfStore, type RenderedPage, type RenderWaiting } from '$lib/table-render';
	/** Sandtable has no wiki: no block's page is read through one. */
	const wikiHref = () => null;
	import SimpleBar from '$lib/components/tables/SimpleBar.svelte';
	import SimpleHalo from '$lib/components/tables/SimpleHalo.svelte';
	import QuickAdd, { type QuickAddKind } from '$lib/components/tables/QuickAdd.svelte';
	import NextNodes, { type NextKind } from '$lib/components/tables/NextNodes.svelte';
	import { blockKey, isBlockKind, linksOut, placedTest, type Block, type LinkAs, type Table, type TableSummary } from '$lib/tables';
	import { VoiceNotes, type VoiceDrawer } from '$lib/voice-session.svelte';
	import { canShareSound, SharedSound } from '$lib/shared-sound.svelte';
	import { Call } from '$lib/call.svelte';
	import { callIce, callInvite, callRoom } from '$lib/call-client';
	import { CallVoices, inTurn } from '$lib/call-voices.svelte';
	import CallDock from '$lib/components/call/CallDock.svelte';
	import Toast from '$lib/components/ui/Toast.svelte';
	import { CallWatch } from '$lib/call-watch.svelte';
	import { noteLeft, stopMessage, takeLeft, warnMessage, type StopReason } from '$lib/auto-stop';
	import { here, yields } from '$lib/here.svelte';
	import { browserSource, streamSource, voiceLogger, voiceRefiner, voiceWords, workerSource } from '$lib/voice-source';
	import { VOICE_LISTEN_PATH, VOICE_REFINE_PATH } from '$lib/voice-notes';
	import { TranscriptKeeper } from '$lib/transcript-keeper.svelte';
	import { SUMMARY_PATH, transcriptSummarizer } from '$lib/transcript';
	import { REORGANIZE_MAX, REORGANIZE_PATH, reorganizeChanges, reorganizeEach, sectionReorganizer, sortParts, treeSorter, type ReorganizeLine, type ReorganizeRequest, type Revise, type SortTree } from '$lib/reorganize';
	import ReorganizeReview from '$lib/components/tables/ReorganizeReview.svelte';
	import type { TranscriptView } from '$lib/components/tables/canvas/transcriptBlocks';
	import TranscriptPanel from '$lib/components/tables/TranscriptPanel.svelte';
	import type { TableItem, TableOp, TableOpEvent, TableOpResult } from '$lib/table-agent';
	import { offlineSync } from '$lib/offline-sync.svelte';
	import { isLocalTable, keepStorage, keepTable, keptTable, logSync, mergeCanvases, newerCopy, offlineError, sendLocalTable, sendToLiveCall, sentTable } from '$lib/offline-tables';
	import { addressesToCheck, loadDestinations, NEW_CHANNEL, newChannel, notInPlaces, OPEN, sendChoice, sendItems, sendMenu, sendSummary, sendTo, whereIs, type SendDestination, type SendItem, type WhereKept } from '$lib/table-send';

	let { data }: { data: PageData } = $props();
	// The layout gives each table its own page; saves keep to the table this page opened,
	// even one that lands as the page goes.
	// A table made on this device has a `local-` id until Sandtable has it (`flush`), then the one it was given there.
	let id = $state(untrack(() => data.id));
	/** The id the page opened with: calls, voice and transcripts, which a table made on this device doesn't have until it is reopened, keep to it. */
	const openedId = untrack(() => data.id);

	let session = $state<TablesSession | null>(null);
	/** Who is signed in here, whatever the page lets them do: someone holding an invitation's pass stays who they are. */
	let me = $state<TablesPerson | null>(null);
	// The Add menu finds what the signed-in person linked: their own copy, nobody else's.
	const ownerSearch = withOwnerSources();
	/** What is like the selection, shown as it is found. */
	const ownerSimilar = (things: LikeThing[], onpart?: (blocks: Block[]) => void, signal?: AbortSignal) => similarBlocks(things, 24, fetch, undefined, onpart, signal);
	let name = $state('');
	let published = $state(true);
	let document: unknown = $state.raw(null);
	let seed: Block[] | undefined;
	let missing = $state(false);

	let api = $state<TableApi>();
	// Replaced whole at each change and never changed in place: kept as given, so a list that didn't change is the same list.
	let view = $state.raw<TableState>({ tool: 'select', mindMap: false, canUndo: false, canRedo: false, empty: true, placed: [], selection: [], taggable: [] });
	let adding = $state(false);
	/*
	 * PROTOTYPE: the simple table UI (`SimpleHalo`, `SimpleBar`), tried with `?ui=simple` and kept on
	 * this device until `?ui=full` or its All controls button. The bars, the Add drawer and the call
	 * dock give way to suggestions round what is selected and one Call button.
	 */
	let simple = $state(false);
	onMount(() => {
		const asked = page.url.searchParams.get('ui');
		try {
			if (asked === 'simple') localStorage.setItem('sandtable:ui', 'simple');
			if (asked === 'full') localStorage.removeItem('sandtable:ui');
			simple = localStorage.getItem('sandtable:ui') === 'simple';
		} catch {
			simple = asked === 'simple';
		}
	});
	function leaveSimple() {
		try { localStorage.removeItem('sandtable:ui'); } catch { /* private window */ }
		simple = false;
	}
	/** A suggestion kept from the ring: set down where it stood, joined to what it is like. */
	function keepSuggestion(block: Block, at?: { x: number; y: number }, size?: { w: number; h: number }) {
		const from = api?.selectedIds() ?? [];
		const linked = from.length ? { linkFrom: from, linkAs: 'alike' as LinkAs } : {};
		// No room found in the row under it: the table finds some beside what it is like.
		if (!at || !size) return void api?.addBlocks([block], undefined, { select: false, ...linked });
		// Where the ring set it (a tap: the next place in the row under the selection) or where it was let go, at the size it had as a ghost, so nothing jumps and what is kept lines up.
		const a = api?.tablePoint(at.x, at.y), b = api?.tablePoint(at.x + 100, at.y);
		const zoom = a && b && b.x > a.x ? 100 / (b.x - a.x) : 1;
		const sizes = [{ w: size.w / zoom, h: size.h / zoom }];
		api?.addBlocks([block], at, { select: false, sizes, ...linked });
	}
	/** Whether suggestions show round what is selected: the switch in the simple bar, kept on this device. */
	let suggesting = $state(true);
	onMount(() => {
		try { suggesting = localStorage.getItem('sandtable:suggest') !== 'off'; } catch { /* private window */ }
	});
	function setSuggesting(on: boolean) {
		suggesting = on;
		try { localStorage.setItem('sandtable:suggest', on ? 'on' : 'off'); } catch { /* private window */ }
	}
	/**
	 * The Add menu kept open as a sidebar down the right of the table, which this browser remembers
	 * (`open` when it was showing, `closed` when it wasn't). A phone has no room for one.
	 */
	const PIN_KEY = 'tables-add-sidebar';
	/** Which floating bars show; `TableControls` keeps and turns it. */
	let bars = $state<TableBars>();
	/** What the view does while the chat or a voice note works; `TableControls` keeps it, the canvas is told. */
	let camera = $state<TableCamera>();
	$effect(() => {
		if (api && camera) api.setCamera(camera);
	});
	let pinnedWanted = $state(false);
	let narrow = $state(false);
	const pinned = $derived(pinnedWanted && !narrow);
	// The week's feed: what the signed-in person saved lately, from their own copy.
	const recent = $derived(recentFeed({ saves: !!me }));
	/**
	 * The Add drawer lists the signed-in person's own saves and nobody else's, so it is only for
	 * someone signed in: a guest who isn't (an invitation's pass alone) gets no Add at all. What it
	 * asks of Sandtable answers only a signed-in person, and only from their own copy.
	 */
	const canAdd = $derived(!!me && !offlineSync.offline);

	/**
	 * Live mode: while it is on, what the signed-in person saves elsewhere turns up in Recent within
	 * a few seconds, and, if they chose, is set down on the table, each next to the one before.
	 */
	const live = new LiveSaves({ csrf: () => session?.csrf ?? '', onfresh: setDownFresh });
	/** The last thing live mode set down: the next goes beside it. */
	let liveLast: Block | undefined;
	function setDownFresh(items: FeedItem[]) {
		if (!live.add || !working || !api) return;
		const there = placedTest(view.placed);
		const placing = items.filter((item) => !there(item.block));
		const blocks = placing.map((item) => item.block);
		if (!blocks.length) return;
		const ids = api.addBlocks(blocks, undefined, { near: liveLast, select: false, columns: Math.min(blocks.length, 4) });
		liveLast = blocks[blocks.length - 1];
		// Each is set down as soon as its source has it, then filled in as its picture, words and likeness come.
		liveFill.follow(ids.map((id, at) => ({ id, key: placing[at]?.key, block: blocks[at] })));
		void joinLinked(ids);
	}
	/**
	 * Joins each page live mode set down to the pages on the table it links to, or that link to it, by
	 * the links kept with their text: one ask each, one after another, so each sees the one before.
	 */
	async function joinLinked(ids: string[]) {
		for (const id of ids) {
			const pages = api?.pagesOnTable() ?? [];
			const page = pages.find((one) => one.id === id.replace(/^shape:/, ''));
			const others = pages.filter((one) => one !== page);
			if (!page || !others.length) continue;
			const found = await askLinked(page.url, others.map((one) => one.url));
			if (working) api?.joinLinked(page.id, joinsFor(found, others));
		}
	}
	/**
	 * Link, above what is selected: arrows from the selected pages to every page on the table they link
	 * to, or that link to them. Hovering it looks them up (once for a selection) and shows them faintly first.
	 */
	let linkLook = $state<{ key: string; lines?: LinkLine[] }>();
	let linkHover = false;
	const linkKeyNow = () => `${selectedKey()} | ${(api?.pagesOnTable() ?? []).length}`;
	const linkCount = $derived(linkLook?.lines ? linkLook.lines.length : undefined);
	function lookLinks(): Promise<LinkLine[]> {
		const key = linkKeyNow();
		if (linkLook?.key === key && linkLook.lines) return Promise.resolve(linkLook.lines);
		linkLook = { key };
		const pages = api?.pagesOnTable() ?? [];
		return linksForSelection(api?.selectedIds() ?? [], pages).then((found) => {
			const lines = api?.newLines(found) ?? [];
			if (linkLook?.key === key) linkLook = { key, lines };
			return lines;
		});
	}
	function previewLinks(on: boolean) {
		linkHover = on;
		if (!on) return api?.previewLines([]);
		void lookLinks().then((lines) => linkHover && api?.previewLines(lines));
	}
	async function joinLinks() {
		const lines = await lookLinks();
		if (!working) return;
		api?.joinLines(lines);
		linkLook = undefined;
		linkHover = false;
	}
	// Another selection is another set of links: the last one's are forgotten.
	$effect(() => {
		void view.selection;
		if (linkLook && untrack(() => linkLook!.key) !== linkKeyNow()) { linkLook = undefined; api?.previewLines([]); }
	});
	/** Follows what live mode set down until it is filled in (`$lib/live-fill`), showing how far each has got. */
	const liveFill = new LiveFill({ canvas: () => api });
	// Only someone signed in has saves to watch; leaving the table stops it.
	$effect(() => {
		if (!session?.user) live.stop();
	});
	onMount(() => {
		const back = () => window.document.visibilityState === 'visible' && live.poke();
		window.document.addEventListener('visibilitychange', back);
		return () => {
			window.document.removeEventListener('visibilitychange', back);
			live.stop();
			liveFill.stop();
		};
	});
	/** Linked sources nothing new is copied from (a sign-in to do again): Recent says so, rather than look up to date. */
	let paused = $state<string[]>([]);
	async function readPaused() {
		try {
			const response = await fetch('/api/sources', { credentials: 'same-origin' });
			if (!response.ok) return;
			const { sources } = (await response.json()) as { sources?: SourceStatus[] };
			paused = pausedSources(sources ?? []).map((source) => source.name);
		} catch {
			// Not knowing leaves Recent as it is.
		}
	}
	$effect(() => {
		if (me && adding) void readPaused();
	});
	/** Opens the Add menu on Recent, where live mode is switched and shows what it found. */
	function showRecent() {
		if (!canAdd) return;
		pickerTab = 'recent';
		showAdding(true);
	}

	function remember(showing = adding) {
		try {
			if (pinnedWanted) localStorage.setItem(PIN_KEY, showing ? 'open' : 'closed');
			else localStorage.removeItem(PIN_KEY);
		} catch {
			// Without storage the sidebar just isn't remembered.
		}
	}

	function pin(next: boolean) {
		pinnedWanted = next;
		remember();
	}

	function showAdding(next: boolean) {
		adding = next;
		if (!next) addAt = nextFrom = undefined;
		remember();
	}

	/** A line of the Add menu that is on the table already: the menu gets out of the way and the table goes to it. The sidebar, beside the table, stays. */
	function goTo(block: Block) {
		if (!pinned) adding = false;
		api?.goToBlock(block);
		hold();
	}
	/** The block the picker offers the pieces of: the one selected when Add opened, and after that whichever is selected (`follow`). */
	/** The Add menu, while it is open. */
	let picker = $state<{ focusSearch: () => void }>();
	let source = $state<Block>();
	// Everything selected when Add was pressed: what Similar finds the like of.
	let like = $state<LikeThing[]>([]);
	// Their ids on the table: what blocks added from Similar are linked from.
	let likeIds = $state<string[]>([]);
	// The id on the table of `source`: what pieces taken from its page are linked from.
	let sourceIds = $state<string[]>([]);
	// The list the picker shows, the one it was asked aloud to open on, and the lines that can be added from it.
	let pickerTab = $state<'page' | 'similar' | 'recent' | 'mutual' | 'site'>();
	let prefer = $state<'page' | 'similar' | 'recent' | 'site'>();
	/** Opened from a selected link's next-node buttons: what is added from Recent or Search is joined to that link too. */
	let nextFrom: string[] | undefined;
	let listed: { blocks: Block[]; busy: boolean } = { blocks: [], busy: false };

	/** Adds from the picker, beside the block it was opened for. A voice note's additions leave the selection where it is. */
	function addListed(blocks: Block[], select = true, from?: string[], as?: LinkAs) {
		// Opened from the quick-add ring: the first thing added goes where the table was tapped.
		const at = addAt;
		addAt = undefined;
		// Quotes are set down as clippings of their page, their words kept as the backup.
		blocks = blocks.map(clippedByDefault);
		if (!from?.length && nextFrom?.length) from = nextFrom;
		api?.addBlocks(blocks, at, { near: source, select, cards: true, ...(at ? { page: true } : {}), ...(from?.length ? { linkFrom: from, linkAs: as } : {}), ...(blocks.length > 1 ? { columns: Math.min(blocks.length, 4) } : {}) });
		hold();
	}

	/** The quick-add ring (`QuickAdd`), open where the bare table was tapped with nothing selected. */
	let quickAt = $state<{ x: number; y: number } | null>(null);
	/** Where on the table the Add menu, opened from the ring for a link, sets down what is added next. */
	let addAt: { x: number; y: number } | undefined;
	/** What the Add menu's search box holds: the ring sets it when a search is begun by typing. */
	let pickerQuery = $state('');
	function quickPick(kind: QuickAddKind, typed?: string) {
		const at = quickAt;
		quickAt = null;
		nextFrom = undefined;
		if (!at || !api) return;
		if (kind === 'text' || kind === 'note') return api.write(kind, at);
		if (!canAdd) return;
		addAt = api.tablePoint(at.x, at.y) ?? undefined;
		if (kind === 'recent') return showRecent();
		// Nothing is selected, so Add opens to search, with the cursor in the box: a link can be pasted there.
		pickerTab = 'site';
		if (typed !== undefined) pickerQuery = typed;
		if (adding) picker?.focusSearch();
		else add();
	}

	/** One of the next-node buttons: what it makes is joined to the link by a line. */
	function nextPick(kind: NextKind) {
		const id = api?.selectedIds()[0];
		if (!api || !id) return;
		if (kind === 'text' || kind === 'note') return api.writeNext(kind, id);
		if (kind === 'screenshot') return void screenshot();
		const tab = kind === 'pieces' ? 'page' : kind === 'search' ? 'site' : kind;
		source = view.selected;
		like = api.selectedThings();
		likeIds = api.selectedIds();
		sourceIds = likeIds.slice(0, 1);
		nextFrom = sourceIds;
		prefer = pickerTab = tab;
		addAt = undefined;
		held = selectedKey();
		if (!adding) showAdding(true);
		if (tab === 'site') {
			try {
				flushSync();
				picker?.focusSearch();
			} catch {
				void tick().then(() => picker?.focusSearch());
			}
		}
	}

	/**
	 * The picker follows the selection while it is open: its pieces and the like of it are those of
	 * what is selected now. What the picker itself selects (a thing just added from it, or dropped
	 * from it, or gone to) is `held`: the lists stay on what they were taken from, so more can be.
	 * With nothing selected the lists stay too.
	 */
	const selectedKey = () => (api?.selectedIds() ?? []).join(' ');
	let held: string | undefined;
	/** Something from the picker is being set down, which will select it. */
	let setting = false;
	const hold = () => (held = selectedKey());
	function follow() {
		if (!adding || !api) return;
		const ids = api.selectedIds();
		const key = ids.join(' ');
		if (setting || shooting) return void (held = key);
		if (key === held) return;
		held = undefined;
		if (!ids.length || key === likeIds.join(' ')) return;
		source = view.selected;
		like = api.selectedThings();
		likeIds = ids;
		sourceIds = source ? ids.slice(0, 1) : [];
		prefer = undefined;
		nextFrom = undefined;
	}
	// A selection being drawn out or walked through changes many times a second: the lists turn once it rests.
	const selectionKey = $derived(view.selection.map((item) => item.id).join(' '));
	$effect(() => {
		void selectionKey;
		void shooting;
		if (!adding) return;
		const timer = setTimeout(follow, 200);
		return () => clearTimeout(timer);
	});
	// Blocks dragged out of the picker are selected where they are dropped.
	$effect(() => {
		if (!adding) return;
		const dropped = (event: DragEvent) => {
			if (!(event.target as Element | null)?.closest('.table-canvas')) return;
			setting = true;
			setTimeout(() => {
				setting = false;
				hold();
			}, 0);
		};
		window.addEventListener('drop', dropped, true);
		return () => window.removeEventListener('drop', dropped, true);
	});

	/** The picker as a voice note uses it: "show similar items", "get context", then "add the second one". */
	const drawer: VoiceDrawer = {
		show(list) {
			if (!canAdd) return 'Add needs you signed in';
			const selected = api?.selectedThings() ?? [];
			if (list === 'similar') {
				if (session?.mode !== 'owner') return 'Similar needs you signed in';
				if (!selected.length) return false;
			} else if (!view.selected || view.selected.kind === 'book') return false;
			const tab = list === 'pieces' ? 'page' : 'similar';
			// Asked again for what is showing already: its lines are the ones to count along.
			const same = adding && pickerTab === tab && (view.selected ? blockKey(view.selected) : '') === (source ? blockKey(source) : '') && selected.map(likeKey).join('\n') === like.map(likeKey).join('\n');
			source = view.selected;
			like = selected;
			likeIds = api?.selectedIds() ?? [];
		sourceIds = source ? likeIds.slice(0, 1) : [];
			prefer = pickerTab = tab;
			if (!same) listed = { blocks: [], busy: true };
			showAdding(true);
			return true;
		},
		open: () => adding,
		async listed() {
			// What was asked for is on its way: wait for it, though not for ever.
			for (let waited = 0; adding && listed.busy && waited < 10_000; waited += 100) await new Promise((resolve) => setTimeout(resolve, 100));
			return adding ? listed.blocks.map((block) => block.title || block.excerpt || '') : [];
		},
		loaded: () => (adding && !listed.busy ? listed.blocks.map((block) => block.title || block.excerpt || '') : undefined),
		add(places) {
			const blocks = places.map((at) => listed.blocks[at]).filter(Boolean);
			if (blocks.length) addListed(blocks, false, pickerTab === 'similar' ? likeIds : pickerTab === 'page' ? sourceIds : undefined, pickerTab === 'similar' ? 'alike' : 'piece');
			return blocks.length;
		},
		close: () => showAdding(false)
	};
	let renaming = $state(false);
	let renameAnchor = $state<HTMLElement | null>(null);
	/** `offline`: changes are kept on this device and go up once Sandtable can be reached. */
	let status = $state<'saved' | 'unsaved' | 'saving' | 'failed' | 'offline'>('saved');

	/** A guest on the call, changing the table with everyone else. */
	let guest = $state(false);
	const editable = $derived(!!session && (session.mode !== 'visitor' || guest));
	/** Changing the table without being its owner: an invitation's pass, or a guest on a call. */
	const limited = $derived(session?.mode === 'pass' || guest);
	const listHref = '/tables/';
	/** Why the last thing asked of the table (pages of a PDF) couldn't be done. */
	let postError = $state('');
	/** Saving is mentioned only while it is under way or has failed. */
	// What this page finds of the connection goes to the sync status every page shows; Add, which finds things on Sandtable, closes offline.
	$effect(() => {
		if (status === 'offline') offlineSync.saw(false);
		else if (status === 'saved') offlineSync.saw(true);
	});
	$effect(() => {
		if (offlineSync.offline && adding) adding = false;
	});
	const statusText = $derived(!editable ? undefined : postError ? postError : status === 'failed' ? 'Couldn’t save' : status === 'offline' ? (narrow ? 'Offline' : 'Offline: kept on this device') : status === 'saving' || status === 'unsaved' ? 'Saving…' : undefined);

	/**
	 * A finished voice note block, asked of a model: corrected, and placed after the block it follows.
	 * Nothing to ask (a Worker with no model) answers null and the block stays as heard.
	 */
	const refineVoice = voiceRefiner(() => session?.csrf ?? '', `${VOICE_REFINE_PATH}?table=${encodeURIComponent(openedId)}`);

	/*
	 * A call at this table (`$lib/call`): the owner, and guests the owner sent an invitation to.
	 * While on it everyone changes the table together (`$lib/table-sync`): a guest's canvas, read-only
	 * until then, becomes one they can change, and what they do is saved by the owner's page. The
	 * owner's voice note hears everyone on the call, each apart (`$lib/call-voices`).
	 */
	const kept = typeof localStorage === 'undefined' ? undefined : localStorage;
	const turn = inTurn();
	const callAs = $derived(!data.calls || !data.table || !session ? null : session.mode === 'owner' ? ('owner' as const) : data.pass?.call ? ('guest' as const) : null);
	const call: Call = new Call({
		room: callRoom(openedId),
		ice: callIce(openedId),
		storage: kept,
		// Someone new on the call is told whether what they say is being written down.
		reached: (person) => { if (call.role === 'owner') call.send({ type: 'listening', on: voice.listening }, person.id); }
	});
	/** On the call with someone else, Add has Mutual: what they and this person have both saved (`$lib/mutual`). Everyone on a call is signed in. */
	const mutualOn = $derived(canAdd && call.joined && call.people.length > 0);
	/** Who else is on the call: Mutual is read again when it changes. */
	const mutualKey = $derived(call.people.map((person) => person.id).sort().join(','));
	const readMutual = () => mutualSaves(openedId);

	$effect(() => {
		if (!callAs) return;
		call.open();
		return () => call.close();
	});
	// Removed by the owner: the page is asked for again, and the site says what is left to see.
	$effect(() => { if (call.removed) location.reload(); });
	$effect(() => {
		// An invitation to change the table makes the canvas one that can be; one to watch leaves it as it is.
		const on = callAs === 'guest' && call.joined && call.role === 'guest' && !!data.calls?.sync;
		untrack(() => {
			if (on === guest) return;
			// The canvas is made again, to be changed by hand or not: it starts from what it was showing.
			document = api?.document() ?? document;
			guest = on;
		});
	});
	$effect(() => {
		const canvas = api;
		if (!canvas || !data.calls?.sync || !call.joined || !call.role) return;
		const host = call.role === 'owner';
		if (!host && !guest && call.role !== 'viewer') return;
		// What a guest changes reaches the owner's canvas, and is saved from there like anything else.
		return canvas.sync({ table: id, host, onremote: host ? () => onchange(() => canvas.document()) : undefined, onerror: (reason) => console.error('Table sync:', reason) });
	});

	/*
	 * Following someone's view (`tables/canvas/follow.ts`): everyone on the table's page tells the
	 * page's room what they see, and pressing a person (a dot beside who is here, or their tile on
	 * a call) shows what they see until the view here is moved by hand, or they are pressed again.
	 */
	const following = $derived(view.following && here.cursors[view.following] ? view.following : '');
	/** Whether the person followed was already following this page when it began; then they are the one to give way (`yields`). */
	let mutual = false;
	$effect(() => {
		const canvas = api;
		if (!canvas) return;
		const stop = canvas.watchView((seen) => (here.view = { ...seen, ...(untrack(() => here.following) ? { following: here.following } : {}) }));
		here.follow = (person) => {
			const on = view.following === person;
			mutual = !on && here.cursors[person]?.view?.following === here.self;
			canvas.follow(on ? null : person);
		};
		// Pointers on a table are placed on the canvas, and drawn there (`tables/canvas/TableCursor`).
		here.toTable = (x, y) => canvas.tablePoint(x, y);
		return () => {
			stop();
			here.toTable = null;
			here.follow = null;
			here.view = null;
			here.following = '';
		};
	});
	$effect(() => api?.setPeople($state.snapshot(here.cursors)));
	$effect(() => {
		here.following = following;
		// The others learn whose view this one keeps to, so two never follow each other.
		untrack(() => { if (here.view && (here.view.following ?? '') !== following) here.view = { ...here.view, following: following || undefined }; });
	});
	$effect(() => {
		if (following && yields(here.cursors[following], here.self, mutual)) api?.follow(null);
	});
	// On a call, each person's tile is theirs to follow: the room is told which of the page's cursors is whose.
	$effect(() => call.setCursor(here.self));
	const callPeople = $derived(call.people.map((person) => {
		const cursor = person.cursor ? here.cursors[person.cursor] : undefined;
		return cursor?.view && api ? { ...person, follow: { color: cursor.color, on: following === person.cursor } } : person;
	}));

	// The owner's voice note: the Worker's speech model where there is one, the browser's dictation otherwise.
	// A word corrected by hand on the table is a word the voice note should know next time.
	$effect(() => api?.voice.edits((before, after) => void voice.learn(before, after)));
	// Known words come from the site, so they are the same on every device.
	$effect(() => { if (session?.user) void voice.syncWords(); });
	const logVoice = voiceLogger(() => session?.csrf ?? '');
	/**
	 * Transcripts (`$lib/transcript`): a call lives on the table as a block of its own while the owner
	 * is on it, and a voice note written as one transcript goes into that block, or one of its own.
	 * Only the owner's page writes them.
	 */
	const transcripts = new TranscriptKeeper({ canvas: () => api?.transcript, table: openedId });
	const ownName = () => session?.user?.name || 'Me';
	const voice: VoiceNotes = new VoiceNotes({ drawer: () => (editable ? drawer : undefined), canvas: () => api?.voice, sources: () => [workerSource(`${VOICE_LISTEN_PATH}?table=${encodeURIComponent(openedId)}`, () => voice.words, () => (call.joined ? call.stream : undefined)), browserSource()], refine: refineVoice, turn, log: logVoice, wordsStore: voiceWords(() => session?.csrf ?? ''), storage: typeof localStorage === 'undefined' ? undefined : localStorage, transcript: () => (!limited ? transcripts.sink() : undefined), record: () => (!limited ? transcripts.callSink() : undefined), name: ownName });
	// Sound from this computer (a lecture or another call in a tab), written down as one more speaker on the call.
	const sound = new SharedSound();
	const soundShareable = typeof window !== 'undefined' && canShareSound();
	async function shareSound() {
		if (!soundShareable) {
			sound.notice = 'Safari and Firefox can’t share a tab’s or the computer’s sound. Open this table in Chrome or Edge to write down a lecture or another call.';
			return;
		}
		// Sharing sound is asking for it to be written down: voice notes come on with it.
		const shared = await sound.start();
		if (shared && !voice.listening) await voice.start();
	}
	$effect(() => { if (!call.joined || callAs !== 'owner') untrack(() => sound.stop()); });
	/**
	 * On a call, what is said is written down in the call's block without asking: listening starts
	 * with the call's microphone (`VoiceNotes.forCall`, which makes no notes) and ends with the call.
	 * Switched off by hand, it stays off until the next call.
	 */
	let heldOff = false;
	const voiceOnCalls = $derived(editable && !limited && !!data.ai?.voice && callAs === 'owner');
	$effect(() => {
		const joined = call.joined && call.role === 'owner', mic = call.audio, ready = !!api && !history && voiceOnCalls;
		untrack(() => {
			if (!joined) {
				heldOff = false;
				if (voice.forCall) voice.stop();
				return;
			}
			if (!ready || !mic || heldOff || voice.listening) return;
			// PROTOTYPE: alone on a call in the simple UI, what is said becomes notes, as a voice note's does.
			voice.forCall = !(simple && call.people.length === 0);
			void voice.start();
		});
	});
	/** The microphone in the toolbar: switching it off on a call keeps it off for that call. */
	function toggleVoice() {
		if (voice.listening && call.joined) heldOff = true;
		voice.toggle();
	}
	// A word on why sound wasn't shared goes after a while.
	$effect(() => { if (!sound.notice) return; const gone = setTimeout(() => (sound.notice = ''), 12_000); return () => clearTimeout(gone); });
	// Everyone else on the call is written down too, each by a voice note of their own.
	/*
	 * Nothing runs on for ever with nobody there (`$lib/auto-stop`): Live pauses itself after a while
	 * with nothing saved and the page unused, and a call is left once nobody else is on it or nothing
	 * is heard. Leaving the table with either on is noted, and the next visit says so. Each time,
	 * a toast says what stopped, with a button to start it again.
	 */
	const callWatch = new CallWatch({ call, sharing: () => sound.sharing });
	$effect(() => {
		const on = call.joined;
		untrack(() => (on ? callWatch.start() : callWatch.stop()));
	});
	let stopped = $state<StopReason>();
	$effect(() => { if (live.paused) untrack(() => (stopped = { what: 'live', why: 'idle' })); });
	$effect(() => {
		const why = callWatch.left;
		if (why) untrack(() => { stopped = { what: 'call', why }; callWatch.seen(); });
	});
	const stoppedToast = $derived(stopped ? stopMessage(stopped.what === 'call' && stopped.why === 'left' ? { ...stopped, others: call.people.length } : stopped) : undefined);
	/** Starts again what stopped, if it still can be. */
	function undoStop() {
		const was = stopped;
		stopped = undefined;
		if (was?.what === 'live' && was.why === 'idle' && session?.user) live.set(true);
		if (was?.what === 'call' && call.status === 'open') void call.join({ name: callAs === 'owner' ? session?.user?.name || call.name : call.name });
	}
	const canUndoStop = $derived(stopped?.what === 'live' ? stopped.why === 'idle' && !!session?.user : call.status === 'open' && !call.full);
	// A toast goes by itself half a minute after it has been seen; one put up while the tab was hidden waits for it to come back.
	$effect(() => {
		if (!stopped) return;
		let gone: ReturnType<typeof setTimeout> | undefined;
		const arm = () => {
			clearTimeout(gone);
			if (window.document.visibilityState === 'visible') gone = setTimeout(() => (stopped = undefined), 30_000);
		};
		arm();
		window.document.addEventListener('visibilitychange', arm);
		return () => {
			clearTimeout(gone);
			window.document.removeEventListener('visibilitychange', arm);
		};
	});
	/** Live was on when this table was last left: it starts again once the person is known to be signed in. */
	let resumeLive = $state(false);
	$effect(() => {
		if (!resumeLive || !session?.user) return;
		resumeLive = false;
		untrack(() => live.set(true));
	});
	/** What is on as the page goes: kept up to date here, since by the time the page has gone the call has been closed. */
	let onNow = { live: false, call: false };
	$effect(() => { onNow = { live: live.on, call: call.joined }; });
	onMount(() => {
		const left = takeLeft(kept, id);
		if (left?.call) stopped = { what: 'call', why: 'left' };
		// Coming back to a table left with Live on carries it on (Casey, 2026-12-01); the toast says so.
		else if (left?.live) stopped = { what: 'live', why: 'left' };
		if (left?.live) resumeLive = true;
		// Someone using the page keeps Live going.
		const touch = () => live.touch();
		const kinds = ['pointerdown', 'pointermove', 'keydown', 'wheel'] as const;
		for (const kind of kinds) window.addEventListener(kind, touch, { passive: true, capture: true });
		const going = () => noteLeft(kept, id, onNow);
		window.addEventListener('pagehide', going);
		return () => {
			for (const kind of kinds) window.removeEventListener(kind, touch, { capture: true });
			window.removeEventListener('pagehide', going);
			going();
			callWatch.stop();
		};
	});

	const callVoices = new CallVoices({ call, voice, canvas: () => api?.voice, source: (who) => streamSource(() => who()?.stream, `${VOICE_LISTEN_PATH}?table=${encodeURIComponent(openedId)}`), refine: refineVoice, log: logVoice, turn, storage: kept, transcript: () => transcripts.sink(), record: () => transcripts.callSink(), extra: () => (sound.stream ? [{ id: 'shared-sound', name: sound.name, role: 'viewer', audio: true, video: false, stream: sound.stream, state: 'connected' }] : []) });
	$effect(() => callVoices.sync());
	// The call's block, and a voice note's, kept in step with the call and the microphone.
	$effect(() => {
		if (!api || !editable || limited || history) return;
		const onCall = call.joined && call.role === 'owner';
		const people = onCall ? [ownName(), ...call.people.map((person) => person.name)] : [ownName()];
		// On a call everything said is kept in the call's block, whatever the notes are written as.
		const writing = voice.listening && (onCall || voice.shape === 'transcript');
		untrack(() => transcripts.sync({ call: onCall, people, writing }));
	});

	/** The transcript double-clicked open, as it reads now. */
	let openTranscript = $state<string | null>(null);
	let transcriptView = $state<TranscriptView | undefined>();
	$effect(() => { if (view.transcript) openTranscript = view.transcript; });
	$effect(() => {
		const opened = openTranscript;
		if (!api || !opened) return void (transcriptView = undefined);
		return api.watchTranscript(opened, (next) => {
			transcriptView = next;
			if (!next) openTranscript = null;
		});
	});
	const summarizeTranscript = transcriptSummarizer(() => session?.csrf ?? '', `${SUMMARY_PATH}?table=${encodeURIComponent(openedId)}`);
	function closeTranscript() {
		openTranscript = null;
		api?.closeTranscript();
	}
	$effect(() => {
		const on = voice.listening;
		if (call.joined && call.role === 'owner') untrack(() => call.send({ type: 'listening', on }));
	});

	/**
	 * Where a PDF's page pictures are kept: pages drawn by someone signed in go to the site's bucket, so each
	 * page is drawn once and anyone who sees the table gets it; anyone else keeps smaller ones in the table itself.
	 */
	function pdfStore(address: string): PdfStore {
		if (!session?.user) {
			return {
				side: 800,
				kept: async () => null,
				keep: (_page, picture) => new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = () => reject(reader.error); reader.readAsDataURL(picture); })
			};
		}
		const csrf = session.csrf ?? '';
		return {
			async kept(page) {
				const response = await fetch(`${pdfPageSrc(address, page)}&info`, { credentials: 'same-origin' });
				return response.ok ? ((await response.json()) as RenderedPage) : null;
			},
			async all() {
				const response = await fetch(`${pdfSource(address)}&kept`, { credentials: 'same-origin' });
				if (!response.ok) throw new Error('The kept pages couldn’t be listed.');
				return ((await response.json()) as { pages: RenderedPage[] }).pages;
			},
			async keep(page, picture, size, copy) {
				const put = (query: string, body: Blob) => fetch(`${pdfPageSrc(address, page)}&${query}`, { method: 'PUT', credentials: 'same-origin', headers: { 'content-type': 'image/jpeg', 'x-csrf-token': csrf }, body });
				// The lighter copy goes first, so it is there when the page's picture is first asked for. Without it the page itself is shown.
				if (copy) await put(`copy=${PDF_PAGE_COPY}`, copy).catch(() => null);
				const response = await put(`w=${size.w}&h=${size.h}&pages=${size.pages}`, picture);
				if (!response.ok) throw new Error(((await response.json().catch(() => ({}))) as { error?: string }).error || 'A page’s picture couldn’t be kept.');
				return ((await response.json()) as RenderedPage).src;
			}
		};
	}

	/** A PDF's pages being drawn onto the table: how many are there of how many, for the bar above the tools. */
	let drawing = $state<{ done: number; of?: number; stop: boolean } | null>(null);

	/**
	 * Sets a PDF's pages down as pictures (the `add_pdf_pages` op, and the PDF pages menu). Each
	 * page's place is set down, empty, as soon as the first page's size and the PDF's length are
	 * known (`placed` is told their ids then, to set them out), and takes its picture as that is
	 * ready. A page left empty by an earlier go that didn't finish is filled where it stands.
	 */
	async function addPdfPages(op: Extract<TableOp, { op: 'add_pdf_pages' }>, most: number, placed?: (ids: string[]) => Promise<void>): Promise<TableOpResult> {
		if (!api) return { ok: false, error: 'The table isn’t ready to edit yet.' };
		if (drawing) return { ok: false, error: 'Pages are being drawn already.' };
		const canvas = api;
		const { items } = (await canvas.perform({ op: 'read' })) as { items: TableItem[] };
		const from = op.block ? items.find((one) => one.id === op.block!.replace(/^shape:/, '')) : undefined;
		const title = op.title || from?.title || pdfName(op.url);
		const range = { from: Math.max(1, op.from ?? 1), count: Math.max(1, Math.min(most, op.count ?? most)) };
		// The pages on the table already, by their addresses: one with no picture is waiting for it.
		const there = new Map(items.filter((item) => item.type === 'image' && item.url).map((item) => [item.url!, item]));
		const spots = new Map<number, string>();
		const added: { id: string; page: number }[] = [];
		let already = 0;
		const state = { done: 0, of: undefined as number | undefined, stop: false };
		const tell = () => (drawing = { ...state });
		tell();
		try {
			const drawn = await pdfPages(op.url, range, pdfStore(op.url), undefined, () => !!drawing?.stop, {
				async sized(first, total) {
					const last = Math.min(total, range.from + range.count - 1);
					const fresh: number[] = [];
					for (let page = range.from; page <= last; page++) {
						const on = there.get(pdfPageBlock(op.url, title, { page, pages: total }).url);
						if (!on) fresh.push(page);
						else if (on.image) already++;
						else spots.set(page, on.id);
					}
					state.of = fresh.length + spots.size;
					tell();
					if (fresh.length) {
						const near = from?.url && isBlockKind(from.type) ? ({ kind: from.type, url: from.url, title: from.title ?? from.url, image: from.image } satisfies Block) : undefined;
						const size = renderSize(first);
						const ids = canvas.addBlocks(fresh.map((page) => pdfPageBlock(op.url, title, { page, pages: total })), undefined, { near, columns: Math.min(fresh.length, 4), select: false, sizes: fresh.map(() => size), plain: true });
						ids.forEach((id, index) => { spots.set(fresh[index], id.replace(/^shape:/, '')); added.push({ id: id.replace(/^shape:/, ''), page: fresh[index] }); });
					}
					canvas.arriving([...spots.values()], true);
					if (added.length) await placed?.(added.map((one) => one.id));
				},
				page(page) {
					const id = spots.get(page.page);
					if (!id) return;
					spots.delete(page.page);
					canvas.setPicture(id, page.src, page);
					state.done++;
					tell();
				}
			});
			if (!added.length && !state.done) return { ok: true, result: { added: [], pages: drawn.total, already_on_table: already, note: already ? 'Those pages are on the table already.' : `It has only ${drawn.total} page${drawn.total === 1 ? '' : 's'}.` } };
			return { ok: true, result: { added, pages: drawn.total, drawn: drawn.drawn, ...(already ? { already_on_table: already } : {}), ...(drawn.stopped ? { stopped: `Stopped with ${spots.size} page${spots.size === 1 ? '' : 's'} not drawn.` } : {}) } };
		} catch (error) {
			return { ok: false, error: String((error as Error)?.message ?? error).slice(0, 200) };
		} finally {
			// Places whose pictures never came (stopped, or something failed) are taken away again.
			const empty = [...spots.values()];
			canvas.arriving(empty, false);
			canvas.dropPlaces(empty.filter((id) => added.some((one) => one.id === id)));
			drawing = null;
		}
	}

	async function tableOp(event: TableOpEvent): Promise<TableOpResult> {
		if (!api || !editable) return { ok: false, error: 'The table isn’t ready to edit yet.' };
		if (history) return { ok: false, error: 'The table’s history is open; it can be changed once that is closed.' };
		const { type: _type, id: _id, ...op } = event;
		// Search results, links and relinking are found the same way in the table view inside Claude.
		if (isLookupOp(op)) return lookupOp(op, { api, placed: () => view.placed, search: ownerSearch, origin: location.origin });
		switch (op.op) {
			case 'add_pieces': {
				const { items } = (await api.perform({ op: 'read' })) as { items: TableItem[] };
				const item = items.find((one) => one.id === op.block.replace(/^shape:/, ''));
				if (!item?.url || !isBlockKind(item.type)) return { ok: false, error: `${op.block} isn’t a block on the table: name a post, link, wiki page or Are.na block by its id.` };
				const block: Block = { kind: item.type, url: item.url, title: item.title ?? item.url, image: item.image };
				const placed = new Set(view.placed);
				const { picked, more } = pickPieces((await pagePieces(block, wikiHref)).filter((piece) => !placed.has(blockKey(piece))), op);
				if (!picked.length) return { ok: true, result: { source: item.title, added: [], note: block.kind === 'book' ? 'Books have no page to take pictures or quotes from.' : 'Its page has no pictures or passages that aren’t on the table already.' } };
				const ids = api.addBlocks(picked, undefined, { near: block, columns: Math.min(picked.length, 3), select: false });
				return { ok: true, result: { source: item.title, added: ids.map((shapeId, index) => ({ id: shapeId.replace(/^shape:/, ''), kind: picked[index].kind, text: (picked[index].excerpt ?? picked[index].title).slice(0, 80) })), more } };
			}
			case 'add_pdf_pages':
				return addPdfPages(op, PDF_PAGES_AT_ONCE);
			case 'tag':
				return { ok: false, error: 'Tags can’t be changed from Sandtable: it only reads what was saved.' };
			case 'rename': {
				const next = op.name.trim();
				if (!next) return { ok: false, error: 'A table needs a name.' };
				await rename(next);
				return { ok: true, result: { name } };
			}
			default:
				return { ok: true, result: await api.perform(op) };
		}
	}

	name = data.table?.name ?? '';
	published = data.table?.published !== false;
	document = data.table?.document ?? null;
	/** A table never saved yet: it starts in mind map mode once its owner's canvas is ready. */
	let fresh = !!data.table && !data.table.document && !seed;

	onMount(() => watchKeyboardGhost());
	// Pages the server doesn't render (a table made on this device) find the key here (`deviceLicenseKey`).
	$effect(() => rememberLicenseKey(data.tldrawKey));

	onMount(() => {
		// A clipping's words are chosen again from its page's paragraphs, read as the Add menu reads a page.
		useClipContext((block) => pagePieces(block, wikiHref).then((pieces) => pieces.filter((piece) => piece.kind === 'quote' && piece.excerpt).map((piece) => piece.excerpt!)));
		void (async () => {
			const found = await tablesSession(data.table?.owner);
			// The owner's table opens with the copy on this device when that is ahead of what the page was given:
			// changes made offline and not yet sent, or a page kept for offline use from before the last save.
			if (found.mode === 'owner' && found.user && data.table) await openKept(found.user.id, found.offline);
			else void logSync({ from: 'page', what: 'opened', table: id, detail: `${found.offline ? 'offline' : 'online'}; ${found.user ? 'signed in as someone else' : 'nobody known as signed in on this device'}: read-only, nothing kept` });
			// Opened from an invitation that lets it change this table: it saves, but isn't the owner.
			session = found.mode === 'visitor' && data.pass?.edit && data.pass.csrf ? { mode: 'pass', csrf: data.pass.csrf } : found;
			me = found.user ?? null;
			if (pending !== undefined && !found.offline) void flush();
			void listTables(session).then((list) => (tables = list));
			if (!data.table) missing = true;
		})();

		const phone = window.matchMedia('(max-width: 600px)');
		const fit = () => (narrow = phone.matches);
		fit();
		phone.addEventListener('change', fit);
		try {
			const kept = localStorage.getItem(PIN_KEY);
			pinnedWanted = kept !== null;
			// The sidebar comes back as it was left.
			if (kept === 'open' && !narrow) adding = true;
		} catch {
			// No storage: the menu, as before.
		}

		// Back online, or back to the app: what was kept on this device goes up.
		const reconnected = () => {
			if (window.document.visibilityState !== 'hidden' && (status === 'offline' || session?.offline)) void flush();
		};
		window.addEventListener('online', reconnected);
		// The browser may think it's online when Sandtable can't be reached (Wi-Fi without internet): try again now and then.
		const retry = setInterval(() => {
			if (status === 'offline') void flush();
		}, 30_000);
		window.document.addEventListener('visibilitychange', reconnected);
		const warn = (event: BeforeUnloadEvent) => {
			if (status === 'unsaved' || status === 'saving') event.preventDefault();
		};
		window.addEventListener('beforeunload', warn);
		// A table left still untitled is named from what is on it, once what's waiting has been saved.
		// (A tab that closes before this is heard is caught by the site's own pass a few minutes later.)
		const nameIfLeft = () => {
			if (session && !view.empty) nameOnLeave(session, { id, name });
		};
		const leaving = () => {
			void keepNow();
			void flush().then(nameIfLeft);
		};
		const stopKeeping = offlineSync.keepBeforeLeaving(keepNow);
		const hidden = () => {
			if (window.document.visibilityState === 'hidden') void keepNow();
		};
		window.document.addEventListener('visibilitychange', hidden);
		window.addEventListener('pagehide', leaving);
		return () => {
			clearInterval(retry);
			window.removeEventListener('online', reconnected);
			window.document.removeEventListener('visibilitychange', reconnected);
			window.removeEventListener('beforeunload', warn);
			window.removeEventListener('pagehide', leaving);
			window.document.removeEventListener('visibilitychange', hidden);
			stopKeeping();
			voice.stop();
			callVoices.stop();
			sound.stop();
			transcripts.stop();
			phone.removeEventListener('change', fit);
			// Leaving for another page (or another table): save what's waiting now.
			leaving();
		};
	});

	// ⌘K lists the other tables and finds words on any of them; a result's link names the thing to show.
	let tables = $state<TableSummary[]>([]);
	useTablesCommands(() => ({ tables, mode: session?.mode ?? 'visitor', currentId: id }));
	$effect(() => {
		const item = hashItem(page.url.hash);
		if (item && api) api.goTo(item);
	});

	/** Where the selection is in the window, for the bar that floats above it. */
	let selectionBox = $state<{ x: number; y: number; w: number; h: number } | null>(null);

	function onready(ready: TableApi) {
		api = ready;
		ready.subscribe((state) => (view = state));
		// A new table, opened by its owner, starts in mind map mode: notes are typed straight in as a tree.
		if (fresh && session?.mode === 'owner' && editable) {
			fresh = false;
			if (view.empty) ready.setMindMap(true);
		}
		ready.subscribeSelectionBox((box) => (selectionBox = box));
		// The demo's sample table is set out the first time it opens.
		if (seed?.length && view.empty) {
			ready.addBlocks(seed, undefined, { columns: 4, select: false });
			ready.zoomToFit();
			seed = undefined;
		}
	}

	// Changes save a moment after they stop, one save at a time; the latest document always wins.
	let pending: (() => unknown) | undefined;
	let timer: ReturnType<typeof setTimeout> | undefined;
	let saving: Promise<void> | undefined;

	function onchange(next: () => unknown) {
		// A guest's changes are saved by the owner's page.
		if (!editable || guest) return;
		pending = next;
		changedSinceNamed = true;
		postError = '';
		status = 'unsaved';
		clearTimeout(timer);
		timer = setTimeout(flush, 1200);
		// Local first: each change is on this device a moment after it is made, before Sandtable is tried,
		// so leaving the page (which on a phone can end it before a save starts) loses nothing.
		clearTimeout(keepTimer);
		keepTimer = setTimeout(keepNow, 250);
	}

	let keepTimer: ReturnType<typeof setTimeout> | undefined;
	let keptOnce = false;
	/** Puts the change waiting to be saved on this device now. */
	async function keepNow() {
		clearTimeout(keepTimer);
		const person = keeper();
		if (pending === undefined) return;
		if (!keptOnce) {
			keptOnce = true;
			void logSync({ from: 'page', what: 'changed', table: id, detail: person ? 'kept on this device as it is made' : `not kept on this device (${session ? `looking as ${session.mode}` : 'no session yet'})` });
		}
		if (person) await keepTable(person, id, pending(), { unsent: true, name, published });
	}

	/** Whose copy of this table this device keeps: its owner's, signed in now or last time. */
	const keeper = () => (session?.mode === 'owner' && session.user && !guest ? session.user.id : null);

	/**
	 * The next save first reads the table from Sandtable and merges with it if it changed there since
	 * this page's copy (another device, or a page the app kept): true from the start, so a page opened
	 * from the device never saves over a newer table.
	 */
	let catchingUp = true;
	/** Changes here were made without a connection: once saved, they also go into a call on at this table from another device (`sendToLiveCall`). */
	let madeOffline = false;
	/** The canvas those changes were made over. */
	let callBase: unknown;

	/**
	 * The canvas to send after time offline: this device's changes over Sandtable's canvas as it is now,
	 * where that has changed since this copy was last in step with it. Shown on the canvas when it adds anything.
	 */
	async function caughtUp(person: string, doc: unknown): Promise<unknown> {
		const copy = await keptTable(person, id);
		callBase = madeOffline ? copy?.base : undefined;
		const response = await fetch(`/api/tables/${id}`, { credentials: 'same-origin', cache: 'no-store' });
		if (!response.ok) throw new Error('The table couldn’t be read.');
		const { table } = (await response.json()) as { table: Table };
		if (!copy?.base || !copy.synced || table.updated === copy.synced) {
			void logSync({ from: 'page', what: 'caught-up', table: id, detail: !copy?.base ? 'no base copy: sending this device’s canvas whole' : 'unchanged on Sandtable since last sync' });
			return doc;
		}
		const merged = mergeCanvases(copy.base, doc, table.document);
		void logSync({ from: 'page', what: 'merged', table: id, detail: `changed on Sandtable since ${copy.synced} (now ${table.updated}); merged by record` });
		if (merged !== doc && JSON.stringify(merged) !== JSON.stringify(doc)) api?.adoptVersion(merged);
		return merged;
	}

	/** Opens the copy on this device if it is ahead of the page's; keeps one if there is none. */
	async function openKept(person: string, offline?: boolean) {
		const kept = await keptTable(person, id);
		const copy = newerCopy(kept, data.table);
		void logSync({ from: 'page', what: 'opened', table: id, detail: `${offline ? 'offline' : 'online'}; page from ${data.table?.updated ?? '?'}; device copy: ${!kept ? 'none' : copy ? (copy.unsent ? 'has unsent changes, used' : 'newer, used') : 'not newer'}` });
		if (copy) {
			document = copy.document;
			if (copy.unsent) {
				madeOffline = true;
				pending = () => copy.document;
				catchingUp = true;
				// What it replaces on Sandtable is kept in the table's history, so nothing made elsewhere is lost.
				keepReplaced = true;
				status = offline ? 'offline' : 'unsaved';
			}
		} else if (!kept && data.table?.document) {
			void keepTable(person, id, data.table.document, { unsent: false, synced: data.table.updated, name, published });
		}
		// An installed app's copies should outlast the browser's clear-outs.
		void keepStorage();
	}

	async function flush() {
		clearTimeout(timer);
		if (!session || pending === undefined) return;
		await saving;
		if (pending === undefined) return;
		const next = pending;
		pending = undefined;
		let doc = next();
		const person = keeper();
		const keep = keepReplaced;
		keepReplaced = false;
		const failed = (error: unknown) => {
			pending ??= () => doc;
			if (person && offlineError(error)) catchingUp = madeOffline = true;
			keepReplaced ||= keep || !!person;
			void logSync({ from: 'page', what: person && offlineError(error) ? 'offline' : 'failed', table: id, detail: `${person ? 'kept on device; ' : 'not kept (not the owner); '}${String((error as Error)?.message ?? error).slice(0, 200)}` });
			if (person && offlineError(error)) {
				status = 'offline';
			} else {
				console.error(error);
				status = 'failed';
			}
		};
		// Kept on this device first, so a change made without a connection isn't lost with the page.
		if (person) await keepTable(person, id, doc, { unsent: true, name, published });
		// Opened offline: Sandtable gives this page a session (and its CSRF token) once it can be reached.
		if (session.offline) {
			const found = await tablesSession(data.table?.owner);
			if (found.offline) return failed(new TypeError('offline'));
			session = found;
			me = found.user ?? null;
		}
		status = 'saving';
		// Made on this device without a connection: Sandtable makes it now, and the page moves to its address there.
		if (person && (await keptTable(person, id))?.local) {
			try {
				const current = session;
				const made = await sendLocalTable(person, id, (tableName, canvas, proposed) => createTable(current, name || tableName, canvas, proposed), doc);
				if (made) {
					id = made.id;
					// Named from what is on it straight away, as one left untitled is: the next save brings the name here.
					if (isUntitled({ name }) && !view.empty) nameOnLeave(current, made);
					replaceState(tableHref(id), page.state);
					catchingUp = false;
					if (pending === undefined) status = 'saved';
					else void flush();
					return;
				}
				// Sent from another page meanwhile: this is a change to the table Sandtable has now.
				id = (await keptTable(person, id))?.movedTo ?? id;
				replaceState(tableHref(id), page.state);
				catchingUp = true;
			} catch (error) {
				return failed(error);
			}
		}
		if (person && catchingUp) {
			try {
				doc = await caughtUp(person, doc);
			} catch (error) {
				return failed(error);
			}
		}
		saving = saveTable(session, id, { document: doc, ...(keep ? { keep } : {}) })
			.then((saved) => {
				if (catchingUp) void logSync({ from: 'page', what: 'sent', table: id, detail: `changes kept on the device are on Sandtable (${saved.updated})` });
				catchingUp = false;
				// The site may have named the table while it sat open.
				if (isUntitled({ name }) && !isUntitled(saved)) name = saved.name;
				if (person) void sentTable(person, id, doc, saved.updated);
				if (callBase !== undefined && !call.joined) void sendToLiveCall(id, callBase, doc);
				callBase = undefined;
				madeOffline = false;
				if (pending === undefined) status = 'saved';
			})
			.catch(failed);
		await saving;
	}

	/*
	 * History: the table's past versions, played back along the bottom in place of its tools. The
	 * canvas shows a version without it being the table (`TableApi.showVersion`), so nothing is saved
	 * until one is brought back. The last moment on the line is the table as it is.
	 */
	let history = $state<{ moments: HistoryMoment[]; index: number; playing: boolean; loading: boolean; restoring: boolean; error: string } | null>(null);
	let versions: HistoryReader | undefined;
	/** The next save replaces the whole canvas with an old one: what it replaces is kept in the history whatever the time. */
	let keepReplaced = false;
	/** Which version was last asked for: one that is read slowly doesn't land over a later one. */
	let asked = 0;
	const working = $derived(editable && !history);

	async function openHistory() {
		if (!session || !api || history) return;
		voice.stop();
		history = { moments: [{ at: new Date().toISOString(), now: true }], index: 0, playing: false, loading: true, restoring: false, error: '' };
		try {
			// What's waiting is saved first, so the line ends with the table as it is.
			await flush();
			versions = await tableHistory(session, id);
			if (!history) return;
			history.moments = [...versions.versions.map((version) => ({ at: version.at })), ...history.moments];
			history.index = history.moments.length - 1;
		} catch (error) {
			if (history) history.error = String((error as Error)?.message ?? error).slice(0, 160);
		}
		if (history) history.loading = false;
	}

	async function showMoment(next: number) {
		if (!history || !api || !history.moments[next]) return;
		history.index = next;
		history.error = '';
		const turn = ++asked;
		const document = history.moments[next].now ? null : await versions?.document(next);
		if (turn !== asked || !history) return;
		if (document === undefined) history.error = 'That version couldn’t be read.';
		else api.showVersion(document);
	}

	async function playHistory(on: boolean) {
		if (!history) return;
		history.playing = on;
		if (!on) return;
		const last = history.moments.length - 1;
		if (history.index >= last) await showMoment(0);
		while (history?.playing && history.index < last) {
			const from = history.index;
			await new Promise((resolve) => setTimeout(resolve, 320));
			// Paused, closed or dragged elsewhere meanwhile.
			if (!history?.playing) return;
			if (history.index !== from) continue;
			await showMoment(from + 1);
			if (history?.error) break;
		}
		if (history) history.playing = false;
	}

	function closeHistory() {
		asked += 1;
		history = null;
		versions = undefined;
		api?.showVersion(null);
	}

	/** Brings the version shown back: over this table, which is saved as it then is, or as a table of its own. */
	async function restoreVersion(to: 'here' | 'new') {
		if (!history || !session || !api || history.restoring) return;
		const moment = history.moments[history.index];
		if (!moment || moment.now) return;
		history.playing = false;
		history.restoring = true;
		history.error = '';
		try {
			const document = await versions?.document(history.index);
			if (!document) throw new Error('That version couldn’t be read.');
			if (to === 'new') {
				const made = await createTable(session, `${name || UNTITLED} (${versionLabel(moment.at)})`, document);
				closeHistory();
				await goto(tableHref(made.id, session.mode));
				return;
			}
			asked += 1;
			history = null;
			versions = undefined;
			keepReplaced = true;
			api.adoptVersion(document);
			const adopted = api.document();
			onchange(() => adopted);
			await flush();
		} catch (error) {
			if (history) {
				history.error = String((error as Error)?.message ?? error).slice(0, 160);
				history.restoring = false;
			}
		}
	}

	/*
	 * An untitled table is named while it is open, not only once it is left: every few minutes, if
	 * something on it changed since the last ask, what's waiting is saved and the site is asked for a
	 * name. Only the owner's page asks, only where naming is on for the table, and only while it is
	 * still untitled: a name typed in, here or anywhere, is never replaced (the site renames a table
	 * only while it is still untitled, and the answer is dropped here if a name was typed meanwhile).
	 */
	let changedSinceNamed = true;
	let askingName = false;
	let namingOff = false;
	async function nameWhileOpen() {
		if (!session || session.mode !== 'owner' || session.offline || guest || !data.ai?.naming || namingOff) return;
		if (askingName || !changedSinceNamed || !isUntitled({ name }) || view.empty || renaming || history || isLocalTable(id)) return;
		askingName = true;
		changedSinceNamed = false;
		try {
			await flush();
			// Not saved (offline, or it failed): asked again next time.
			if (status !== 'saved') changedSinceNamed = true;
			if (status !== 'saved' || !isUntitled({ name })) return;
			const asked = id;
			const answer = await askName(session, asked);
			if (answer.off) namingOff = true;
			if (answer.name && !isUntitled({ name: answer.name }) && asked === id && isUntitled({ name })) name = answer.name;
		} finally {
			askingName = false;
		}
	}
	onMount(() => {
		const every = setInterval(() => void nameWhileOpen(), NAME_WHILE_OPEN_MS);
		return () => clearInterval(every);
	});

	async function rename(next: string) {
		if (!session) return;
		const previous = name;
		name = next;
		try {
			name = (await saveTable(session, id, { name: next })).name;
		} catch (error) {
			console.error(error);
			name = previous;
			status = 'failed';
		}
	}

	// Pressing anywhere outside the picker (and the toolbar that opens it) closes it, but for a press
	// on the table that leaves something selected: the picker turns to that (`follow`).
	$effect(() => {
		// The sidebar stays until it is closed.
		if (!adding || pinned) return;
		let lifted: (() => void) | undefined;
		const close = (event: PointerEvent) => {
			const target = event.target as Element | null;
			if (target?.closest('.dock--picker, .table-controls')) return;
			if (!target?.closest('.table-canvas')) return void (adding = false);
			lifted?.();
			// Once the press is over, the table has selected what it will.
			const settle = () => {
				lifted?.();
				setTimeout(() => {
					if (!api?.selectedIds().length) adding = false;
				}, 0);
			};
			window.addEventListener('pointerup', settle, true);
			window.addEventListener('pointercancel', settle, true);
			lifted = () => {
				window.removeEventListener('pointerup', settle, true);
				window.removeEventListener('pointercancel', settle, true);
				lifted = undefined;
			};
		};
		window.addEventListener('pointerdown', close, true);
		return () => {
			window.removeEventListener('pointerdown', close, true);
			lifted?.();
		};
	});

	let contextMenu = $state<TableContextMenu>();
	/** Whether mind map mode's list of keys shows. */
	let mindKeys = $state(false);

	/** Add, from the toolbar or the right-click menu: opens or closes the picker. */
	function add() {
		if (!canAdd) return;
		// With the sidebar open, Add with something else selected turns the sidebar to that.
		const selected = api?.selectedThings() ?? [];
		const turned = pinned && adding && selected.length > 0 && selected.map(likeKey).join('\n') !== like.map(likeKey).join('\n');
		source = view.selected;
		like = selected;
		likeIds = api?.selectedIds() ?? [];
		sourceIds = source ? likeIds.slice(0, 1) : [];
		prefer = undefined;
		nextFrom = undefined;
		if (turned) return;
		showAdding(!adding);
		// Opened to search (nothing selected to show pieces or the like of): the cursor goes to the search box.
		if (adding && !selected.length) {
			// Drawn at once, so the focus is made during the tap and a phone raises its keyboard.
			try {
				flushSync();
				picker?.focusSearch();
			} catch {
				void tick().then(() => picker?.focusSearch());
			}
		}
	}

	/** A whole-page screenshot can be taken of the block selected on its own, by someone signed in: it runs a browser and keeps a file. */
	// Where the one selected block came from, for Open on Are.na and the like.
	const origin = $derived(view.selection.length === 1 ? blockOrigin(view.selected) : null);
	const canLink = $derived(editable && !!session?.user && view.selection.some((item) => item.type === BLOCK_SHAPE));
	const canShoot = $derived(editable && !!session?.user && canRender(view.selected));
	let shooting = $state(false);
	/** A link selected on its own (any block whose page can be opened) has the next-node buttons beside it. */
	const nextLink = $derived(working && !history && !(simple && suggesting) && view.selection.length === 1 && !!view.selected && linksOut(view.selected) && !!view.selected.url && !view.crop ? view.selected : undefined);
	const nextKinds = $derived.by<NextKind[]>(() => {
		if (!nextLink) return [];
		const kinds: NextKind[] = ['text', 'note'];
		if (canAdd && nextLink.kind !== 'book') kinds.push('pieces');
		if (canAdd && session?.mode === 'owner' && data.ai?.similar) kinds.push('similar');
		if (canAdd) kinds.push('recent');
		if (canAdd) kinds.push('search');
		if (canShoot) kinds.push('screenshot');
		return kinds;
	});
	// Which addresses are PDFs: one named `.pdf` is known at once, the rest are asked of the site once each.
	let kinds = $state<Record<string, 'pdf' | 'page'>>({});
	const isPdf = (block: Block | undefined) => !!block && (namesPdf(block.url) || kinds[block.url] === 'pdf');
	$effect(() => {
		if (session?.mode !== 'owner') return;
		for (const block of [view.selected, adding ? source : undefined]) {
			if (!canRender(block) || namesPdf(block.url) || untrack(() => kinds[block.url])) continue;
			const address = block.url;
			void askKind(address).then((kind) => (kinds = { ...kinds, [address]: kind })).catch(() => {});
		}
	});

	/**
	 * Screenshot, from the selection bar, the right-click menu or the Add menu: the block's page as a
	 * picture beside it, joined by an arrow, as the chat's `table_render` makes one. A PDF becomes its pages.
	 */
	async function screenshot(pages?: PdfPages, shape = api?.selectedIds()[0]) {
		if (!api || !shape || shooting) return;
		const canvas = api;
		const done = async (op: TableOp) => {
			const result = await tableOp({ type: 'table:op', id: 'screenshot', ...op });
			if (!result.ok) throw new Error(result.error);
			return (result.result ?? {}) as Record<string, unknown>;
		};
		shooting = true;
		postError = '';
		try {
			const { items } = (await canvas.perform({ op: 'read' })) as { items: TableItem[] };
			const item = items.find((one) => one.id === shape.replace(/^shape:/, ''));
			if (!item?.url) return;
			const draw: DrawPdf = async (op, placed) => {
				const result = await addPdfPages(op, PDF_PAGES_ALL, placed);
				if (!result.ok) throw new Error(result.error);
				return (result.result ?? {}) as Record<string, unknown>;
			};
			const waiting: RenderWaiting = { arriving: (ids, on) => canvas.arriving(ids, on), setPicture: (id, src, size) => canvas.setPicture(id, src, size, true), drop: (ids) => canvas.dropPlaces(ids), guess: askScreenshotSize, resize: (id, size) => canvas.resizePlace(id, size) };
			const { left } = await renderBlock(done, { ...item, url: item.url }, askRender, draw, pages, waiting);
			if (left) postError = `Its first ${PDF_PAGES_ALL} pages are on the table; ${left} more aren’t.`;
		} catch (error) {
			postError = String((error as Error)?.message ?? error).slice(0, 160);
		} finally {
			// The picture is selected where it was set down: the picker stays on the page it is of.
			hold();
			shooting = false;
		}
	}

	/** What the selection's bar and the right-click menu ask of the selection. Tags aren't edited from here. */
	function selectionAction(action: SelectionAction) {
		if (action === 'reorganize') void reorganize();
		else if (action !== 'tags') api?.selectionAction(action);
	}

	/**
	 * Reorganize (`$lib/reorganize`): the selected part of a mind map sent to a model, and its outline
	 * shown on the table for review. Casey, 2026-12-04: "re-organize a section by selecting it and
	 * having inference run over it". More than one question takes (a whole table: "I want to be able
	 * to reorganize the whole table at once") goes in parts, each shown as it lands so the notes can
	 * be watched moving, with Stop while it runs. Then "after it thinks for a minute, you can give
	 * feedback and maybe even see a preview": every answer waits to be kept, undone, or changed by
	 * saying how (the model is asked again), and a whole table waits once its trees are sorted.
	 */
	const reorganizeSection = sectionReorganizer(() => session?.csrf ?? '', `${REORGANIZE_PATH}?table=${encodeURIComponent(openedId)}`);
	const sortTrees = treeSorter(() => session?.csrf ?? '', `${REORGANIZE_PATH}?table=${encodeURIComponent(openedId)}`);
	let reorganizing: AbortController | undefined;
	const canReorganize = $derived(editable && !limited && !!session?.user && !!data.ai?.reorganize);
	interface ReorganizeView {
		text: string;
		busy?: boolean;
		/** Keep or Continue, with Undo and feedback; left out, only a note to close. */
		primary?: string;
		onprimary?: () => void;
		onundo?: () => void;
		onfeedback?: (said: string) => void;
	}
	let reorganized = $state<ReorganizeView>();
	let reorganizeGone: ReturnType<typeof setTimeout> | undefined;
	function reorganizeSaid(said: ReorganizeView | undefined) {
		clearTimeout(reorganizeGone);
		reorganized = said;
		// A note goes by itself; a review waits.
		if (said && !said.busy && !said.primary && !said.onundo) reorganizeGone = setTimeout(() => (reorganized = undefined), 20_000);
	}
	const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
	/** Something shown for review, undone: back to where it began, nothing before. */
	function reorganizeUndo(mark: string | undefined, text = 'Undone: the notes are back as they were.') {
		if (mark) api?.revertTo(mark);
		reorganizeSaid({ text });
	}

	async function reorganize(all = false) {
		const canvas = api;
		if (!canvas || reorganized?.busy) return;
		const request = canvas.readSection({ all });
		if (!request) return reorganizeSaid({ text: all ? 'There aren’t two notes on this table to reorganize.' : 'Select two notes or more of a mind map to reorganize.' });
		if (request.notes.length > REORGANIZE_MAX) return reorganizeInParts(request);
		return reorganizeOnce(request);
	}

	/** One question: answered, shown, and kept, undone, or asked again with what was said. */
	async function reorganizeOnce(request: ReorganizeRequest, revise?: Revise) {
		const canvas = api!;
		const count = request.notes.length;
		const stop = new AbortController();
		reorganizing = stop;
		reorganizeSaid({ text: revise ? `Asking again: “${revise.feedback}”…` : `Reorganizing ${count} notes…`, busy: true });
		try {
			const answer = await reorganizeSection(request, stop.signal, revise);
			if (!reorganizeChanges(request, answer.lines)) return reorganizeSaid({ text: revise ? 'It answered with the notes as they were, so nothing changed.' : 'These notes are already in good order: nothing changed.' });
			const mark = canvas.mark('reorganize');
			const made = canvas.applySection(request, answer.lines, { mark: false });
			if (!made) return reorganizeSaid({ text: 'Some of those notes changed meanwhile, so nothing was moved. Try again.' });
			reorganizeSaid({
				text: `Reorganized ${plural(count, 'note')}${made.length ? `, with ${plural(made.length, 'new heading')}` : ''}. Keep it?`,
				primary: 'Keep',
				onprimary: () => reorganizeSaid(undefined),
				onundo: () => reorganizeUndo(mark),
				onfeedback: (said) => {
					canvas.revertTo(mark);
					void reorganizeOnce(request, { feedback: said, previous: answer.lines });
				}
			});
		} catch (error) {
			reorganizeSaid({ text: stop.signal.aborted ? 'Stopped before anything moved.' : String((error as Error)?.message ?? error).slice(0, 200) });
		} finally {
			reorganizing = undefined;
		}
	}

	/** The parts' calls to the canvas and the Worker; what was said goes with every question. */
	function partsRun(stop: AbortController, count: number, revise?: Revise) {
		const canvas = api!;
		return {
			sort: (trees: SortTree[], signal?: AbortSignal) => sortTrees(trees, signal, revise),
			ask: (part: ReorganizeRequest, signal?: AbortSignal) => reorganizeSection(part, signal, revise ? { feedback: revise.feedback } : undefined),
			apply: (part: ReorganizeRequest, lines: ReorganizeLine[]) => canvas.applySection(part, lines, { mark: false }),
			read: (id: string) => canvas.readTree(id),
			progress: ({ stage, done, parts, subjects }: { stage: 'sorting' | 'parts'; done: number; parts: number; subjects: number }) =>
				reorganizeSaid({ text: stage === 'sorting' ? `${revise ? `Asking again: “${revise.feedback}”. ` : ''}Reorganizing ${count} notes: sorting them by subject…` : `Reorganizing ${count} notes in ${plural(subjects, 'subject')}: ${done} of ${parts} done…`, busy: true }),
			signal: stop.signal
		};
	}

	/** More notes than one question takes: sorted by subject and shown, to carry on, undo or change; then a subject at a time, each shown as it lands. */
	async function reorganizeInParts(request: ReorganizeRequest, revise?: Revise) {
		const canvas = api!;
		const count = request.notes.length;
		const stop = new AbortController();
		reorganizing = stop;
		// Marked as the first change is made, so what is done meanwhile, while the model thinks, isn't taken back with it.
		let mark: string | undefined;
		const run = partsRun(stop, count, revise);
		try {
			const sorted = await sortParts(request, { ...run, apply: (part, lines) => { mark ??= canvas.mark('reorganize'); return run.apply(part, lines); } });
			if (!sorted.changed || !mark) return reorganizeSubjects(request, sorted.tops);
			const start = mark;
			reorganizeSaid({
				text: `Sorted ${count} notes into ${plural(sorted.subjects, 'subject')}. Next, each subject is reorganized inside.`,
				primary: 'Continue',
				onprimary: () => void reorganizeSubjects(request, sorted.tops, start),
				onundo: () => reorganizeUndo(start),
				onfeedback: (said) => {
					canvas.revertTo(start);
					void reorganizeInParts(request, { feedback: said, previous: sorted.groups });
				}
			});
		} catch (error) {
			if (mark) canvas.revertTo(mark);
			reorganizeSaid({ text: stop.signal.aborted ? 'Stopped before anything moved.' : String((error as Error)?.message ?? error).slice(0, 200) });
		} finally {
			if (reorganizing === stop) reorganizing = undefined;
		}
	}

	/** The second step of a run in parts; Undo goes back to before the sorting, and what was said asks again for this step only. */
	async function reorganizeSubjects(request: ReorganizeRequest, tops: string[], start?: string, feedback?: string) {
		const canvas = api!;
		const count = request.notes.length;
		const stop = new AbortController();
		reorganizing = stop;
		let step: string | undefined;
		let shown = false;
		const run = partsRun(stop, count, feedback ? { feedback } : undefined);
		try {
			const result = await reorganizeEach(tops, { ...run, apply: (part, lines) => { step ??= canvas.mark('reorganize subjects'); const made = run.apply(part, lines); if (made) shown = true; return made; } });
			if (!step) return reorganizeSaid(start ? { text: `Sorted ${count} notes by subject; inside each, they were already in good order. Keep it?`, primary: 'Keep', onprimary: () => reorganizeSaid(undefined), onundo: () => reorganizeUndo(start) } : { text: 'These notes are already in good order: nothing changed.' });
			const back = start ?? step;
			const left = result.failed ? ` ${plural(result.failed, 'part')} couldn’t be done and ${result.failed === 1 ? 'was' : 'were'} left as ${result.failed === 1 ? 'it was' : 'they were'}.` : '';
			reorganizeSaid({
				text: `Reorganized ${count} notes in ${plural(result.subjects, 'subject')}${result.headings ? `, with ${plural(result.headings, 'new heading')} inside them` : ''}.${left} Keep it?`,
				primary: 'Keep',
				onprimary: () => reorganizeSaid(undefined),
				onundo: () => reorganizeUndo(back),
				onfeedback: (said) => {
					canvas.revertTo(step!);
					void reorganizeSubjects(request, tops, start, said);
				}
			});
		} catch (error) {
			const stopped = stop.signal.aborted;
			reorganizeSaid({
				text: stopped ? (shown ? 'Stopped. What was reorganized so far is shown. Keep it?' : start ? 'Stopped. The notes are sorted by subject. Keep that?' : 'Stopped before anything moved.') : String((error as Error)?.message ?? error).slice(0, 200),
				...(start || step ? { primary: 'Keep', onprimary: () => reorganizeSaid(undefined), onundo: () => reorganizeUndo(start ?? step) } : {})
			});
		} finally {
			reorganizing = undefined;
		}
	}

	const selectionArrange = $derived(view.arrange ? { ...view.arrange, tags: false, reorganize: !!view.arrange.reorganize && canReorganize } : undefined);

	/** Where the signed-in person can send things: their linked Are.na, Raindrop and Readwise, and the places in each. */
	let destinations = $state.raw<SendDestination[]>([]);
	let sending = $state(false);
	const signedIn = $derived(!!session?.user);
	$effect(() => {
		if (!working || !signedIn || limited) return;
		void loadDestinations().then((found) => (destinations = found)).catch(() => {});
	});
	/** Where the one selected page is kept already, as Send to last found: its sources, and the channels and collections it is in. */
	let keptHere = $state.raw<{ url: string; here: WhereKept[] } | null>(null);
	/** The address Send to asks about: one selected thing that is a page on the web. */
	function oneAddress(): string | undefined {
		const items = sendItems(api?.selectedThings() ?? []);
		return items.length === 1 ? items[0].url : undefined;
	}
	/**
	 * As Send to opens: Are.na's channels are looked at again, so one made a moment ago is offered, and for
	 * one selected page, where it is kept already. The menu changes in place when they come.
	 */
	let looking = false;
	function lookAgain() {
		if (!working || !signedIn || limited || !destinations.length) return;
		const url = oneAddress();
		if (url) void whereIs(url).then((here) => { if (oneAddress() === url) keptHere = { url, here }; });
		if (looking || !destinations.some((one) => one.source === 'arena')) return;
		looking = true;
		void loadDestinations(fetch, true).then((found) => { if (found.length) destinations = found; }).catch(() => {}).finally(() => (looking = false));
	}
	/** The Send to menu for what is selected: only the places that can keep some of it, and where one page is already. */
	const sendable = $derived.by(() => {
		void selectionKey;
		if (!view.selection.length || !destinations.length || !api) return [];
		const items = sendItems(untrack(() => api!.selectedThings()));
		const here = items.length === 1 && items[0].url && keptHere?.url === items[0].url ? keptHere.here : [];
		return sendMenu(destinations, items, here);
	});
	/** Counts a send in where the one page is kept, so Send to shows it before the next sync brings it in. */
	function keptAt(source: string, place: string | undefined, urls: string[]) {
		if (!keptHere || !urls.includes(keptHere.url)) return;
		const had = keptHere.here.find((one) => one.source === source) ?? { source, places: [] };
		const places = place && !had.places.includes(place) ? [...had.places, place] : had.places;
		keptHere = { url: keptHere.url, here: [...keptHere.here.filter((one) => one !== had), { ...had, places }] };
	}
	let sentNote: ReturnType<typeof setTimeout> | undefined;
	/** Sends what is selected to one place (`<source>:<place>`), and says how it went where the table's status goes. */
	async function send(value: string, given?: SendItem[]) {
		// Already kept there: it opens where it is kept, in a new tab.
		if (value.startsWith(OPEN)) {
			const address = value.slice(OPEN.length);
			if (/^https?:\/\//.test(address)) window.open(address, '_blank', 'noopener,noreferrer');
			return;
		}
		const choice = sendChoice(value);
		const items = given ?? sendItems(api?.selectedThings() ?? []);
		if (!choice || !items.length || !session?.csrf || sending) return;
		// A new channel: its name is asked for first, and what is selected now is what goes to it.
		if (choice.source === 'arena' && choice.place === NEW_CHANNEL) {
			making = { items, name: '', error: '' };
			return;
		}
		const destination = destinations.find((one) => one.source === choice.source);
		const place = destination?.places.find((one) => one.id === choice.place);
		const where = place && destination ? (destination.source === 'readwise' ? place.name : `${place.name} on ${destination.name}`) : 'there';
		sending = true;
		clearTimeout(sentNote);
		postError = `Sending to ${where}…`;
		try {
			const result = await sendTo(session.csrf, choice.source, choice.place, items);
			postError = sendSummary(result, where);
			keptAt(choice.source, choice.source === 'readwise' ? undefined : place?.name, result.urls);
			if (unplaced && result.urls.length) {
				const sent = new Set(result.urls);
				unplaced = new Set([...unplaced].filter((url) => !sent.has(url)));
				api?.markUnplaced(unplaced);
			}
		} catch {
			postError = 'That didn’t go through. Try again in a moment.';
		} finally {
			sending = false;
			sentNote = setTimeout(() => (postError = ''), 8000);
		}
	}

	/** A new Are.na channel being named, with what will be sent to it once it is made. */
	let making = $state<{ items: SendItem[]; name: string; error: string } | null>(null);
	async function makeChannel() {
		if (!making || !session?.csrf) return;
		const asked = making;
		const made = await newChannel(session.csrf, asked.name).catch(() => ({ error: 'Are.na didn’t make the channel. Try again in a moment.' }) as { place?: undefined; error: string });
		if (!made.place) {
			asked.error = made.error ?? '';
			return;
		}
		const place = made.place;
		destinations = destinations.map((one) => (one.source === 'arena' ? { ...one, places: [place, ...one.places.filter((other) => other.id !== place.id)] } : one));
		making = null;
		await send(`arena:${place.id}`, asked.items);
	}

	/** While on, what on the table isn't in any of the viewer's places is marked; the addresses missing, once asked. */
	let marking = $state(false);
	let unplaced = $state.raw<Set<string> | null>(null);
	let asking = $state(false);
	async function askUnplaced() {
		if (!api) return;
		const canvas = api;
		asking = true;
		try {
			const missing = await notInPlaces(addressesToCheck(canvas.blocks())).catch(() => null);
			if (!marking) return;
			if (!missing) {
				setMarking(false);
				postError = 'Link your places from your account page to see what isn’t in them.';
				return;
			}
			unplaced = missing;
			canvas.markUnplaced(missing);
		} finally {
			asking = false;
		}
	}
	function setMarking(on: boolean) {
		marking = on;
		if (!on) {
			unplaced = null;
			api?.markUnplaced(new Set());
		}
	}
	// Asked again as things come and go from the table.
	$effect(() => {
		void view.placed;
		if (marking && api) untrack(() => void askUnplaced());
	});
	$effect(() => () => {
		clearTimeout(sentNote);
		untrack(() => api)?.markUnplaced(new Set());
	});

	function layout(value: string, scope: LayoutScope) {
		const op = layoutOp(value, scope, view.selection.map((item) => item.id));
		if (op) void api?.perform(op);
	}

	async function publish(next: boolean) {
		if (!session) return;
		published = next;
		try {
			published = (await saveTable(session, id, { published: next })).published !== false;
		} catch (error) {
			console.error(error);
			published = !next;
			status = 'failed';
		}
	}

	// Duplicate (the Draft or Published menu): the canvas as it is on this page, made a new draft of
	// your own, which then opens.
	let duplicating = $state('');
	async function duplicate() {
		if (!session || duplicating === 'Duplicating…') return;
		duplicating = 'Duplicating…';
		try {
			const made = await duplicateTable(session, { id, name }, api?.document() ?? document);
			duplicating = '';
			await goto(tableHref(made.id, session.mode));
		} catch (error) {
			duplicating = offlineSync.offline ? 'Duplicating needs a connection.' : String((error as Error)?.message ?? 'The table couldn’t be duplicated.').slice(0, 160);
		}
	}

	function openRename() {
		renameAnchor = window.document.querySelector<HTMLElement>('.page-header .trail button.segment');
		renaming = true;
	}

	function onkeydown(event: KeyboardEvent) {
		if ((event.metaKey || event.ctrlKey) && event.key === 's' && editable) {
			event.preventDefault();
			void flush();
		}
	}

	const nameSegment = $derived(
		editable && !guest ? { label: name || UNTITLED, onclick: openRename, title: 'Rename', ariaLabel: `${name}, rename` } : { label: name || 'Table', href: '', current: true }
	);
</script>

<svelte:head>
	<title>{name ? `${name} - ` : ''}Sandtable</title>
	<meta name="description" content={name ? `${name}, a table${data.by ? ` by ${data.by.name}` : ''} on Sandtable` : 'A table on Sandtable'} />
	<meta property="og:title" content="{name || 'Table'} - Sandtable" />
	<meta property="og:type" content="website" />
</svelte:head>

<svelte:window {onkeydown} />

<Nav currentPage="tables" />

{#snippet documentMenu()}
	{#if editable && session && !guest}
		<TableDocumentMenu
			{published}
			onpublish={limited ? undefined : publish}
			onhistory={limited ? undefined : () => (history ? closeHistory() : void openHistory())}
			onduplicate={limited ? undefined : () => void duplicate()}
			status={statusText}
			urgent={status === 'offline' || status === 'failed'}
			onsync={limited ? undefined : () => location.assign('/offline-status')}
		/>
	{/if}
{/snippet}

<PageHeader trail={[{ ...TABLES_CRUMB, href: listHref }, nameSegment]} title={name || 'Table'} pinned={documentMenu} />

<main class="stage" class:with-sidebar={working && adding && pinned}>
	{#if !session && !missing}
		<!-- Sent with the page, so the table's outline is there from the first paint. -->
		<TableWireframe {document} />
	{/if}
	{#if missing}
		<p class="missing">There’s no table at this address. <a href={listHref}>See all tables</a>.</p>
	{:else if session}
		{#key guest}
			<TableCanvas {document} {editable} licenseKey={data.tldrawKey} following={following ? here.cursors[following]?.color : undefined} keeper={session?.mode === 'owner' ? session.csrf : undefined} table={openedId} {onchange} {onready} onmenu={(point) => { if (history) return; quickAt = null; lookAgain(); void contextMenu?.openAt(point); }} ontap={(point) => (quickAt = working ? point : null)} />
		{/key}
		{#if working}
			<TableContextMenu
				bind:this={contextMenu}
				state={{
					selection: view.selection,
					tool: view.tool,
					geo: view.geo,
					canUndo: view.canUndo,
					canRedo: view.canRedo,
					autoLayout: view.autoLayout,
					auto: true,
					mindMap: view.mindMap,
					details: view.details,
					crop: view.crop,
					cropped: view.cropped,
					area: view.area,
					line: view.line,
					arrange: selectionArrange,
					screenshot: canShoot ? (shooting ? 'busy' : 'ready') : undefined,
					pdf: isPdf(view.selected),
					origin: origin ?? undefined,
					media: true,
					send: limited ? undefined : sendable,
					unplaced: signedIn ? marking : undefined,
					voice: !limited && data.ai?.voice ? { status: voice.status, correct: voice.correct, arrange: voice.arrange, commands: voice.commands } : undefined,
					published: limited ? undefined : published,
					history: !limited,
					reorganize: canReorganize && !offlineSync.offline
				}}
				onreorganize={() => void reorganize(true)}
				ontool={(tool, geo) => api?.setTool(tool as TableTool, geo)}
				onmedia={(files) => void api?.addMedia(files)}
				onlayout={layout}
				onautolayout={(value) => api?.setAutoLayout(value)}
				onmindmap={(on) => api?.setMindMap(on)}
				onmindmapkeys={() => (mindKeys = !mindKeys)}
				onadd={canAdd ? add : undefined}
				onorigin={() => { if (origin) window.open(origin.url, '_blank', 'noopener,noreferrer'); }}
				ondetails={(shown) => api?.setDetails(shown)}
				oncrop={(on) => api?.setCrop(on)}
				onresetcrop={() => api?.resetCrop()}
				onarea={(layout) => api?.setAreaLayout(layout)}
				online={(change) => api?.setLine(change)}
				onselection={selectionAction}
				onscreenshot={(pages) => void screenshot(pages)}
				onundo={() => api?.undo()}
				onredo={() => api?.redo()}
				onfit={() => api?.zoomToFit()}
				onvoice={toggleVoice}
				onvoicechoice={(choice, on) => (voice[choice] = on)}
				onpublish={publish}
				onhistory={() => void openHistory()}
				onsend={(value) => void send(value)}
				onunplaced={setMarking}
			/>
		{/if}
		{#if history}
			<TableHistoryBar
				moments={history.moments}
				bind:index={() => history?.index ?? 0, (next) => void showMoment(next)}
				playing={history.playing}
				onplay={(on) => void playHistory(on)}
				loading={history.loading}
				restoring={history.restoring}
				error={history.error}
				onrestore={(to) => void restoreVersion(to)}
				onclose={closeHistory}
			/>
		{:else if !simple}
		<TableControls
			bind:bars
			bind:camera
			{editable}
			tool={view.tool}
			canUndo={view.canUndo}
			canRedo={view.canRedo}
			{adding}
			details={view.details}
			ondetails={(shown) => api?.setDetails(shown)}
			clipping={view.clipping}
			onclipping={(on) => api?.setClipping(on)}
			clip={view.clip}
			onclip={() => api?.clipSelection()}
			onclipwords={(words) => api?.chooseClipWords(words)}
			crop={view.crop}
			oncrop={(on) => api?.setCrop(on)}
			area={view.area}
			line={view.line}
			onarea={(layout) => api?.setAreaLayout(layout)}
			online={(change) => api?.setLine(change)}
			ontool={(tool, geo) => api?.setTool(tool as TableTool, geo)}
			geo={view.geo}
			onmedia={(files) => void api?.addMedia(files)}
			selection={view.selection}
			onlayout={layout}
			autoLayout={view.autoLayout}
			onautolayout={(value) => api?.setAutoLayout(value)}
			mindMap={view.mindMap}
			onmindmap={(on) => api?.setMindMap(on)}
			onundo={() => api?.undo()}
			onredo={() => api?.redo()}
			onfit={() => api?.zoomToFit()}
			onadd={canAdd ? add : undefined}
			onscreenshot={canShoot ? (pages) => void screenshot(pages) : undefined}
			pdf={isPdf(view.selected)}
			{shooting}
			progress={drawing ?? undefined}
			onstop={() => { if (drawing) drawing.stop = true; }}
			onselection={selectionAction}
			arrange={selectionArrange}
			send={limited ? undefined : sendable}
			onsend={(value) => void send(value)}
			onsendopen={lookAgain}
			onlinks={canLink ? () => void joinLinks() : undefined}
			onlinkspreview={previewLinks}
			links={canLink ? { count: linkCount, busy: !!linkLook && !linkLook.lines } : undefined}
			{sending}
			unplaced={signedIn ? { on: marking, count: unplaced?.size, busy: asking } : undefined}
			onunplaced={setMarking}
			{selectionBox}
			voice={editable && !limited && data.ai?.voice ? { status: voice.status, level: voice.level, notice: voice.notice, correct: voice.correct, arrange: voice.arrange, summarize: voice.summarize, autoLayout: layoutLabel(view.autoLayout), commands: voice.commands, did: voice.did, thinking: voice.thinking > 0, usage: voice.usageView, words: voice.words, shape: voice.shape, guests: call.joined && callAs === 'owner' ? { commands: callVoices.guestCommands, set: (on: boolean) => (callVoices.guestCommands = on) } : undefined } : undefined}
			onvoice={toggleVoice}
			onvoicecorrect={(on) => (voice.correct = on)}
			onvoicearrange={(on) => (voice.arrange = on)}
			onvoicesummarize={(on) => (voice.summarize = on)}
			onvoicecommands={(on) => (voice.commands = on)}
			onvoicemeter={(on) => (voice.meter = on)}
			onvoiceshape={(shape) => (voice.shape = shape)}
			onvoicewords={(words) => (voice.words = words)}
		/>
		{/if}
		{#if working && simple && suggesting}
			<SimpleHalo box={selectionBox} selection={selectionKey} things={() => api?.selectedThings() ?? []} search={session.user ? (query) => ownerSearch(query, 'all', 24) : undefined} similar={session.user && data.ai?.similar ? ownerSimilar : undefined} placed={placedTest(view.placed)} onkeep={keepSuggestion} />
		{/if}
		{#if simple && !history}
			<SimpleBar
				call={callAs && call.status !== 'closed' ? { status: call.status, audio: call.audio, people: call.people, me: session?.user?.name || call.name || 'You' } : undefined}
				notes={editable && !limited && data.ai?.voice ? { on: voice.listening } : undefined}
				drawing={view.tool === 'draw'}
				suggesting={working ? suggesting : undefined}
				onsuggest={setSuggesting}
				canUndo={view.canUndo}
				onjoin={() => void call.join({ name: callAs === 'owner' ? session?.user?.name || call.name : call.name })}
				onleave={() => call.leave()}
				onaudio={(on) => call.setAudio(on)}
				onnotes={toggleVoice}
				oninvite={callAs === 'owner' ? () => callInvite(id, session?.csrf ?? '', true) : undefined}
				ondraw={(on) => api?.setTool(on ? 'draw' : 'select')}
				onundo={() => api?.undo()}
				onfull={leaveSimple}
			/>
		{/if}
		{#if working && bars !== 'none' && !simple}
			<div class="dock dock--keys"><MindMapHelp active={view.mindMap} bind:open={mindKeys} /></div>
		{/if}
		{#if nextLink && !quickAt}
			<NextNodes box={selectionBox} kinds={nextKinds} {shooting} onpick={nextPick} />
		{/if}
		{#if working && quickAt}
			<QuickAdd at={quickAt} search={canAdd} recent={canAdd && !!recent} onpick={quickPick} onclose={() => (quickAt = null)} />
		{/if}
		{#if working && adding && canAdd}
			<!-- One picker in two places: a menu over the table, or a sidebar the table makes room for. It keeps what it was showing when it moves. -->
			<div class={pinned ? 'sidebar' : 'dock dock--picker'} data-covers={pinned ? undefined : 'top-right'}>
				<BlockPicker
					bind:this={picker}
					search={ownerSearch}
					owner
					placed={view.placed}
					{source}
					{like}
					linkFrom={likeIds}
					sourceFrom={sourceIds}
					onaddlinked={(blocks, from, as) => addListed(blocks, true, from, as)}
					pieces={(block) => blockPieces(block, wikiHref)}
					onscreenshot={!!session.user && canRender(source) && sourceIds.length === 1 ? (pages) => void screenshot(pages, sourceIds[0]) : undefined}
					pdf={isPdf(source)}
					{shooting}
					{recent}
					{live}
					{paused}
					similar={data.ai?.similar ? ownerSimilar : undefined}
					mutual={mutualOn ? readMutual : undefined}
					mutualKey={mutualKey}
					{pinned}
					onpin={pin}
					{prefer}
					bind:tab={pickerTab}
					bind:query={pickerQuery}
					numbered={voice.listening && voice.commands}
					onlisted={(blocks, busy) => (listed = { blocks, busy })}
					onadd={(blocks) => addListed(blocks)}
					ongoto={goTo}
					onclose={() => showAdding(false)}
				/>
			</div>
		{/if}
		{#if canAdd && live.on && !(adding && pickerTab === 'recent')}
			<!-- Live mode carries on with the Add menu closed: this says so, and opens Recent. -->
			<div class="dock dock--live">
				<button type="button" class="live-pill" onclick={showRecent} title="Watching for new saves{live.add ? ' and adding them to the table' : ''}. Open Recent">
					<span class="live-dot" aria-hidden="true"></span>Live{#if live.found}<span class="live-count">{live.found} new</span>{/if}
				</button>
			</div>
		{/if}
		{#if openTranscript && transcriptView}
			{@const opened = transcriptView}
			<TranscriptPanel
				title={opened.title}
				lines={opened.lines}
				standing={opened.state}
				onquotes={working ? (lines) => api?.pullQuotes(opened.id, lines) : undefined}
				summarize={working && session?.user && data.ai?.voice ? () => summarizeTranscript({ title: opened.title, lines: opened.lines }) : undefined}
				onsummary={(markdown) => void api?.addSummary(opened.id, markdown)}
				onclose={closeTranscript}
			/>
		{/if}
		{#if data.pass?.callNeedsSignIn}
			<div class="dock dock--call call-sign-in">
				<p>You’re invited to this table’s call. <a href="/signin/?return={encodeURIComponent(`/tables/${id}`)}">Sign in to join it</a>.</p>
			</div>
		{/if}
		{#if callWatch.warning && call.joined}
			<div class="dock dock--toast"><Toast text={warnMessage(callWatch.warning)} action="Stay on" onaction={() => callWatch.stay()} /></div>
		{:else if stoppedToast}
			<div class="dock dock--toast"><Toast text={stoppedToast.text} action={canUndoStop ? stoppedToast.action : undefined} onaction={undoStop} onclose={() => (stopped = undefined)} /></div>
		{:else if reorganized}
			<div class="dock dock--toast"><ReorganizeReview text={reorganized.text} busy={reorganized.busy} primary={reorganized.primary} onprimary={reorganized.onprimary} onundo={reorganized.onundo} onfeedback={reorganized.onfeedback} onstop={() => reorganizing?.abort()} onclose={reorganized.primary ? undefined : () => reorganizeSaid(undefined)} /></div>
		{:else if duplicating}
			<div class="dock dock--toast"><Toast text={duplicating} onclose={() => (duplicating = '')} /></div>
		{/if}
		{#if callAs && call.status !== 'closed' && !simple}
			<div class="dock dock--call">
				<CallDock
					status={call.status}
					role={callAs}
					people={callPeople}
					onfollow={(person) => { const cursor = call.people.find((one) => one.id === person)?.cursor; if (cursor) here.follow?.(cursor); }}
					self={{ name: 'You', audio: call.audio, video: call.video, stream: call.stream }}
					name={call.name}
					full={call.full}
					listening={call.listening}
					notice={call.notice || sound.notice}
					sound={callAs === 'owner' ? { shareable: soundShareable, sharing: sound.sharing, name: sound.name, writing: sound.sharing && voice.listening } : undefined}
					onsound={(on) => (on ? void shareSound() : sound.stop())}
					onjoin={(as) => void call.join({ name: callAs === 'owner' ? session?.user?.name || as : as })}
					onleave={() => call.leave()}
					onaudio={(on) => call.setAudio(on)}
					onvideo={(on) => void call.setVideo(on)}
					onend={callAs === 'owner' ? () => call.end() : undefined}
					onremove={callAs === 'owner' ? (who) => call.remove(who) : undefined}
					oninvite={callAs === 'owner' ? (edit) => callInvite(id, session?.csrf ?? '', edit) : undefined}
				/>
			</div>
		{/if}
	{/if}
</main>

{#if making}
	<NewChannelDialog bind:open={() => making !== null, (next) => { if (!next) making = null; }} bind:name={() => making?.name ?? '', (next) => { if (making) making.name = next; }} count={making.items.length} error={making.error} onmake={makeChannel} />
{/if}
{#if editable && !guest}<RenameTable {name} anchor={renameAnchor} bind:open={renaming} onrename={rename} />{/if}

<style>
	/* The canvas takes the whole window; the trail and site navigation float over it. */
	.stage {
		position: fixed;
		inset: 0;
		/* A phone that still leaves room for a keyboard that has gone: the canvas takes that room back. */
		bottom: calc(0px - var(--keyboard-ghost, 0px));
		font-size: var(--fs-base);
	}

	.dock {
		position: absolute;
		z-index: var(--z-sticky);
	}

	/* Mind map mode's list of keys, in the corner the Add menu and the chat leave free. */
	.dock--keys {
		left: var(--space-4);
		bottom: calc(var(--space-4) + 4rem);
	}

	@media (max-width: 600px) {
		.dock--keys {
			display: none;
		}
	}

	/* Live mode, while the Add menu doesn't show it: a pill under the navigation, in the corner the call and the Add menu leave free. */
	.dock--live {
		top: calc(var(--nav-lane) + var(--space-4));
		left: var(--nav-inset);
	}

	.live-pill {
		display: inline-flex;
		align-items: center;
		gap: var(--space-2);
		padding: var(--space-1) var(--space-3);
		border: 1px solid var(--border);
		border-radius: 999px;
		background: var(--bg-primary);
		color: inherit;
		font: inherit;
		font-size: var(--fs-sm);
		cursor: pointer;
	}

	.live-dot {
		width: 0.5rem;
		height: 0.5rem;
		border-radius: 50%;
		background: #e5484d;
		animation: live-pulse 2s ease-in-out infinite;
	}

	@keyframes live-pulse {
		50% {
			opacity: 0.35;
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.live-dot {
			animation: none;
		}
	}

	.live-count {
		color: var(--text-muted);
		font-variant-numeric: tabular-nums;
	}

	/* The Add menu kept open as a sidebar (a SidePanel down the right): the canvas ends beside it. */
	.stage {
		--block-picker-width: 22rem;
	}

	@media (min-width: 900px) {
		.stage.with-sidebar {
			right: calc(var(--block-picker-width) + 2 * var(--nav-inset));
		}
	}

	/* The chat's button and who is here stand beside the sidebar, not on it. (On a phone the sidebar lies along the bottom.) */
	@media (min-width: 601px) {
		:global(html:has(.stage.with-sidebar)) {
			--floating-clear-right: calc(22rem + var(--nav-inset));
		}
	}

	/* The call: under the buttons pinned below the navigation, at the canvas's right edge. */
	/* What stopped while nobody was looking: low in the middle, clear of the bars in the corners. */
	.dock--toast {
		left: 50%;
		bottom: calc(var(--space-4) + var(--floating-bar-height) + var(--space-4));
		transform: translateX(-50%);
		z-index: var(--z-menu);
	}

	.dock--call {
		top: calc(var(--nav-lane) + 2 * var(--nav-inset) + var(--floating-bar-height));
		right: var(--nav-inset);
		max-width: calc(100% - 2 * var(--nav-inset));
	}

	.call-sign-in p {
		margin: 0;
		padding: var(--space-2) var(--space-3);
		border: 1px solid var(--border);
		border-radius: var(--radius-md, 10px);
		background: var(--bg-primary);
	}

	/* The Add menu has the corner while it is open; the call goes on unseen. */
	:global(body:has([data-covers~='top-right'])) .dock--call {
		display: none;
	}

	.dock--picker {
		top: calc(var(--nav-lane) + var(--space-4));
		right: var(--space-4);
		/* Down to just above the round Add button, wherever it stands: in the corner, or above the tools on a narrow table. */
		bottom: calc(var(--space-4) + var(--floating-bar-height) + var(--floating-button-round) + 2 * var(--space-2));
		width: 22rem;
	}

	@media (max-width: 600px) {
		/* A sheet from under the navigation down to the tools: on a phone things are added by a tap, so the list gets the room. */
		.dock--picker {
			top: calc(var(--nav-lane) + var(--space-2));
			left: var(--space-2);
			right: var(--space-2);
			bottom: calc(var(--nav-inset) + env(safe-area-inset-bottom, 0px) + var(--floating-bar-height) + var(--space-2));
			width: auto;
		}

	}

	.missing {
		padding: calc(var(--nav-lane) + var(--space-6)) var(--space-5);
		text-align: center;
	}

	.missing a {
		color: inherit;
	}
</style>
