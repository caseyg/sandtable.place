<script lang="ts">
	import { flushSync, onMount, tick, untrack } from 'svelte';
	import { watchKeyboardGhost } from '$lib/keyboard-ghost';
	import type { PageData } from './$types';
	import Nav from '$lib/components/Nav.svelte';
	import { BlockPicker, MindMapHelp, RenameTable, TableCanvas, TableContextMenu, TableControls, TableDocumentMenu, TableHistoryBar, TableWireframe, SelectionTags, TABLES_CRUMB, type HistoryMoment, type TableApi, type TableState } from '$lib/components/tables';
	import { enableTags, loadTags, stage, tagsAfter, tagStore } from '$lib/tag-edits.svelte';
	import { PageHeader } from '$lib/components/ui';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import { createTable, listTables, nameOnLeave, postTable, readDemoTable, saveTable, tableHistory, tableHref, tablesSession, type TablesSession } from '$lib/tables-client';
	import { versionLabel, type HistoryReader } from '$lib/table-history';
	import { isUntitled, UNTITLED } from '$lib/table-names';
	import { useTablesCommands } from '$lib/tables-commands.svelte';
	import { hashItem } from '$lib/table-search';
	import { searchBlocks, withOwnerSources } from '$lib/table-sources';
	import { likeKey, recentFeed, similarBlocks, type LikeThing } from '$lib/table-feed';
	import { isLookupOp, lookupOp } from '$lib/table-page-ops';
	import type { TableBars } from '$lib/table-bars';
	import type { TableCamera } from '$lib/table-camera';
	import { layoutLabel, layoutOp, type LayoutScope, type SelectionAction } from '$lib/table-menus';
	import type { TableTool } from '$lib/components/tables/canvas/TableEditor';
	import { blockPieces, pagePieces, pickPieces } from '$lib/table-pieces';
	import { useClipContext } from '$lib/table-clipping';
	import { PDF_PAGE_COPY, PDF_PAGES_ALL, PDF_PAGES_AT_ONCE, askKind, askRender, canRender, namesPdf, type DrawPdf, type PdfPages, pdfName, pdfPageBlock, pdfPageSrc, pdfPages, pdfSource, renderBlock, renderSize, type PdfStore, type RenderedPage } from '$lib/table-render';
	import { wikiHref } from '$lib/wiki/links';
	import { blockKey, isBlockKind, type Block, type LinkAs, type TableSummary } from '$lib/tables';
	import { offerTable } from '$lib/site-chat.svelte';
	import { VoiceNotes, type VoiceDrawer } from '$lib/voice-session.svelte';
	import { Call } from '$lib/call.svelte';
	import { callIce, callInvite, callRoom } from '$lib/call-client';
	import { CallVoices, inTurn } from '$lib/call-voices.svelte';
	import CallDock from '$lib/components/call/CallDock.svelte';
	import { here, yields } from '$lib/here.svelte';
	import { browserSource, voiceLogger, voiceRefiner, voiceThread, voiceWords, workerSource } from '$lib/voice-source';
	import type { TablePostAs } from '$lib/table-post';
	import type { TableItem, TableOp, TableOpEvent, TableOpResult } from '$lib/table-agent';

	let { data }: { data: PageData } = $props();
	// The layout gives each table its own page; saves keep to the table this page opened,
	// even one that lands as the page goes.
	const id = untrack(() => data.id);

	let session = $state<TablesSession | null>(null);
	// The owner's Add menu also finds private Are.na blocks and Raindrop bookmarks.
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
	// The week's feed: the site's posts, and for Casey what was saved to Are.na, Raindrop and Readwise.
	const recent = $derived(recentFeed({ saves: session?.mode === 'owner' }));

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
	let pickerTab = $state<'page' | 'similar' | 'recent' | 'site'>();
	let prefer = $state<'page' | 'similar'>();
	let listed: { blocks: Block[]; busy: boolean } = { blocks: [], busy: false };

	/** Adds from the picker, beside the block it was opened for. A voice note's additions leave the selection where it is. */
	function addListed(blocks: Block[], select = true, from?: string[], as?: LinkAs) {
		api?.addBlocks(blocks, undefined, { near: source, select, ...(from?.length ? { linkFrom: from, linkAs: as } : {}), ...(blocks.length > 1 ? { columns: Math.min(blocks.length, 4) } : {}) });
		hold();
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
	/** The selection's tags are being edited, where its bar stands. */
	let tagging = $state(false);
	let renaming = $state(false);
	let renameAnchor = $state<HTMLElement | null>(null);
	let status = $state<'saved' | 'unsaved' | 'saving' | 'failed'>('saved');

	/** A guest on the call, changing the table with everyone else. */
	let guest = $state(false);
	const editable = $derived(!!session && (session.mode !== 'visitor' || guest));
	/** Changing the table without being its owner: a pass from the Claude connector, or a guest on a call. */
	const limited = $derived(session?.mode === 'pass' || guest);
	const listHref = $derived(session?.mode === 'demo' ? '/tables/?owner=demo' : '/tables/');
	/** A draft post being made from the table, or why it couldn't be. */
	let posting = $state(false);
	let postError = $state('');
	/** Saving is mentioned only while it is under way or has failed. */
	const statusText = $derived(!editable ? undefined : posting ? 'Making the post…' : postError ? postError : status === 'failed' ? 'Couldn’t save' : status === 'saving' || status === 'unsaved' ? 'Saving…' : undefined);

	/**
	 * A finished voice note block, asked of a model: corrected, and placed after the block it follows.
	 * Nothing to ask (the demo, a Worker with no model) answers null and the block stays as heard.
	 */
	const refineVoice = voiceRefiner(() => session?.csrf ?? '');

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
		room: callRoom(id),
		ice: callIce(id),
		storage: kept,
		// Someone new on the call is told whether what they say is being written down.
		reached: (person) => { if (call.role === 'owner') call.send({ type: 'listening', on: voice.listening }, person.id); }
	});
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
		return () => {
			stop();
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
	// The owner's known words come from the site, so they are the same on every device.
	$effect(() => { if (session?.mode === 'owner') void voice.syncWords(); });
	const logVoice = voiceLogger(() => session?.csrf ?? '');
	// Each voice note is kept as a chat: what was said, and what was made of it.
	const keepVoice = voiceThread(() => session?.csrf ?? '', () => (session?.mode === 'owner' && data.chat?.viewer?.owner ? { id, name } : undefined));
	const voice: VoiceNotes = new VoiceNotes({ drawer: () => (editable ? drawer : undefined), canvas: () => api?.voice, sources: () => [workerSource(undefined, () => voice.words, () => (call.joined ? call.stream : undefined)), browserSource()], refine: refineVoice, turn, log: (entry) => { logVoice(entry); keepVoice(entry); }, wordsStore: voiceWords(() => session?.csrf ?? ''), storage: typeof localStorage === 'undefined' ? undefined : localStorage });
	// Everyone else on the call is written down too, each by a voice note of their own.
	const callVoices = new CallVoices({ call, voice, canvas: () => api?.voice, refine: refineVoice, log: (entry) => { logVoice(entry); if (entry.kind === 'passage') keepVoice(entry); }, turn, storage: kept });
	$effect(() => callVoices.sync());
	$effect(() => {
		const on = voice.listening;
		if (call.joined && call.role === 'owner') untrack(() => call.send({ type: 'listening', on }));
	});

	// Casey's chat (SiteChat, in the root layout) follows them here: this page offers it the
	// table, the table's own thread for when no chat is going, and the changes the assistant asks for.
	$effect(() => {
		if (!data.chat?.viewer?.owner) return;
		// What's selected goes with each message, so “these” means the cards Casey is pointing at.
		return offerTable({ table: id, thread: data.chat.snapshot.thread.id, ontableop: tableOp, get selection() { return view.selection; }, deselect: () => api?.deselect() });
	});

	// Whoever can change the table may edit the tags of its blocks (posts, Raindrop, Readwise). They are read when asked for.
	const canTag = $derived(editable && !!session && !limited);
	$effect(() => {
		if (canTag && session) enableTags(session);
	});
	/** Which things with tags are selected: Tags is offered for them, and its editor closes when they change. */
	const tagSelection = $derived(view.taggable.filter((block) => block.selected).map((block) => block.id).sort().join('\n'));
	$effect(() => {
		void tagSelection;
		tagging = false;
	});

	/**
	 * “Tag these as X” from the chat: the blocks it names (ids, what a frame holds, or every block with
	 * tags), read, and any change staged in the tag editor, opened over those blocks, for Casey to save. Nothing is saved from here.
	 */
	async function tagOp(op: Extract<TableOp, { op: 'tag' }>): Promise<TableOpResult> {
		const { items } = (await api!.perform({ op: 'read' })) as { items: TableItem[] };
		const strip = (value: string) => value.replace(/^shape:/, '');
		let wanted: Set<string> | undefined;
		if (op.inside) {
			const name = op.inside.trim().toLowerCase();
			const frame = items.find((item) => item.type === 'frame' && (item.id === strip(op.inside!) || item.text?.trim().toLowerCase() === name));
			if (!frame) return { ok: false, error: `No frame is called “${op.inside}”. Give a frame’s id or name.` };
			wanted = new Set([frame.id]);
		} else if (op.ids?.length) wanted = new Set(op.ids.map(strip));
		// A frame or group named stands for everything it holds.
		for (let grew = !!wanted; grew && wanted; ) {
			grew = false;
			for (const item of items) if (item.parent && wanted.has(item.parent) && !wanted.has(item.id)) grew = !!wanted.add(item.id);
		}
		const blocks = view.taggable.filter((block) => !wanted || wanted.has(block.id));
		if (!blocks.length) return { ok: false, error: wanted ? 'None of those have tags: only posts from this site, Raindrop bookmarks and Readwise items do.' : 'Nothing on this table has tags: only posts from this site, Raindrop bookmarks and Readwise items do.' };
		const refs = [...new Set(blocks.map((block) => block.ref))];
		await loadTags(refs);
		const changing = !!(op.add?.length || op.remove?.length);
		if (changing) {
			// The editor shows the selection's tags: those blocks are selected first, and it opens once the table says so.
			const wantedKey = blocks.map((block) => block.id).sort().join('\n');
			await api!.perform({ op: 'select', ids: blocks.map((block) => block.id), zoom: false });
			for (let waited = 0; tagSelection !== wantedKey && waited < 1500; waited += 50) await new Promise((resolve) => setTimeout(resolve, 50));
			await tick();
			stage(refs, { add: op.add, remove: op.remove }, Object.fromEntries(blocks.map((block) => [block.ref, block.title])));
			tagging = true;
		}
		const unread = refs.filter((ref) => !tagStore.known[ref] || tagStore.known[ref].error).length;
		return {
			ok: true,
			result: {
				blocks: blocks.length,
				...(changing ? { staged: refs.filter((ref) => tagStore.staged[ref]).length, note: 'Staged, not saved. The tag editor is open on those blocks with the changes; Casey presses Save there.' } : {}),
				tags: blocks.slice(0, 40).map((block) => ({ id: block.id, title: block.title.slice(0, 60), [changing ? 'tags_after' : 'tags']: tagsAfter(block.ref) })),
				...(blocks.length > 40 ? { more: blocks.length - 40 } : {}),
				...(unread ? { unread: `${unread} couldn’t be read just now; their changes are staged all the same.` } : {})
			}
		};
	}

	/** What the assistant asked of the table, done here so it animates, saves and undoes like Casey's own edits. */
	/**
	 * Where a PDF's page pictures are kept: Casey's go to the site's bucket, so each page is drawn once
	 * and anyone who sees the table gets it; the demo keeps smaller ones in the table itself.
	 */
	function pdfStore(address: string): PdfStore {
		if (session?.mode !== 'owner') {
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
		if (history) return { ok: false, error: 'Casey is looking through the table’s history; it can be changed once that is closed.' };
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
				return tagOp(op);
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

	onMount(() => watchKeyboardGhost());

	onMount(() => {
		// A clipping's words are chosen again from its page's paragraphs, read as the Add menu reads a page.
		useClipContext((block) => pagePieces(block, wikiHref).then((pieces) => pieces.filter((piece) => piece.kind === 'quote' && piece.excerpt).map((piece) => piece.excerpt!)));
		void (async () => {
			const found = await tablesSession();
			// Opened from the Claude connector with a pass to change this table: it saves, but isn't the owner.
			session = found.mode === 'visitor' && data.pass?.edit && data.pass.csrf ? { mode: 'pass', csrf: data.pass.csrf } : found;
			void listTables(session).then((list) => (tables = list));
			if (!data.table) {
				const local = session.mode === 'demo' ? readDemoTable(id) : null;
				if (!local) {
					missing = true;
					return;
				}
				name = local.name;
				published = local.published !== false;
				document = local.document;
				seed = local.seed;
			}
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

		const warn = (event: BeforeUnloadEvent) => {
			if (status === 'unsaved' || status === 'saving') event.preventDefault();
		};
		window.addEventListener('beforeunload', warn);
		// A table left still untitled is named from what is on it, once what's waiting has been saved.
		// (A tab that closes before this is heard is caught by the site's own pass a few minutes later.)
		const nameIfLeft = () => {
			if (session && !view.empty) nameOnLeave(session, { id, name });
		};
		const leaving = () => void flush().then(nameIfLeft);
		window.addEventListener('pagehide', leaving);
		return () => {
			window.removeEventListener('beforeunload', warn);
			window.removeEventListener('pagehide', leaving);
			voice.stop();
			callVoices.stop();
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
		postError = '';
		status = 'unsaved';
		clearTimeout(timer);
		timer = setTimeout(flush, 1200);
	}

	async function flush() {
		clearTimeout(timer);
		if (!session || pending === undefined) return;
		await saving;
		if (pending === undefined) return;
		const next = pending;
		pending = undefined;
		status = 'saving';
		const keep = keepReplaced;
		keepReplaced = false;
		saving = saveTable(session, id, { document: next(), ...(keep ? { keep } : {}) })
			.then((saved) => {
				// The site may have named the table while it sat open.
				if (isUntitled({ name }) && !isUntitled(saved)) name = saved.name;
				if (pending === undefined) status = 'saved';
			})
			.catch((error) => {
				console.error(error);
				pending ??= next;
				keepReplaced ||= keep;
				status = 'failed';
			});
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
		tagging = false;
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
		// With the sidebar open, Add with something else selected turns the sidebar to that.
		const selected = api?.selectedThings() ?? [];
		const turned = pinned && adding && selected.length > 0 && selected.map(likeKey).join('\n') !== like.map(likeKey).join('\n');
		source = view.selected;
		like = selected;
		likeIds = api?.selectedIds() ?? [];
		sourceIds = source ? likeIds.slice(0, 1) : [];
		prefer = undefined;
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

	/** A whole-page screenshot can be taken of the block selected on its own, by Casey: it runs a browser and keeps a file. */
	const canShoot = $derived(session?.mode === 'owner' && canRender(view.selected));
	let shooting = $state(false);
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
			const { left } = await renderBlock(done, { ...item, url: item.url }, askRender, draw, pages);
			if (left) postError = `Its first ${PDF_PAGES_ALL} pages are on the table; ${left} more aren’t.`;
		} catch (error) {
			postError = String((error as Error)?.message ?? error).slice(0, 160);
		} finally {
			// The picture is selected where it was set down: the picker stays on the page it is of.
			hold();
			shooting = false;
		}
	}

	/** What the selection's bar and the right-click menu ask of the selection: its tags open here, the rest is the canvas's. */
	function selectionAction(action: SelectionAction) {
		if (action === 'tags') tagging = canTag && !!tagSelection;
		else api?.selectionAction(action);
	}

	const selectionArrange = $derived(view.arrange ? { ...view.arrange, tags: canTag && !!tagSelection } : undefined);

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

	/** A new draft post with the table in it, framed live or as a picture of how it looks now; then on to the composer. */
	async function post(as: TablePostAs) {
		if (!session || !api || posting) return;
		posting = true;
		postError = '';
		try {
			// The post shows the table as saved, so what's waiting goes first.
			await flush();
			const picture = as === 'picture' ? await api.picture() : undefined;
			if (as === 'picture' && !picture) throw new Error('There’s nothing on the table to picture yet.');
			location.assign(await postTable(session, id, picture ?? undefined));
		} catch (error) {
			postError = String((error as Error)?.message ?? error).slice(0, 160);
			posting = false;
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
	<title>{name ? `${name} - ` : ''}Tables - Casey Gollan</title>
	<meta name="description" content={name ? `${name}, a table by Casey Gollan` : 'A table by Casey Gollan'} />
	<meta property="og:title" content="{name || 'Table'} - Casey Gollan" />
	<meta property="og:type" content="website" />
</svelte:head>

<svelte:window {onkeydown} />

<Nav currentPage="tables" />

{#snippet tagPanel()}
	<SelectionTags taggable={view.taggable} onclose={() => (tagging = false)} />
{/snippet}

{#snippet documentMenu()}
	{#if editable && session && !guest}
		<TableDocumentMenu
			{published}
			onpublish={limited ? undefined : publish}
			onpost={session.mode === 'owner' ? post : undefined}
			{posting}
			onhistory={limited ? undefined : () => (history ? closeHistory() : void openHistory())}
			status={statusText}
		/>
	{/if}
{/snippet}

<PageHeader trail={[{ ...TABLES_CRUMB, href: listHref }, nameSegment]} title={name || 'Table'} pinned={documentMenu} />

<!-- Casey's docked chat takes the right side or, folded on a phone, the bottom: the canvas ends beside or above it (see .stage). -->
<main class="stage" class:with-sidebar={working && adding && pinned}>
	{#if !session && !missing}
		<!-- Sent with the page, so the table's outline is there from the first paint. -->
		<TableWireframe {document} />
	{/if}
	{#if missing}
		<p class="missing">There’s no table at this address. <a href={listHref}>See all tables</a>.</p>
	{:else if session}
		{#key guest}
			<TableCanvas {document} {editable} following={following ? here.cursors[following]?.color : undefined} keeper={session?.mode === 'owner' ? session.csrf : undefined} {onchange} {onready} onmenu={(point) => { if (!history) void contextMenu?.openAt(point); }} />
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
					media: true,
					voice: !limited ? { status: voice.status, correct: voice.correct, arrange: voice.arrange, commands: voice.commands } : undefined,
					published: limited ? undefined : published,
					post: session.mode === 'owner',
					history: !limited
				}}
				ontool={(tool, geo) => api?.setTool(tool as TableTool, geo)}
				onmedia={(files) => void api?.addMedia(files)}
				onlayout={layout}
				onautolayout={(value) => api?.setAutoLayout(value)}
				onmindmap={(on) => api?.setMindMap(on)}
				onmindmapkeys={() => (mindKeys = !mindKeys)}
				onadd={add}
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
				onvoice={voice.toggle}
				onvoicechoice={(choice, on) => (voice[choice] = on)}
				onpost={post}
				onpublish={publish}
				onhistory={() => void openHistory()}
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
		{:else}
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
			onadd={add}
			panel={tagging ? tagPanel : undefined}
			onscreenshot={canShoot ? (pages) => void screenshot(pages) : undefined}
			pdf={isPdf(view.selected)}
			{shooting}
			progress={drawing ?? undefined}
			onstop={() => { if (drawing) drawing.stop = true; }}
			onselection={selectionAction}
			arrange={selectionArrange}
			{selectionBox}
			voice={editable && !limited ? { status: voice.status, level: voice.level, notice: voice.notice, correct: voice.correct, arrange: voice.arrange, autoLayout: layoutLabel(view.autoLayout), commands: voice.commands, did: voice.did, thinking: voice.thinking > 0, usage: voice.usageView, words: voice.words, shape: voice.shape, guests: call.joined && callAs === 'owner' ? { commands: callVoices.guestCommands, set: (on: boolean) => (callVoices.guestCommands = on) } : undefined } : undefined}
			onvoice={voice.toggle}
			onvoicecorrect={(on) => (voice.correct = on)}
			onvoicearrange={(on) => (voice.arrange = on)}
			onvoicecommands={(on) => (voice.commands = on)}
			onvoicemeter={(on) => (voice.meter = on)}
			onvoiceshape={(shape) => (voice.shape = shape)}
			onvoicewords={(words) => (voice.words = words)}
		/>
		{/if}
		{#if working && bars !== 'none'}
			<div class="dock dock--keys"><MindMapHelp active={view.mindMap} bind:open={mindKeys} /></div>
		{/if}
		{#if working && adding}
			<!-- One picker in two places: a menu over the table, or a sidebar the table makes room for. It keeps what it was showing when it moves. -->
			<div class={pinned ? 'sidebar' : 'dock dock--picker'} data-covers={pinned ? undefined : 'top-right'}>
				<BlockPicker
					bind:this={picker}
					search={session.mode === 'owner' ? ownerSearch : searchBlocks}
					owner={session.mode === 'owner'}
					placed={view.placed}
					{source}
					{like}
					linkFrom={likeIds}
					sourceFrom={sourceIds}
					onaddlinked={(blocks, from, as) => addListed(blocks, true, from, as)}
					pieces={(block) => blockPieces(block, wikiHref)}
					onscreenshot={session.mode === 'owner' && canRender(source) && sourceIds.length === 1 ? (pages) => void screenshot(pages, sourceIds[0]) : undefined}
					pdf={isPdf(source)}
					{shooting}
					{recent}
					similar={session.mode === 'owner' ? ownerSimilar : undefined}
					{pinned}
					onpin={pin}
					{prefer}
					bind:tab={pickerTab}
					numbered={voice.listening && voice.commands}
					onlisted={(blocks, busy) => (listed = { blocks, busy })}
					onadd={(blocks) => addListed(blocks)}
					ongoto={goTo}
					onclose={() => showAdding(false)}
				/>
			</div>
		{/if}
		{#if callAs && call.status !== 'closed'}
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
					notice={call.notice}
					onjoin={(as) => void call.join({ name: callAs === 'owner' ? 'Casey' : as })}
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
	.dock--call {
		top: calc(var(--nav-lane) + 2 * var(--nav-inset) + var(--floating-bar-height));
		right: var(--nav-inset);
		max-width: calc(100% - 2 * var(--nav-inset));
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

	/* Casey's docked chat (SiteChat): a sidebar the canvas makes room for, or a sheet it ends above.
	   Opening and folding the sheet only covers the canvas, so the camera stays put. */
	@media (min-width: 900px) {
		:global(html[data-chat-dock='side']) .stage {
			right: calc(var(--chat-dock-width) + 2 * var(--nav-inset));
		}

		/* Both open: the sidebar stands beside the chat, and the canvas ends beside the sidebar. */
		:global(html[data-chat-dock='side']) .stage.with-sidebar {
			right: calc(var(--chat-dock-width) + var(--block-picker-width) + 3 * var(--nav-inset));
		}
	}

	:global(html[data-chat-dock='sheet']) .stage {
		bottom: calc(var(--chat-sheet-rest, 0px) - var(--keyboard-ghost, 0px));
	}

	.missing {
		padding: calc(var(--nav-lane) + var(--space-6)) var(--space-5);
		text-align: center;
	}

	.missing a {
		color: inherit;
	}
</style>
