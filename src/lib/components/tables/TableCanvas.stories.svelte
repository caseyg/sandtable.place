<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import { blocks, blueskyRepost, clippingParagraphs, clippingPictures, mastodonLike } from '$lib/storybook/fixtures';
	import { useClipContext, useClippingPictures } from '$lib/table-clipping';
	import TableCanvas from './TableCanvas.svelte';
	import TableControls from './TableControls.svelte';
	import NewChannelDialog from './NewChannelDialog.svelte';
	import MindMapHelp from './MindMapHelp.svelte';
	import { layoutOp } from '$lib/table-menus';
	import type { TableApi, TableState, TableTool } from './canvas/TableEditor';
	import { VoiceNotes } from '$lib/voice-session.svelte';
	import type { VoiceSource } from '$lib/voice-source';
	import { CallVoices, inTurn } from '$lib/call-voices.svelte';
	import { TranscriptKeeper } from '$lib/transcript-keeper.svelte';
	import type { TranscriptView } from './canvas/transcriptBlocks';
	import TranscriptPanel from './TranscriptPanel.svelte';
	import CallDock from '../call/CallDock.svelte';
	import { untrack } from 'svelte';
	import { COMMANDS, CONVERT, DRAWER, LECTURE, LECTURE_NOTES, LONG_SENTENCES, MEETING, CALL_NOTES, MINDMAP, STEER, RAMBLE, RAMBLE_MAP, SHAPES, scriptedRefine, scriptedSource, scriptedTurns, silentSource } from '$lib/storybook/voice';
	import BlockPicker from './BlockPicker.svelte';
	import Button from '../ui/Button.svelte';
	import type { Block } from '$lib/tables';
	import type { LikeThing } from '$lib/table-feed';
	import { addressesToCheck, sendMenu, type SendDestination } from '$lib/table-send';
	import { LiveFill } from '$lib/live-fill';
	import type { LiveProgress, LiveStage } from '$lib/live-progress';
	import { joinsFor, linkedWith, linksForSelection, type LinkLine } from '$lib/page-links';
	import TableSelectionBar from './TableSelectionBar.svelte';
	import Toast from '../ui/Toast.svelte';
	import { PLANNING_CALL, scriptedPart, scriptedReorganize, scriptedSort } from '$lib/storybook/reorganize';
	import { reorganizeEach, sortParts, type Revise } from '$lib/reorganize';
	import ReorganizeReview from './ReorganizeReview.svelte';

	const { Story } = defineMeta({ title: 'Tables/TableCanvas', component: TableCanvas, tags: ['!autodocs'] });
	const sample = Object.values(blocks);
</script>

<script lang="ts">
	let api: TableApi | undefined = $state();
	let view: TableState = $state({ tool: 'select', mindMap: false, canUndo: false, canRedo: false, empty: true, placed: [], selection: [], taggable: [] });

	function onready(ready: TableApi) {
		api = ready;
		ready.subscribe((state) => (view = state));
		ready.addBlocks(sample, undefined, { columns: 4, select: false });
		ready.zoomToFit();
	}

	// A voice note that "hears" a script, corrected and placed by a stand-in for the model.
	const voice = new VoiceNotes({ canvas: () => api?.voice, sources: () => [scriptedSource()], refine: scriptedRefine });
	// On a call: Casey's voice note, and a guest's beside it, each heard apart and written down in turn.
	const turn = inTurn();
	// The call's own block keeps what everyone says, while the notes are made as usual.
	const callRecord = new TranscriptKeeper({ canvas: () => api?.transcript, table: 'story' });
	let recording = $state(false);
	const hosting = new VoiceNotes({ canvas: () => api?.voice, sources: () => [scriptedSource(['so the workshop is in march', 'we need a room for thirty people'], 110)], refine: scriptedRefine, turn, log: (entry) => console.debug('voice log', JSON.stringify(entry)), record: () => callRecord.callSink(), name: () => 'Casey' });
	const guests = new CallVoices({
		call: { joined: true, role: 'owner', people: [{ id: 'robin', name: 'Robin', role: 'guest', audio: true, video: false, state: 'connected', stream: {} as MediaStream }] },
		voice: hosting,
		canvas: () => api?.voice,
		refine: scriptedRefine,
		turn,
		source: () => scriptedSource(['i can ask the library about their big room', 'and i will bring the projector'], 140),
		log: (entry) => console.debug('voice log', JSON.stringify(entry)),
		record: () => callRecord.callSink()
	});
	$effect(() => guests.sync());
	$effect(() => {
		if (!recording) return;
		const writing = hosting.listening;
		untrack(() => callRecord.sync({ call: true, people: ['Casey', 'Robin'], writing }));
	});
	function oncallready(ready: TableApi) {
		onvoiceready(ready);
		recording = true;
	}
	// A lecture playing in a browser tab, shared onto the call: written down as "Tab sound" beside Casey's own words.
	const lectureRecord = new TranscriptKeeper({ canvas: () => api?.transcript, table: 'story' });
	let lecturing = $state(false);
	const lectureHost = new VoiceNotes({ canvas: () => api?.voice, sources: () => [scriptedSource(['this part matters for the workshop', 'we could borrow the library room', 'ask them about thursdays'], 260)], refine: scriptedRefine, turn, record: () => lectureRecord.callSink(), name: () => 'Casey' });
	const lecture = new CallVoices({
		call: { joined: true, role: 'owner', people: [] },
		voice: lectureHost,
		canvas: () => api?.voice,
		refine: scriptedRefine,
		turn,
		source: () => scriptedSource(['today we look at how cities share their public rooms', 'libraries lend space as well as books', 'a room booked once a week builds a habit'], 120),
		record: () => lectureRecord.callSink(),
		extra: () => [{ id: 'shared-sound', name: 'Tab sound', role: 'viewer', audio: true, video: false, state: 'connected', stream: {} as MediaStream }]
	});
	$effect(() => lecture.sync());
	$effect(() => {
		if (!lecturing) return;
		const writing = lectureHost.listening;
		untrack(() => lectureRecord.sync({ call: true, people: ['Casey', 'Tab sound'], writing }));
	});
	function onlectureready(ready: TableApi) {
		onvoiceready(ready);
		lecturing = true;
	}
	// A lecture in a tab, on a table in mind map mode: notes on its points, not a block for each of the lecturer's pauses.
		const notesHost = new VoiceNotes({ canvas: () => api?.voice, sources: () => [silentSource()], refine: scriptedRefine, turn, name: () => 'Casey' });
	notesHost.arrange = true;
	const lectureNotes = new CallVoices({
		call: { joined: true, role: 'owner', people: [] },
		voice: notesHost,
		canvas: () => api?.voice,
		refine: scriptedRefine,
		turn,
		source: () => scriptedSource(LECTURE_NOTES, 70),
		extra: () => [{ id: 'shared-sound', name: 'Tab sound', role: 'viewer', audio: true, video: false, state: 'connected', stream: {} as MediaStream }]
	});
	$effect(() => lectureNotes.sync());
	// A meeting heard from a tab, on a mind map: each subject a tree of its own, and the talk going back up to one it left.
	const meetingHost = new VoiceNotes({ canvas: () => api?.voice, sources: () => [silentSource()], refine: scriptedRefine, turn, name: () => 'Casey' });
	meetingHost.arrange = true;
	const meetingNotes = new CallVoices({
		call: { joined: true, role: 'owner', people: [] },
		voice: meetingHost,
		canvas: () => api?.voice,
		refine: scriptedRefine,
		turn,
		source: () => scriptedSource(MEETING, 40),
		extra: () => (meetingHost.listening ? [{ id: 'shared-sound', name: 'Tab sound', role: 'viewer', audio: true, video: false, state: 'connected', stream: {} as MediaStream }] : [])
	});
	$effect(() => meetingNotes.sync());
	// The 11:43 call, with its sound shared: a call's block beside the map, and the map looked back over as it grows.
	const callHost = new VoiceNotes({ canvas: () => api?.voice, sources: () => [silentSource()], refine: scriptedRefine, turn, name: () => 'Casey' });
	callHost.arrange = true;
	const callNotes = new CallVoices({
		call: { joined: true, role: 'owner', people: [] },
		voice: callHost,
		canvas: () => api?.voice,
		refine: scriptedRefine,
		turn,
		source: () => scriptedSource(CALL_NOTES.map((one) => one.said), 40),
		extra: () => (callHost.listening ? [{ id: 'shared-sound', name: 'Tab sound', role: 'viewer', audio: true, video: false, state: 'connected', stream: {} as MediaStream }] : [])
	});
	$effect(() => callNotes.sync());
	/**
	 * Reorganize: notes on a planning call, mapped as they were said, all selected; ⋯ → Reorganize
	 * sets them out again with the outline the model answered, and Undo puts them back.
	 */
	let reorganizeSaid = $state<{ text: string; undo?: boolean }>();
	async function onreorganizeready(ready: TableApi) {
		api = ready;
		ready.subscribe((state) => (view = state));
		ready.setMindMap(true);
		await ready.addMarkdown(PLANNING_CALL, { x: 0, y: 0 });
		ready.zoomToFit();
	}
	async function reorganizeStory() {
		const request = api?.readSection();
		if (!api || !request) return;
		reorganizeSaid = { text: `Reorganizing ${request.notes.length} notes…` };
		const answer = await scriptedReorganize(request);
		const made = api.applySection(request, answer.lines) ?? [];
		reorganizeSaid = { text: `Reorganized ${request.notes.length} notes${made.length ? `, with ${made.length} new heading${made.length === 1 ? '' : 's'}` : ''}.`, undo: true };
		setTimeout(() => api?.zoomToFit(), 400);
	}

	/**
	 * The whole table in parts, reviewed as the page does it: its trees sorted by subject and shown,
	 * to carry on, undo, or say what to change (asked again); then each subject in turn, as it
	 * lands, and a last look to keep or undo.
	 */
	let review = $state<{ text: string; busy?: boolean; primary?: string; onprimary?: () => void; onundo?: () => void; onfeedback?: (said: string) => void }>();
	async function reorganizeTableStory(revise?: Revise) {
		const request = api?.readSection({ all: true });
		const canvas = api;
		if (!canvas || !request) return;
		const count = request.notes.length;
		let mark: string | undefined;
		const fit = () => setTimeout(() => canvas.zoomToFit(), 400);
		const progress = ({ stage, done, parts, subjects }: { stage: string; done: number; parts: number; subjects: number }) =>
			(review = { text: stage === 'sorting' ? `${revise ? `Asking again: “${revise.feedback}”. ` : ''}Reorganizing ${count} notes: sorting them by subject…` : `Reorganizing ${count} notes in ${subjects} subjects: ${done} of ${parts} done…`, busy: true });
		const sorted = await sortParts(request, {
			sort: (trees, signal) => scriptedSort(trees, signal, revise),
			apply: (part, lines) => { mark ??= canvas.mark('reorganize'); fit(); return canvas.applySection(part, lines, { mark: false }); },
			progress
		});
		const start = mark!;
		review = {
			text: `Sorted ${count} notes into ${sorted.subjects} subjects. Next, each subject is reorganized inside.`,
			primary: 'Continue',
			onundo: () => { canvas.revertTo(start); review = undefined; fit(); },
			onfeedback: (said) => { canvas.revertTo(start); void reorganizeTableStory({ feedback: said, previous: sorted.groups }); },
			onprimary: async () => {
				const result = await reorganizeEach(sorted.tops, {
					sort: scriptedSort,
					ask: scriptedPart(request),
					apply: (part, lines) => { fit(); return canvas.applySection(part, lines, { mark: false }); },
					read: (id) => canvas.readTree(id),
					progress
				});
				review = { text: `Reorganized ${count} notes in ${result.subjects} subjects. Keep it?`, primary: 'Keep', onprimary: () => (review = undefined), onundo: () => { canvas.revertTo(start); review = undefined; fit(); } };
			}
		};
	}

	async function oncallnotesready(ready: TableApi) {
		onvoicemindmap(ready);
		await callHost.start();
	}
	async function onmeetingready(ready: TableApi) {
		onvoicemindmap(ready);
		await meetingHost.start();
	}
	// Taking notes on a lecture: Casey's own notes, with one of them selected, while the lecture's sound maps itself beside them.
	const notingHost = new VoiceNotes({ canvas: () => api?.voice, sources: () => [silentSource()], refine: scriptedRefine, turn, name: () => 'Casey', log: (entry) => console.debug('voice log', JSON.stringify(entry)) });
	const noting = new CallVoices({
		call: { joined: true, role: 'owner', people: [] },
		voice: notingHost,
		canvas: () => api?.voice,
		refine: scriptedRefine,
		turn,
		source: () => scriptedSource(LECTURE, 140),
		log: (entry) => console.debug('voice log', JSON.stringify(entry)),
		extra: () => (notingHost.listening ? [{ id: 'shared-sound', name: 'Tab sound', role: 'viewer', audio: true, video: false, state: 'connected', stream: {} as MediaStream }] : [])
	});
	$effect(() => noting.sync());
	async function onnotingready(ready: TableApi) {
		onvoiceready(ready);
		ready.setMindMap(true);
		const mine = await ready.addMarkdown('# My notes\n- Ask the library about Thursdays\n- Where does the money come from?', { x: 0, y: 0 });
		await ready.perform({ op: 'select', ids: [mine[1]], zoom: false });
		await notingHost.start();
	}
	// Joining a call with the microphone on: it is written down straight away, in the call's block only, with no notes made of it.
	const joinRecord = new TranscriptKeeper({ canvas: () => api?.transcript, table: 'story' });
	let joined = $state(false);
	const joinHost = new VoiceNotes({ canvas: () => api?.voice, sources: () => [scriptedSource(['okay we are recording now', 'first the budget for the spring', 'then who books the room'], 260)], refine: scriptedRefine, turn, record: () => joinRecord.callSink(), name: () => 'Casey Gollan' });
	$effect(() => {
		if (!joined) return;
		const writing = joinHost.listening;
		untrack(() => joinRecord.sync({ call: true, people: ['Casey Gollan'], writing }));
	});
	function onjoinready(ready: TableApi) {
		onvoiceready(ready);
		joined = true;
		joinHost.forCall = true;
		void joinHost.start();
	}
	// The same, with requests among the thoughts: an arrow, an edit, a shape and a colour, asked for aloud.
	const commanding = new VoiceNotes({ canvas: () => api?.voice, sources: () => [scriptedSource(COMMANDS)], refine: scriptedRefine });
	// A ramble, as Todoist's Ramble takes one: several things at once, some taken back, ended by saying so.
	const rambling = new VoiceNotes({ canvas: () => api?.voice, sources: () => [scriptedSource(RAMBLE)], refine: scriptedRefine, log: (entry) => console.debug('voice log', JSON.stringify(entry)) });
	const mapping = new VoiceNotes({ canvas: () => api?.voice, sources: () => [scriptedSource(MINDMAP)], refine: scriptedRefine, log: (entry) => console.debug('voice log', JSON.stringify(entry)) });
	mapping.arrange = true;
	// Steering the map aloud: "right", "go deeper", "left", "new topic", with the ring and the place for the next note showing.
	const steering = new VoiceNotes({ canvas: () => api?.voice, sources: () => [scriptedSource(STEER, 160)], refine: scriptedRefine, log: (entry) => console.debug('voice log', JSON.stringify(entry)) });
	steering.arrange = true;
	// A ramble with the layout on: short branches under their topics.
	const rambleMap = new VoiceNotes({ canvas: () => api?.voice, sources: () => [scriptedSource(RAMBLE_MAP)], refine: scriptedRefine, log: (entry) => console.debug('voice log', JSON.stringify(entry)) });
	rambleMap.arrange = true;
	// Thinking aloud without pausing: one long turn, let go a few sentences at a time.
	const oneBreath = new VoiceNotes({ canvas: () => api?.voice, sources: () => [scriptedTurns()], refine: scriptedRefine, log: (entry) => console.debug('voice log', JSON.stringify(entry)) });
	oneBreath.arrange = true;
	// A talk heard through the computer's sound while the owner's own voice note listens, quiet, with a node picked:
	// its long sentences go a few at a time, each written where the next note goes, under the picked node.
	const quiet: VoiceSource = { name: 'script', start: async () => () => {} };
	const owner = new VoiceNotes({ canvas: () => api?.voice, sources: () => [quiet], refine: scriptedRefine });
	const computerSound = new VoiceNotes({ canvas: () => api?.voice, sources: () => [scriptedTurns([LONG_SENTENCES], 140)], refine: async (request) => (await new Promise((resolve) => setTimeout(resolve, 2500)), scriptedRefine(request)), speaker: { name: 'Computer sound' } });
	owner.arrange = computerSound.arrange = true;
	function startTalk() {
		owner.toggle();
		computerSound.toggle();
	}
	function ontalkready(ready: TableApi) {
		onvoicemindmap(ready);
		const id = ready.voice.write(undefined, 'Student work as data', undefined);
		ready.voice.show([id], false);
	}
	// Lists said with cleanup off: no model maps them, and each still becomes its parts.
	const listsAloud = new VoiceNotes({ canvas: () => api?.voice, sources: () => [scriptedSource(['groceries for the week', 'apples, bananas, pears, oranges', 'one, two, three, four'])], refine: scriptedRefine, log: (entry) => console.debug('voice log', JSON.stringify(entry)) });
	listsAloud.arrange = true;
	listsAloud.correct = false;
	// What new notes are, changed aloud as the map grows.
	const shaping = new VoiceNotes({ canvas: () => api?.voice, sources: () => [scriptedSource(SHAPES)], refine: scriptedRefine, log: (entry) => console.debug('voice log', JSON.stringify(entry)) });
	shaping.arrange = true;
	// Shapes changed and steps taken back, aloud.
	const converting = new VoiceNotes({ canvas: () => api?.voice, sources: () => [scriptedSource(CONVERT)], refine: scriptedRefine, log: (entry) => console.debug('voice log', JSON.stringify(entry)) });
	converting.arrange = true;
	// Send to, and what isn't in your places: a few blocks, two of them already kept somewhere.
	const places: SendDestination[] = [
		{ source: 'arena', name: 'Are.na', places: [{ id: 'is-this-this-website', name: 'Is This This Website?' }, { id: 'tools-for-thought', name: 'Tools for thought' }] },
		{ source: 'raindrop', name: 'Raindrop', places: [{ id: '-1', name: 'Unsorted' }, { id: '12', name: 'Reading' }] },
		{ source: 'readwise', name: 'Readwise', places: [{ id: 'reader', name: 'Reader (Later)' }, { id: 'highlights', name: 'Readwise highlights' }] }
	];
	// Where the one selected page is kept already: a channel on Are.na, two collections on Raindrop.
	const kept = [
		{ source: 'arena', places: ['Is This This Website?'], open: 'https://www.are.na/block/1' },
		{ source: 'raindrop', places: ['Reading', 'Tools'], open: 'https://app.raindrop.io/my/12/item/1' }
	];
	let marking = $state(true);
	let naming = $state(false);
	let channelName = $state('');
	let missing = $state(new Set<string>());
	function onplacesready(ready: TableApi) {
		api = ready;
		ready.subscribe((state) => (view = state));
		const ids = ready.addBlocks([blocks.link, blocks.socialPost, { ...blocks.raindrop, ref: 'raindrop:4' }, blocks.wiki, blocks.arenaLink], undefined, { columns: 3, select: false });
		// Kept already: the Raindrop bookmark (it came from there) and the Are.na block.
		missing = new Set(addressesToCheck([blocks.link, blocks.socialPost, blocks.wiki], 'https://sandtable.place'));
		ready.markUnplaced(missing);
		ready.goTo(ids[0]);
		ready.zoomToFit();
	}
	// A call kept as one block: everyone's words in it by name, as the owner's page writes it.
	const transcripts = new TranscriptKeeper({ canvas: () => api?.transcript, table: 'story' });
	const transcribing = new VoiceNotes({ canvas: () => api?.voice, sources: () => [scriptedSource(['so the workshop is in march', 'we need a room for thirty people', 'let us decide by friday'], 110)], refine: scriptedRefine, turn, transcript: () => transcripts.sink(), name: () => 'Casey' });
	transcribing.shape = 'transcript';
	const transcribedGuests = new CallVoices({
		call: { joined: true, role: 'owner', people: [{ id: 'robin', name: 'Robin', role: 'guest', audio: true, video: false, state: 'connected', stream: {} as MediaStream }] },
		voice: transcribing,
		canvas: () => api?.voice,
		refine: scriptedRefine,
		turn,
		source: () => scriptedSource(['i can ask the library about their big room', 'and i will bring the projector'], 140),
		transcript: () => transcripts.sink()
	});
	let transcriptReady = $state(false);
	$effect(() => transcribedGuests.sync());
	$effect(() => {
		if (!transcriptReady) return;
		const writing = transcribing.listening && transcribing.shape === 'transcript';
		untrack(() => transcripts.sync({ call: true, people: ['Casey', 'Robin'], writing }));
	});
	let opened = $state<TranscriptView | undefined>();
	$effect(() => {
		const id = view.transcript;
		if (!api || !id) return;
		return api.watchTranscript(id, (next) => (opened = next));
	});
	function ontranscriptready(ready: TableApi) {
		onvoiceready(ready);
		transcriptReady = true;
	}
	function onvoiceready(ready: TableApi) {
		api = ready;
		ready.subscribe((state) => (view = state));
	}
	// The same, on a table in mind map mode, as new tables are.
	function onvoicemindmap(ready: TableApi) {
		onvoiceready(ready);
		ready.setMindMap(true);
	}

	// Live mode: Are.na saves set down the moment the copy has them, then filled in step by step.
	const liveSaves = [
		{ key: 'arena:53650614', at: 600, address: 'en.wikipedia.org/wiki/Mark_Weiser', title: 'Mark Weiser - Wikipedia', image: '/live/weiser.png' },
		{ key: 'arena:53651363', at: 4200, address: 'en.wikipedia.org/wiki/Ubiquitous_computing', title: 'Ubiquitous computing - Wikipedia', image: '/live/ubicomp.png' }
	];
	/** Seconds from being set down to each step, as a save with a picture and likeness on goes through them. */
	const liveSteps: [number, LiveStage][] = [[0, 'received'], [4.5, 'copying'], [5.5, 'extracting'], [6.5, 'embedding-text'], [8, 'embedding-image'], [10, 'done']];
	const liveBlock = (save: (typeof liveSaves)[number], filled: boolean): Block => (filled
		? { kind: 'arena', url: `https://www.are.na/block/${save.key.slice(6)}`, title: save.title, meta: 'Are.na · en.wikipedia.org · 2026-12-01', icon: '◼︎', image: save.image }
		: { kind: 'arena', url: `https://www.are.na/block/${save.key.slice(6)}`, title: save.address, meta: 'Are.na · 2026-12-01', icon: '◼︎' });
	function onliveready(ready: TableApi, before = false) {
		api = ready;
		ready.subscribe((state) => (view = state));
		const placed = new Map<string, number>();
		const fill = new LiveFill({
			canvas: () => api,
			fetcher: (async (input: RequestInfo | URL) => {
				const keys = decodeURIComponent(String(input).split('progress=')[1] ?? '').split(',');
				const items: LiveProgress[] = keys.flatMap((key) => {
					const save = liveSaves.find((one) => one.key === key);
					const since = placed.get(key);
					if (!save || since === undefined) return [];
					const seconds = (Date.now() - since) / 1000;
					const stage = liveSteps.filter(([at]) => seconds >= at).at(-1)![1];
					return [{ key, stage, block: liveBlock(save, stage !== 'received') }];
				});
				return Response.json({ items });
			}) as typeof fetch
		});
		let last: Block | undefined;
		for (const save of liveSaves) {
			setTimeout(() => {
				if (before) {
					// As it was: nothing until Are.na had finished and a later round had brought it in, then the whole block.
					const block = liveBlock(save, true);
					ready.addBlocks([block], undefined, { near: last, select: false });
					last = block;
					return;
				}
				const block = liveBlock(save, false);
				const [id] = ready.addBlocks([block], undefined, { near: last, select: false });
				last = block;
				placed.set(save.key, Date.now());
				fill.follow([{ id, key: save.key, block }]);
			}, before ? save.at + 12_000 : save.at);
		}
	}

	// The Add drawer by voice: "show similar items" and "get context" open it, and its lines are added by place or by name.
	let adding = $state(false);
	let like = $state<LikeThing[]>([]);
	let source = $state<Block>();
	let pickerTab = $state<'page' | 'similar' | 'recent' | 'site'>();
	let listed: { blocks: Block[]; busy: boolean } = { blocks: [], busy: false };
	const similar = async (): Promise<Block[]> => [blocks.arenaImage, blocks.arenaLink, blocks.raindrop, blocks.arenaText, blocks.note, blocks.article];
	const pieces = async (): Promise<Block[]> => [blocks.image, blocks.socialPost, blocks.quote];
	const asking = new VoiceNotes({
		canvas: () => api?.voice,
		sources: () => [scriptedSource(DRAWER, 110)],
		refine: scriptedRefine,
		log: (entry) => console.debug('voice log', JSON.stringify(entry)),
		drawer: () => ({
			show(list) {
				const selected = api?.selectedThings() ?? [];
				if (list === 'similar' ? !selected.length : !view.selected) return false;
				source = view.selected;
				like = selected;
				pickerTab = list === 'pieces' ? 'page' : 'similar';
				listed = { blocks: [], busy: true };
				adding = true;
				return true;
			},
			open: () => adding,
			async listed() {
				for (let waited = 0; adding && listed.busy && waited < 5000; waited += 100) await new Promise((resolve) => setTimeout(resolve, 100));
				return listed.blocks.map((block) => block.title);
			},
			loaded: () => (adding && !listed.busy ? listed.blocks.map((block) => block.title) : undefined),
			add(places) {
				const picked = places.map((at) => listed.blocks[at]).filter(Boolean);
				api?.addBlocks(picked, undefined, { near: source, select: false, columns: Math.min(picked.length, 4) });
				return picked.length;
			},
			close: () => (adding = false)
		})
	});
	// The Add menu opened on a selected block: the pieces of its page are joined to it as they are added.
	let pieceIds = $state<string[]>([]);
	function onpiecesready(ready: TableApi) {
		api = ready;
		ready.subscribe((state) => (view = state));
		ready.addBlocks([blocks.wiki]);
		source = blocks.wiki;
		pieceIds = ready.selectedIds();
	}

	// Three ways things are joined: a page the block links to, something like it, and two notes joined by hand.
	async function onlinesready(ready: TableApi) {
		api = ready;
		ready.subscribe((state) => (view = state));
		const [page] = ready.addBlocks([blocks.wiki], { x: 0, y: 0 }, { page: true, select: false });
		ready.addBlocks([blocks.arenaLink], { x: 420, y: -160 }, { page: true, select: false, linkFrom: [page.replace(/^shape:/, '')], linkAs: 'piece' });
		ready.addBlocks([blocks.raindrop], { x: 420, y: 200 }, { page: true, select: false, linkFrom: [page.replace(/^shape:/, '')], linkAs: 'alike' });
		const notes = (await ready.perform({ op: 'add_notes', notes: [{ text: 'Kettles' }, { text: 'Steam' }], at: { x: 0, y: 520 }, layout: 'row' })) as { added: string[] };
		await ready.perform({ op: 'connect', links: [{ from: notes.added[0], to: notes.added[1] }] });
		ready.zoomToFit();
	}

	// Live mode sets a page down beside what came in before it, and joins it to the pages on the table its text links to, or that link to it.
	const WIKI = 'https://en.wikipedia.org/wiki/';
	const wikiBlock = (name: string, excerpt: string): Block => ({ kind: 'raindrop', url: `${WIKI}${name}`, title: `${name.replaceAll('_', ' ')} - Wikipedia`, meta: 'Raindrop · en.wikipedia.org', icon: '💧', excerpt });
	const livePages = {
		weiser: wikiBlock('Mark_Weiser', 'Mark D. Weiser was an American computer scientist and chief technology officer at Xerox PARC. Weiser is widely considered to be the father of ubiquitous computing.'),
		kettle: { ...blocks.raindrop },
		calm: wikiBlock('Calm_technology', 'Calm technology or calm design is a type of information technology where the interaction between the technology and its user is designed to occur in the user’s periphery.')
	};
	// The links kept with each page's text, as reading the pages found them.
	const pageLinks: Record<string, string[]> = {
		[livePages.weiser.url]: [`${WIKI}Xerox_PARC`, `${WIKI}Ubiquitous_computing`, `${WIKI}Calm_technology`],
		[livePages.calm.url]: [`${WIKI}Information_technology`, `${WIKI}Mark_Weiser`, `${WIKI}John_Seely_Brown`, `${WIKI}Ubiquitous_computing`]
	};
	async function onlivelinksready(ready: TableApi) {
		api = ready;
		ready.subscribe((state) => (view = state));
		ready.addBlocks([livePages.weiser], { x: 0, y: 0 }, { page: true, select: false });
		ready.addBlocks([livePages.kettle], { x: 280, y: 420 }, { page: true, select: false });
		ready.zoomToFit();
		await new Promise((done) => setTimeout(done, 600));
		const [id] = ready.addBlocks([livePages.calm], { x: 640, y: 120 }, { page: true, select: false });
		const pages = ready.pagesOnTable();
		const page = pages.find((one) => one.id === id.replace(/^shape:/, ''))!;
		const others = pages.filter((one) => one !== page);
		const found = linkedWith({ url: page.url, links: pageLinks[page.url] }, others.map((other) => ({ url: other.url, links: pageLinks[other.url] })));
		ready.joinLinked(page.id, joinsFor(found, others));
		ready.zoomToFit();
	}

	// Link, above what is selected: Calm technology selected among four Wikipedia pages and a bookmark.
	const ubicomp = wikiBlock('Ubiquitous_computing', 'Ubiquitous computing (or "ubicomp") is a concept in software engineering where computing is made to appear anytime and everywhere.');
	const parc = wikiBlock('Xerox_PARC', 'PARC (Palo Alto Research Center) is a research and development company in Palo Alto, California.');
	const tableLinks: Record<string, string[]> = { ...pageLinks, [ubicomp.url]: [`${WIKI}Mark_Weiser`, `${WIKI}Calm_technology`, `${WIKI}Xerox_PARC`] };
	const storyAsk = async (url: string, others: string[]) => linkedWith({ url, links: tableLinks[url] }, others.map((other) => ({ url: other, links: tableLinks[other] })));
	let linkFound = $state<{ key: string; lines?: LinkLine[] }>();
	let linkHovering = false;
	function storyLines(): Promise<LinkLine[]> {
		const key = api?.selectedIds().join(' ') ?? '';
		if (linkFound?.key === key && linkFound.lines) return Promise.resolve(linkFound.lines);
		linkFound = { key };
		return linksForSelection(api?.selectedIds() ?? [], api?.pagesOnTable() ?? [], storyAsk).then((found) => {
			const lines = api?.newLines(found) ?? [];
			linkFound = { key, lines };
			return lines;
		});
	}
	function onlinkbarready(ready: TableApi) {
		api = ready;
		ready.subscribe((state) => {
			view = state;
			if (linkFound && linkFound.key !== ready.selectedIds().join(' ')) { linkFound = undefined; ready.previewLines([]); }
		});
		ready.addBlocks([livePages.weiser], { x: 0, y: 0 }, { page: true, select: false });
		ready.addBlocks([ubicomp], { x: 0, y: 420 }, { page: true, select: false });
		ready.addBlocks([parc], { x: 720, y: 420 }, { page: true, select: false });
		ready.addBlocks([livePages.kettle], { x: 360, y: 840 }, { page: true, select: false });
		ready.addBlocks([livePages.calm], { x: 720, y: 0 }, { page: true });
		ready.zoomToFit();
	}

	// A table with one block on it twice, far apart: the Add menu's gray lines go to them.
	let going = $state(true);
	function ongoingready(ready: TableApi) {
		api = ready;
		ready.subscribe((state) => (view = state));
		ready.addBlocks(sample, undefined, { columns: 4, select: false });
		ready.addBlocks([sample[0]], { x: 2400, y: 1600 }, { select: false });
		ready.zoomToFit();
	}

	function ondrawerready(ready: TableApi) {
		api = ready;
		ready.subscribe((state) => (view = state));
		ready.addBlocks([blocks.wiki], undefined, { select: false });
	}

	// Markdown as it might be pasted from notes: headings, a list with a list inside it, and formatted text.
	const MARKDOWN = `# Workshop plan

A two-day workshop on **publishing your own site**. Notes from the [planning call](https://example.com/call).

## Before

- Send the invitation
  - Ask what people *already* publish
  - Share the reading list
- Book the room

## During

Each morning starts with a short demo, then people work on their own sites.

### Day one

1. Set up a domain
2. Write a first post

### Day two

- Add \`h-entry\` markup
- Send a webmention

## After

- ~~Print handouts~~ Post the notes
- Ask for feedback`;

	async function onmarkdown(ready: TableApi) {
		api = ready;
		ready.subscribe((state) => (view = state));
		await ready.addMarkdown(MARKDOWN, { x: 0, y: 0 });
		ready.zoomToFit();
	}

	// Mind map mode on a small tree, its root selected and the canvas holding the keys.
	async function onmindmap(ready: TableApi) {
		api = ready;
		ready.subscribe((state) => (view = state));
		const made = await ready.addMarkdown('# Garden\n\n- Beds\n  - Tomatoes\n  - Beans\n- Paths\n- Shed', { x: 0, y: 0 });
		ready.zoomToFit();
		ready.setMindMap(true);
		await ready.perform({ op: 'select', ids: made.slice(0, 1), zoom: false });
	}

	// A long talk taken down as a mind map: a slide with forty notes hung from it, as a lecture leaves them, and the next slide's tree close under it.
	const talkNotes = [
		'Syllabi are a record of what is actually taught', 'Faculty write them for their own courses', 'Nobody had collected them at scale', 'We started with what was public on the web',
		'Crawling department pages, course catalogs and archives', 'Early machine learning made extraction possible', 'Titles, readings and assignments pulled out of each document',
		'Most of it is in English, but not all', 'Universities abroad publish in English to attract students', 'Many countries keep curricula in their own languages',
		'A multilingual collection is the next step', 'The database now counts millions of syllabi', 'It can trace what is taught back through the decades',
		'In most places that history is in boxes, in archives', 'None of it has been digitized', 'Departments consolidate curricula into databases',
		'Learning management systems hold the rest', 'Most of it is private', 'Tools for analyzing it should be open to small teams', 'Cloud computing made the scale affordable',
		'What gets taught is a kind of citation', 'Textbooks, introductions, public writing', 'Work that gets no credit in the usual metrics', 'Teaching is where much of it is read',
		'Citation counts miss that entirely', 'Some fields have almost no journal culture', 'Reading lists show influence over decades', 'They show what is assigned together',
		'Collected together, a map of the curriculum appears', 'Fields drift and merge over time', 'Some titles stay on syllabi for fifty years', 'Others vanish within a few terms',
		'The data is open for anyone to explore', 'A new release adds the last two years', 'Questions from the room', 'Thanks and where to find it'
	];
	const talk = (title: string, notes: string[], deeper: Record<number, string[]> = {}) =>
		`# ${title}\n\n${notes.map((note, index) => `- ${note}${(deeper[index] ?? []).map((more) => `\n  - ${more}`).join('')}`).join('\n')}`;
	async function onlongtalk(ready: TableApi) {
		api = ready;
		ready.subscribe((state) => (view = state));
		const made = await ready.addMarkdown(talk('Mapping the college curriculum', talkNotes, { 4: ['Each school publishes them differently'], 9: ['Portuguese', 'Danish'], 20: ['Assignments count as citations', 'So do readings'] }), { x: 0, y: 0 });
		await ready.addMarkdown(talk('The crawl frontier', ['What the collection looks like over time', 'About half is from the US', 'Trailing what is published each year', 'Coverage grows as methods improve', 'Older years are sparse']), { x: 900, y: 600 });
		ready.setMindMap(true);
		await ready.perform({ op: 'select', ids: made.slice(0, 1), zoom: false });
		ready.zoomToFit();
	}

	// Text blocks, each made to wrap at 360: the short ones are only as wide as their words.
	async function ontext(ready: TableApi) {
		api = ready;
		ready.subscribe((state) => (view = state));
		const made: string[] = [];
		for (const [index, text] of ['Short', 'A line of a few words', 'A longer thought, long enough to reach the place where its lines wrap, and then to go on for a line or two more below that.'].entries()) {
			const result = (await ready.perform({ op: 'add_note', text, style: 'text', w: 360, at: { x: 0, y: index * 100 } })) as { added?: { id: string }[] };
			if (result.added?.[0]) made.push(result.added[0].id);
		}
		ready.zoomToFit();
		await ready.perform({ op: 'select', ids: made.slice(1, 2), zoom: false });
	}

	const short = (id: string) => id.replace(/^shape:/, '');
	// A page's block, a quote taken from it (plain), a clipping of one of its sentences, and a text block of its words.
	async function onclippings(ready: TableApi) {
		useClippingPictures(clippingPictures);
		useClipContext(async () => clippingParagraphs);
		api = ready;
		ready.subscribe((state) => (view = state));
		const [page] = ready.addBlocks([{ kind: 'post', url: '/2026/11/06/changelog/', title: 'Changelog', meta: 'article · 2026-11-06', icon: '📄' }], { x: 0, y: 0 }, { page: true, select: false });
		const [quote] = ready.addBlocks([{ ...blocks.clipping, form: undefined }], { x: 320, y: 0 }, { page: true, select: false, linkFrom: [short(page)] });
		ready.addBlocks([blocks.clippingLine], { x: 700, y: 0 }, { page: true, select: false, linkFrom: [short(quote)] });
		// Words of the page written into a text block joined to it clip the same way.
		const text = (await ready.perform({ op: 'add_note', text: blocks.clippingLine.excerpt, style: 'text', w: 300, at: { x: 0, y: 320 } })) as { added: { id: string }[] };
		await ready.perform({ op: 'connect', links: [{ from: short(page), to: text.added[0].id }] });
		ready.zoomToFit();
		await ready.perform({ op: 'select', ids: [short(quote)], zoom: false });
	}

	async function onareas(ready: TableApi) {
		const ids = ready.addBlocks(sample.slice(0, 8), undefined, { columns: 4, select: false });
		await ready.perform({ op: 'frame', name: 'Reading', ids: ids.slice(0, 4) });
		ready.zoomToFit();
	}

	// A horizontal area holding two notes and a vertical area of three; a loose note and a block below it to drag in.
	async function onstacks(ready: TableApi) {
		api = ready;
		ready.subscribe((state) => (view = state));
		const made = async (text: string, x: number, y: number) => ((await ready.perform({ op: 'add_note', text, at: { x, y } })) as { added: { id: string }[] }).added[0].id;
		const framed = async (name: string, ids: string[]) => ((await ready.perform({ op: 'frame', name, ids })) as { added: string[] }).added[0];
		const layout = async (id: string, as: 'row' | 'column') => { await ready.perform({ op: 'select', ids: [id], zoom: false }); ready.setAreaLayout(as); };
		// (Made first: a note made once the areas are there would start inside one.)
		await made('Drag me in', 0, 760);
		const sources = [await made('Books', 700, 0), await made('Wiki', 700, 260), await made('Saves', 700, 520)];
		const column = await framed('Sources', sources);
		await layout(column, 'column');
		const row = await framed('Reading', [await made('Now', 0, 0), await made('Next', 300, 60), column]);
		await layout(row, 'row');
		ready.addBlocks([blocks.book], { x: 300, y: 760 }, { page: true, select: false, plain: true });
		ready.deselect();
		ready.zoomToFit();
	}

	// Two stickies and a picture to drop on one another; two text blocks with an arrow each from the same sticky, to combine.
	// Two pictures taken out of a page, one with its details and one without; the first is selected, ready to crop.
	// New blocks of each kind, some with a starting size far from what they draw: a like whose search
	// result carries a picture its card doesn't show (too tall), a repost with a link card (too short),
	// a picture and a cover in boxes of other proportions. The posts' pages are stood in for here.
	function onfit(ready: TableApi) {
		api = ready;
		ready.subscribe((state) => (view = state));
		const posts: Record<string, unknown> = { '/2026/11/24/storybook-like/source.json': mastodonLike, '/2026/11/24/storybook-repost/source.json': blueskyRepost };
		const real = window.fetch;
		window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
			const post = typeof input === 'string' ? posts[input] : undefined;
			return post ? Promise.resolve(new Response(JSON.stringify(post), { headers: { 'content-type': 'application/json' } })) : real(input, init);
		}) as typeof fetch;
		ready.addBlocks([{ ...blocks.like, image: '/library/img/0822359383.jpg' }, blocks.repost, blocks.socialPost, blocks.image, blocks.book, blocks.arenaImage, blocks.wiki, blocks.quote], { x: 0, y: 0 }, { page: true, columns: 4, select: false });
		ready.zoomToFit();
	}

	async function oncrop(ready: TableApi) {
		api = ready;
		ready.subscribe((state) => (view = state));
		const [first] = ready.addBlocks([blocks.image], { x: 0, y: 0 }, { page: true, select: false });
		ready.addBlocks([{ ...blocks.image, image: '/library/img/0321918622.jpg', title: 'A second picture' }], { x: 360, y: 0 }, { page: true, select: false, plain: true });
		ready.zoomToFit();
		await ready.perform({ op: 'select', ids: [first], zoom: false });
	}

	// One sticky, selected: Duplicate (or ⌘D) opens the copy with its words selected.
	async function onduplicate(ready: TableApi) {
		api = ready;
		ready.subscribe((state) => (view = state));
		const made = (await ready.perform({ op: 'add_note', text: 'Listening', at: { x: 0, y: 0 } })) as { added: { id: string }[] };
		ready.zoomToFit();
		await ready.perform({ op: 'select', ids: [made.added[0].id], zoom: false });
	}

	async function ondrops(ready: TableApi) {
		api = ready;
		ready.subscribe((state) => (view = state));
		const made = async (text: string, x: number, y: number, style: 'note' | 'text' = 'note') => ((await ready.perform({ op: 'add_note', text, style, at: { x, y } })) as { added: { id: string }[] }).added[0].id;
		const theme = await made('Listening', 0, 0);
		await made('Drop me on Listening', 0, 320);
		ready.addBlocks([blocks.book], { x: 320, y: 320 }, { page: true, select: false, plain: true });
		const first = await made('Deep listening', 520, 0, 'text'), second = await made('Sonic meditations', 520, 120, 'text');
		await ready.perform({ op: 'connect', links: [{ from: theme, to: first }, { from: theme, to: second }] });
		ready.deselect();
		ready.zoomToFit();
	}

	async function onautoarrows(ready: TableApi) {
		api = ready;
		ready.subscribe((state) => (view = state));
		const made = async (text: string, x: number, y: number) => ((await ready.perform({ op: 'add_note', text, style: 'note', at: { x, y } })) as { added: { id: string }[] }).added[0].id;
		const theme = await made('Listening', 0, 0);
		const first = await made('Deep listening', 320, -160), second = await made('Sonic meditations', 320, 160);
		await made('Join me to Listening', -120, 520);
		await ready.perform({ op: 'connect', links: [{ from: theme, to: first }, { from: theme, to: second }] });
		ready.setAutoLayout('tree');
		const op = layoutOp('tree', 'table', []);
		if (op) await ready.perform(op);
		ready.deselect();
		ready.zoomToFit();
	}
</script>

<!-- The owner's table: drag blocks around, draw, write notes; double-click a block to open it. -->
<Story asChild name="Editable">
	<div class="frame">
		<TableCanvas document={null} editable {onready} />
		<TableControls editable tool={view.tool} canUndo={view.canUndo} canRedo={view.canRedo} geo={view.geo} ontool={(tool, geo) => api?.setTool(tool as TableTool, geo)} onmedia={(files) => void api?.addMedia(files)} selection={view.selection} onlayout={(value, scope) => { const op = layoutOp(value, scope, view.selection.map((item) => item.id)); if (op) void api?.perform(op); }} autoLayout={view.autoLayout} onautolayout={(value) => api?.setAutoLayout(value)} onundo={() => api?.undo()} onredo={() => api?.redo()} onfit={() => api?.zoomToFit()} />
	</div>
</Story>

<!--
	Send to: what is selected goes to one of the person's places (an Are.na channel, a Raindrop
	collection, Reader or Readwise highlights). The eye in the view bar outlines what on the table
	isn't in any of their places yet.
-->
<Story asChild name="Send to, and what isn't in your places">
	<div class="frame">
		<TableCanvas document={null} editable onready={onplacesready} />
		<TableControls editable tool={view.tool} canUndo={view.canUndo} canRedo={view.canRedo} geo={view.geo} ontool={(tool, geo) => api?.setTool(tool as TableTool, geo)} selection={view.selection} details={view.details} ondetails={(shown) => api?.setDetails(shown)} onselection={(action) => api?.selectionAction(action)} arrange={view.arrange} send={sendMenu(places, [{ url: 'https://tabletop.grantcuster.com/' }], kept)} onsend={(value) => { if (value === 'arena:+new') naming = true; else console.debug('send to', value); }} unplaced={{ on: marking, count: marking ? missing.size : undefined }} onunplaced={(on) => { marking = on; api?.markUnplaced(on ? missing : new Set()); }} onundo={() => api?.undo()} onredo={() => api?.redo()} onfit={() => api?.zoomToFit()} />
		<NewChannelDialog bind:open={naming} bind:name={channelName} count={1} onmake={() => (naming = false)} />
	</div>
</Story>

<!-- What visitors see: pan, zoom and open blocks, but nothing moves. -->
<Story asChild name="Read-only">
	<div class="frame">
		<TableCanvas document={null} {onready} />
		<TableControls onfit={() => api?.zoomToFit()} />
	</div>
</Story>

<!--
	Text blocks are as wide as their words until they reach the width they wrap at. A selected block
	has no handles: text is not resized by dragging.
-->
<Story asChild name="Text blocks">
	<div class="frame">
		<TableCanvas document={null} editable onready={ontext} />
		<TableControls editable tool={view.tool} canUndo={view.canUndo} canRedo={view.canRedo} ontool={(tool, geo) => api?.setTool(tool as TableTool, geo)} onundo={() => api?.undo()} onredo={() => api?.redo()} onfit={() => api?.zoomToFit()} />
	</div>
</Story>

<!--
	Mind map mode: the toolbar's Mind map switch hands the keyboard to the tree. Arrow keys walk it,
	Tab adds a child, Enter a sibling, ⌘Enter edits, ⇧Tab a parent, ⌥ with an arrow moves a node, Backspace removes
	one, and ? lists every key. Each change sets the tree out again as an outline.
	A sticky note made from another's edge (in any mode) is joined to it by an arrow.
-->
<Story asChild name="Mind map mode">
	<div class="frame">
		<TableCanvas document={null} editable onready={onmindmap} />
		<div class="keys"><MindMapHelp active={view.mindMap} /></div>
		<TableControls editable tool={view.tool} canUndo={view.canUndo} canRedo={view.canRedo} geo={view.geo} ontool={(tool, geo) => api?.setTool(tool as TableTool, geo)} selection={view.selection} onlayout={(value, scope) => { const op = layoutOp(value, scope, view.selection.map((item) => item.id)); if (op) void api?.perform(op); }} autoLayout={view.autoLayout} onautolayout={(value) => api?.setAutoLayout(value)} mindMap={view.mindMap} onmindmap={(on) => api?.setMindMap(on)} onundo={() => api?.undo()} onredo={() => api?.redo()} onfit={() => api?.zoomToFit()} />
	</div>
</Story>

<!-- A long talk as a mind map: forty notes off one slide are shared out on both its sides, and the next slide's tree moves down whole when this one grows into it. -->
<Story asChild name="Mind map of a long talk">
	<div class="frame">
		<TableCanvas document={null} editable onready={onlongtalk} />
		<TableControls editable tool={view.tool} canUndo={view.canUndo} canRedo={view.canRedo} geo={view.geo} ontool={(tool, geo) => api?.setTool(tool as TableTool, geo)} selection={view.selection} onlayout={(value, scope) => { const op = layoutOp(value, scope, view.selection.map((item) => item.id)); if (op) void api?.perform(op); }} autoLayout={view.autoLayout} onautolayout={(value) => api?.setAutoLayout(value)} mindMap={view.mindMap} onmindmap={(on) => api?.setMindMap(on)} onundo={() => api?.undo()} onredo={() => api?.redo()} onfit={() => api?.zoomToFit()} />
	</div>
</Story>

<!--
	Dropping onto a block: drag a sticky, a picture or a card onto another and let go, and the one
	dropped on becomes an area with the dropped thing inside it, stacked in a column. A sticky or a
	text block becomes the area itself (its words are the name, its arrows stay tied to the area);
	a card or a picture stays as the first thing in the new area. In mind map mode a drop on a sticky
	joins by an arrow instead. Combining the two text blocks leaves one arrow from "Listening", and
	deleting a sticky takes the arrows tied to it along.
-->
<Story asChild name="Dropping onto a block">
	<div class="frame">
		<TableCanvas document={null} editable onready={ondrops} />
	</div>
</Story>

<!--
	Auto layout follows arrows: with Auto layout on (the Layout menu's switch), drawing an arrow from
	one block to another, or moving an arrow's end onto another block, sets the whole table out
	again in the kept layout once the arrow is let go. Draw one from "Listening" to the loose note.
-->
<Story asChild name="Auto layout follows arrows">
	<div class="frame">
		<TableCanvas document={null} editable onready={onautoarrows} />
		<TableControls editable tool={view.tool} canUndo={view.canUndo} canRedo={view.canRedo} geo={view.geo} ontool={(tool, geo) => api?.setTool(tool as TableTool, geo)} selection={view.selection} onlayout={(value, scope) => { const op = layoutOp(value, scope, view.selection.map((item) => item.id)); if (op) void api?.perform(op); }} autoLayout={view.autoLayout} onautolayout={(value) => api?.setAutoLayout(value)} onundo={() => api?.undo()} onredo={() => api?.redo()} onfit={() => api?.zoomToFit()} />
	</div>
</Story>

<!--
	Cropping: with one picture selected, Crop (above the tools, and in the right-click menu) takes up
	tldraw's crop tool. Drag the handles to cut the picture, drag the picture to move it under its
	frame, and press Crop again, Enter or anywhere else to finish; Escape leaves the picture as it was.
	Double-click a handle while cropping, or Reset crop in the right-click menu, to show the whole
	picture again. A picture set down from this device also crops with a double-click, as tldraw's
	images do (a block's double-click opens it).
-->
<Story asChild name="Cropping a picture">
	<div class="frame">
		<TableCanvas document={null} editable onready={oncrop} />
		<TableControls editable tool={view.tool} canUndo={view.canUndo} canRedo={view.canRedo} geo={view.geo} ontool={(tool, geo) => api?.setTool(tool as TableTool, geo)} onmedia={(files) => void api?.addMedia(files)} selection={view.selection} details={view.details} ondetails={(shown) => api?.setDetails(shown)} crop={view.crop} oncrop={(on) => api?.setCrop(on)} onundo={() => api?.undo()} onredo={() => api?.redo()} onfit={() => api?.zoomToFit()} />
	</div>
</Story>

<!--
	A block is set down at a guessed size, then takes the size of what it draws once that has drawn:
	what a corner's double-click gives it. However it is added (the Add menu, a drag, the chat, aloud).
-->
<Story asChild name="New blocks fit what they draw">
	<div class="frame">
		<TableCanvas document={null} editable onready={onfit} />
	</div>
</Story>

<!-- Areas (frames) group blocks on a lighter patch of the ground. -->
<Story asChild name="Areas">
	<div class="frame">
		<TableCanvas document={null} editable onready={onareas} />
	</div>
</Story>

<!--
	Areas that stack: with an area selected (or anything inside one), the selection bar leads with
	its layout: Freeform, Horizontal or Vertical. A stacked area keeps what it holds in a line, evenly
	apart, and is exactly as large as the line. Drag a note or a block over it and a bar marks
	the place it would take; let go and it drops into that place. Drag one along the line to reorder it, or
	off the area to take it out. Areas inside areas each keep their own layout: add to the vertical
	one here and the horizontal one around it grows. Freeform is an ordinary area again, with things
	left where they stood. The right-click menu has the same three under Area layout.
-->
<Story asChild name="Stacking areas">
	<div class="frame">
		<TableCanvas document={null} editable onready={onstacks} />
		<TableControls editable tool={view.tool} canUndo={view.canUndo} canRedo={view.canRedo} geo={view.geo} ontool={(tool, geo) => api?.setTool(tool as TableTool, geo)} selection={view.selection} details={view.details} ondetails={(shown) => api?.setDetails(shown)} area={view.area} onarea={(layout) => api?.setAreaLayout(layout)} onundo={() => api?.undo()} onredo={() => api?.redo()} onfit={() => api?.zoomToFit()} />
	</div>
</Story>

<!-- Duplicate a sticky (the bar's button, or ⌘D) and its copy opens with what it says selected: typing replaces it. -->
<Story asChild name="Duplicating a sticky">
	<div class="frame">
		<TableCanvas document={null} editable onready={onduplicate} />
		<TableControls editable tool={view.tool} canUndo={view.canUndo} canRedo={view.canRedo} geo={view.geo} ontool={(tool, geo) => api?.setTool(tool as TableTool, geo)} selection={view.selection} arrange={view.arrange} onselection={(action) => api?.selectionAction(action)} onundo={() => api?.undo()} onredo={() => api?.redo()} onfit={() => api?.zoomToFit()} />
	</div>
</Story>

<!--
	A voice note: press the microphone and the words arrive in a text block, a new one after each pause.
	With "Lay out and connect" on, each finished block is tied to the one it follows and the note becomes a tree.
	Drop one text block on another to combine them; press Enter inside one to split it at the caret.
-->
<Story asChild name="Voice note">
	<div class="frame">
		<TableCanvas document={null} editable onready={onvoiceready} />
		<TableControls
			editable tool={view.tool} canUndo={view.canUndo} canRedo={view.canRedo}
			ontool={(tool, geo) => api?.setTool(tool as TableTool, geo)} onundo={() => api?.undo()} onredo={() => api?.redo()} onfit={() => api?.zoomToFit()}
			voice={{ status: voice.status, level: voice.level, notice: voice.notice, correct: voice.correct, arrange: voice.arrange, commands: voice.commands, did: voice.did, thinking: voice.thinking > 0 }}
			onvoice={voice.toggle} onvoicecorrect={(on) => (voice.correct = on)} onvoicearrange={(on) => (voice.arrange = on)} onvoicecommands={(on) => (voice.commands = on)}
		/>
	</div>
</Story>

<!--
	A call on the table: its own block from the start, live, with everyone's words in it by name as
	they are said (the microphone writes one transcript). Double-click it to search it, pull quotes
	out beside it, or copy it as Markdown.
-->
<Story asChild name="Call transcript">
	<div class="frame">
		<TableCanvas document={null} editable onready={ontranscriptready} />
		<TableControls
			editable tool={view.tool} canUndo={view.canUndo} canRedo={view.canRedo}
			ontool={(tool, geo) => api?.setTool(tool as TableTool, geo)} onundo={() => api?.undo()} onredo={() => api?.redo()} onfit={() => api?.zoomToFit()}
			voice={{ status: transcribing.status, level: transcribing.level, notice: transcribing.notice, correct: transcribing.correct, arrange: transcribing.arrange, commands: transcribing.commands, did: transcribing.did, thinking: transcribing.thinking > 0, shape: transcribing.shape }}
			onvoice={transcribing.toggle} onvoicecorrect={(on) => (transcribing.correct = on)} onvoiceshape={(shape) => (transcribing.shape = shape)}
		/>
		{#if view.transcript && opened}
			{@const shown = opened}
			<TranscriptPanel title={shown.title} lines={shown.lines} standing={shown.state} onquotes={(lines) => api?.pullQuotes(shown.id, lines)} summarize={async () => ({ markdown: '# The workshop\n- It is in March\n- A room for thirty people\n  - Robin asks the library about its big room\n- Decide by Friday', quotes: shown.lines.slice(-1).map((line) => line.text) })} onsummary={(markdown) => void api?.addSummary(shown.id, markdown)} onclose={() => api?.closeTranscript()} />
		{/if}
	</div>
</Story>

<!-- A voice note while on a call: what the guest says is written down too, under their name, with their words kept apart from Casey's. -->
<!-- A lecture in a browser tab shared onto the call (Chrome or Edge): what it says goes into the call's block as "Tab sound". -->
<Story asChild name="Lecture shared on a call">
	<div class="frame">
		<TableCanvas document={null} editable onready={onlectureready} />
		<TableControls
			editable tool={view.tool} canUndo={view.canUndo} canRedo={view.canRedo}
			ontool={(tool, geo) => api?.setTool(tool as TableTool, geo)} onundo={() => api?.undo()} onredo={() => api?.redo()} onfit={() => api?.zoomToFit()}
			voice={{ status: lectureHost.status, level: lectureHost.level, notice: lectureHost.notice, correct: lectureHost.correct, arrange: lectureHost.arrange, commands: lectureHost.commands, did: lectureHost.did, thinking: lectureHost.thinking > 0 }}
			onvoice={lectureHost.toggle}
		/>
		<div style="position: absolute; top: 12px; right: 12px; z-index: 300;">
			<CallDock status="joined" role="owner" people={[]} self={{ name: 'You', audio: true, video: false }} listening={lectureHost.listening} sound={{ shareable: true, sharing: true, name: 'Tab sound', writing: lectureHost.listening }} onsound={() => {}} />
		</div>
	</div>
</Story>

<!-- A lecture's sound made into a mind map: short pauses held together, each point a short note with its examples under it, the aside left out. -->
<Story asChild name="Lecture notes mind map">
	<div class="frame">
		<TableCanvas document={null} editable onready={onvoicemindmap} />
		<TableControls
			editable tool={view.tool} canUndo={view.canUndo} canRedo={view.canRedo}
			ontool={(tool, geo) => api?.setTool(tool as TableTool, geo)} onundo={() => api?.undo()} onredo={() => api?.redo()} onfit={() => api?.zoomToFit()}
			voice={{ status: notesHost.status, level: notesHost.level, notice: notesHost.notice, correct: notesHost.correct, arrange: notesHost.arrange, commands: notesHost.commands, did: notesHost.did, thinking: notesHost.thinking > 0 }}
			onvoice={notesHost.toggle}
		/>
	</div>
</Story>

<!-- Reorganize: notes on a planning call, mapped as they were said; ⋯ → Reorganize sets them out again with the outline the model answered, and Undo puts them back. -->
<Story asChild name="Reorganize notes on a call">
	<div class="frame tall">
		<TableCanvas document={null} editable onready={onreorganizeready} />
		{#if view.selection.length}
			<div class="bar"><TableSelectionBar arrange={{ ...view.arrange, reorganize: !!view.arrange?.reorganize }} onaction={(action) => (action === 'reorganize' ? void reorganizeStory() : api?.selectionAction(action))} /></div>
		{/if}
		{#if reorganizeSaid}
			<div class="toast"><Toast text={reorganizeSaid.text} action={reorganizeSaid.undo ? 'Undo' : undefined} onaction={() => { api?.undo(); reorganizeSaid = undefined; setTimeout(() => api?.zoomToFit(), 400); }} onclose={() => (reorganizeSaid = undefined)} /></div>
		{/if}
		<TableControls
			editable tool={view.tool} canUndo={view.canUndo} canRedo={view.canRedo}
			ontool={(tool, geo) => api?.setTool(tool as TableTool, geo)} onundo={() => api?.undo()} onredo={() => api?.redo()} onfit={() => api?.zoomToFit()}
		/>
	</div>
</Story>

<!-- Reorganize the whole table: the trees sorted by subject, then each subject reorganized in turn, as it lands. -->
<Story asChild name="Reorganize the whole table in parts">
	<div class="frame tall">
		<TableCanvas document={null} editable onready={onreorganizeready} />
		{#if !review}<div class="bar"><Button variant="primary" onclick={() => void reorganizeTableStory()}>Reorganize the whole table</Button></div>{/if}
		{#if review}
			<div class="toast"><ReorganizeReview {...review} onstop={() => {}} /></div>
		{/if}
		<TableControls
			editable tool={view.tool} canUndo={view.canUndo} canRedo={view.canRedo}
			ontool={(tool, geo) => api?.setTool(tool as TableTool, geo)} onundo={() => api?.undo()} onredo={() => api?.redo()} onfit={() => api?.zoomToFit()}
		/>
	</div>
</Story>

<!-- A call's shared sound, as on Casey's 11:43 call: once its map has three trees, it is looked back over and trees on one subject are gathered under it. -->
<Story asChild name="Call notes gathered by subject">
	<div class="frame tall">
		<TableCanvas document={null} editable onready={oncallnotesready} />
		<TableControls
			editable tool={view.tool} canUndo={view.canUndo} canRedo={view.canRedo}
			ontool={(tool, geo) => api?.setTool(tool as TableTool, geo)} onundo={() => api?.undo()} onredo={() => api?.redo()} onfit={() => api?.zoomToFit()}
			voice={{ status: callHost.status, level: callHost.level, notice: callHost.notice, correct: callHost.correct, arrange: callHost.arrange, commands: callHost.commands, did: callHost.did, thinking: callHost.thinking > 0 }}
			onvoice={callHost.toggle}
		/>
	</div>
</Story>

<!-- A meeting heard from a tab: when the talk moves on, a new subject starts a tree of its own, and going back to a subject adds to it there. Add ?before to the frame's address for the old prompt's answers. -->
<Story asChild name="Meeting notes walk back up to their topics">
	<div class="frame tall">
		<TableCanvas document={null} editable onready={onmeetingready} />
		<TableControls
			editable tool={view.tool} canUndo={view.canUndo} canRedo={view.canRedo}
			ontool={(tool, geo) => api?.setTool(tool as TableTool, geo)} onundo={() => api?.undo()} onredo={() => api?.redo()} onfit={() => api?.zoomToFit()}
			voice={{ status: meetingHost.status, level: meetingHost.level, notice: meetingHost.notice, correct: meetingHost.correct, arrange: meetingHost.arrange, commands: meetingHost.commands, did: meetingHost.did, thinking: meetingHost.thinking > 0 }}
			onvoice={meetingHost.toggle}
		/>
	</div>
</Story>

<!--
	Notes on a lecture: the lecture's sound builds its own map, as a collaborator would, while Casey
	selects and types in theirs. What Casey selects isn't where the lecture's notes go.
-->
<Story asChild name="Lecture maps itself beside your notes">
	<div class="frame">
		<TableCanvas document={null} editable onready={onnotingready} />
		<TableControls
			editable tool={view.tool} canUndo={view.canUndo} canRedo={view.canRedo}
			ontool={(tool, geo) => api?.setTool(tool as TableTool, geo)} onundo={() => api?.undo()} onredo={() => api?.redo()} onfit={() => api?.zoomToFit()}
			voice={{ status: notingHost.status, level: notingHost.level, notice: notingHost.notice, correct: notingHost.correct, arrange: notingHost.arrange, commands: notingHost.commands, did: notingHost.did, thinking: notingHost.thinking > 0 }}
			onvoice={notingHost.toggle}
		/>
		<div style="position: absolute; top: 12px; right: 12px; z-index: 300;">
			<CallDock status="joined" role="owner" people={[]} self={{ name: 'You', audio: true, video: false }} listening={notingHost.listening} sound={{ shareable: true, sharing: true, name: 'Tab sound', writing: notingHost.listening }} onsound={() => {}} />
		</div>
	</div>
</Story>

<!-- Joining a call as its owner, microphone on: the toolbar's microphone comes on by itself and the call's block fills, without making notes. -->
<Story asChild name="Joining a call writes it down">
	<div class="frame">
		<TableCanvas document={null} editable onready={onjoinready} />
		<TableControls
			editable tool={view.tool} canUndo={view.canUndo} canRedo={view.canRedo}
			ontool={(tool, geo) => api?.setTool(tool as TableTool, geo)} onundo={() => api?.undo()} onredo={() => api?.redo()} onfit={() => api?.zoomToFit()}
			voice={{ status: joinHost.status, level: joinHost.level, notice: joinHost.notice, correct: joinHost.correct, arrange: joinHost.arrange, commands: joinHost.commands, did: joinHost.did, thinking: joinHost.thinking > 0 }}
			onvoice={joinHost.toggle}
		/>
		<div style="position: absolute; top: 12px; right: 12px; z-index: 300;">
			<CallDock status="joined" role="owner" people={[]} self={{ name: 'You', audio: true, video: false }} listening={joinHost.listening} />
		</div>
	</div>
</Story>

<Story asChild name="Voice note on a call">
	<div class="frame">
		<TableCanvas document={null} editable onready={oncallready} />
		<TableControls
			editable tool={view.tool} canUndo={view.canUndo} canRedo={view.canRedo}
			ontool={(tool, geo) => api?.setTool(tool as TableTool, geo)} onundo={() => api?.undo()} onredo={() => api?.redo()} onfit={() => api?.zoomToFit()}
			voice={{ status: hosting.status, level: hosting.level, notice: hosting.notice, correct: hosting.correct, arrange: hosting.arrange, commands: hosting.commands, did: hosting.did, thinking: hosting.thinking > 0, guests: { commands: guests.guestCommands, set: (on) => (guests.guestCommands = on) } }}
			onvoice={hosting.toggle} onvoicecorrect={(on) => (hosting.correct = on)} onvoicearrange={(on) => (hosting.arrange = on)} onvoicecommands={(on) => (hosting.commands = on)}
		/>
	</div>
</Story>

<!--
	Spoken commands: among the thoughts, "connect these two blocks with an arrow", "turn one two three into
	numbers", "draw a circle next to that" and "make the first one blue" are carried out, not written down.
	What each did shows over the microphone; undo takes it back.
-->
<Story asChild name="Voice commands">
	<div class="frame">
		<TableCanvas document={null} editable onready={onvoiceready} />
		<TableControls
			editable tool={view.tool} canUndo={view.canUndo} canRedo={view.canRedo}
			ontool={(tool, geo) => api?.setTool(tool as TableTool, geo)} onundo={() => api?.undo()} onredo={() => api?.redo()} onfit={() => api?.zoomToFit()}
			voice={{ status: commanding.status, level: commanding.level, notice: commanding.notice, correct: commanding.correct, arrange: commanding.arrange, commands: commanding.commands, did: commanding.did, thinking: commanding.thinking > 0, usage: commanding.usageView, words: commanding.words }}
			onvoice={commanding.toggle} onvoicecorrect={(on) => (commanding.correct = on)} onvoicearrange={(on) => (commanding.arrange = on)} onvoicecommands={(on) => (commanding.commands = on)} onvoicemeter={(on) => (commanding.meter = on)} onvoicewords={(words) => (commanding.words = words)}
		/>
	</div>
</Story>

<!--
	A ramble: "I need to book the room and email the speakers and print the name tags" becomes three notes;
	"actually scratch the name tags" removes the last; "actually make that Friday" changes the one before;
	"that's all" ends the voice note and selects what it added.
-->
<Story asChild name="Voice ramble">
	<div class="frame">
		<TableCanvas document={null} editable onready={onvoiceready} />
		<TableControls
			editable tool={view.tool} canUndo={view.canUndo} canRedo={view.canRedo}
			ontool={(tool, geo) => api?.setTool(tool as TableTool, geo)} onundo={() => api?.undo()} onredo={() => api?.redo()} onfit={() => api?.zoomToFit()}
			voice={{ status: rambling.status, level: rambling.level, notice: rambling.notice, correct: rambling.correct, arrange: rambling.arrange, commands: rambling.commands, did: rambling.did, thinking: rambling.thinking > 0, usage: rambling.usageView, words: rambling.words }}
			onvoice={rambling.toggle} onvoicecorrect={(on) => (rambling.correct = on)} onvoicearrange={(on) => (rambling.arrange = on)} onvoicecommands={(on) => (rambling.commands = on)} onvoicemeter={(on) => (rambling.meter = on)} onvoicewords={(words) => (rambling.words = words)}
		/>
	</div>
</Story>

<!--
	Thinking aloud as a mind map, with "Lay out and connect" on: "add a sticky" makes an empty one and
	the next thing said is written in it; once "select planning the workshop" has chosen the topic,
	what is said branches from it, side by side, not in a line.
-->
<Story asChild name="Voice mind map">
	<div class="frame">
		<TableCanvas document={null} editable onready={onvoiceready} />
		<TableControls
			editable tool={view.tool} canUndo={view.canUndo} canRedo={view.canRedo}
			ontool={(tool, geo) => api?.setTool(tool as TableTool, geo)} onundo={() => api?.undo()} onredo={() => api?.redo()} onfit={() => api?.zoomToFit()}
			voice={{ status: mapping.status, level: mapping.level, notice: mapping.notice, correct: mapping.correct, arrange: mapping.arrange, summarize: mapping.summarize, commands: mapping.commands, did: mapping.did, thinking: mapping.thinking > 0, usage: mapping.usageView, words: mapping.words }}
			onvoice={mapping.toggle} onvoicecorrect={(on) => (mapping.correct = on)} onvoicearrange={(on) => (mapping.arrange = on)} onvoicesummarize={(on) => (mapping.summarize = on)} onvoicecommands={(on) => (mapping.commands = on)} onvoicemeter={(on) => (mapping.meter = on)} onvoicewords={(words) => (mapping.words = words)}
		/>
	</div>
</Story>

<!-- The same voice note with the table in mind map mode: the tree grows as the keyboard grows it, a compact outline with curved lines. -->
<Story asChild name="Voice in mind map mode">
	<div class="frame">
		<TableCanvas document={null} editable onready={(ready) => { onvoiceready(ready); ready.setMindMap(true); }} />
		<TableControls
			editable tool={view.tool} canUndo={view.canUndo} canRedo={view.canRedo}
			ontool={(tool, geo) => api?.setTool(tool as TableTool, geo)} onundo={() => api?.undo()} onredo={() => api?.redo()} onfit={() => api?.zoomToFit()}
			voice={{ status: mapping.status, level: mapping.level, notice: mapping.notice, correct: mapping.correct, arrange: mapping.arrange, summarize: mapping.summarize, commands: mapping.commands, did: mapping.did, thinking: mapping.thinking > 0, usage: mapping.usageView, words: mapping.words }}
			onvoice={mapping.toggle} onvoicecorrect={(on) => (mapping.correct = on)} onvoicearrange={(on) => (mapping.arrange = on)} onvoicesummarize={(on) => (mapping.summarize = on)} onvoicecommands={(on) => (mapping.commands = on)} onvoicemeter={(on) => (mapping.meter = on)} onvoicewords={(words) => (mapping.words = words)}
		/>
	</div>
</Story>

<!--
	Steering a voice mind map: the ringed note is what the next note hangs from, and the dashed place
	beside it is where that note will stand. "Right" moves onto what hangs from it, "left" back to
	what it hangs from, "up" and "down" along the notes beside it; "go deeper" moves onto the note
	just said, and "new topic" starts another tree. A click or an arrow key moves the ring too, even
	mid-sentence: the words being spoken move with it.
	Clicking a note moves the ring too.
-->
<Story asChild name="Voice steering">
	<div class="frame tall">
		<TableCanvas document={null} editable onready={onvoiceready} />
		<TableControls
			editable tool={view.tool} canUndo={view.canUndo} canRedo={view.canRedo}
			ontool={(tool, geo) => api?.setTool(tool as TableTool, geo)} onundo={() => api?.undo()} onredo={() => api?.redo()} onfit={() => api?.zoomToFit()}
			voice={{ status: steering.status, level: steering.level, notice: steering.notice, correct: steering.correct, arrange: steering.arrange, commands: steering.commands, did: steering.did, thinking: steering.thinking > 0, usage: steering.usageView, words: steering.words, shape: steering.shape }}
			onvoice={steering.toggle} onvoicecorrect={(on) => (steering.correct = on)} onvoicearrange={(on) => (steering.arrange = on)} onvoicecommands={(on) => (steering.commands = on)} onvoicemeter={(on) => (steering.meter = on)} onvoicewords={(words) => (steering.words = words)} onvoiceshape={(shape) => (steering.shape = shape)}
		/>
	</div>
</Story>

<!--
	Rambling with "Lay out and connect" on: each passage comes back as short branches of a mind map (a
	topic, and the points made about it side by side), not as sentences one after another.
-->
<Story asChild name="Voice ramble map">
	<div class="frame tall">
		<TableCanvas document={null} editable onready={onvoiceready} />
		<TableControls
			editable tool={view.tool} canUndo={view.canUndo} canRedo={view.canRedo}
			ontool={(tool, geo) => api?.setTool(tool as TableTool, geo)} onundo={() => api?.undo()} onredo={() => api?.redo()} onfit={() => api?.zoomToFit()}
			voice={{ status: rambleMap.status, level: rambleMap.level, notice: rambleMap.notice, correct: rambleMap.correct, arrange: rambleMap.arrange, commands: rambleMap.commands, did: rambleMap.did, thinking: rambleMap.thinking > 0, usage: rambleMap.usageView, words: rambleMap.words, shape: rambleMap.shape }}
			onvoice={rambleMap.toggle} onvoicecorrect={(on) => (rambleMap.correct = on)} onvoicearrange={(on) => (rambleMap.arrange = on)} onvoicecommands={(on) => (rambleMap.commands = on)} onvoicemeter={(on) => (rambleMap.meter = on)} onvoicewords={(words) => (rambleMap.words = words)} onvoiceshape={(shape) => (rambleMap.shape = shape)}
		/>
	</div>
</Story>

<!--
	Thinking aloud without pausing, as the speech model hears it: one long turn. Its finished sentences go
	as a passage each time they reach about five seconds of speech, so the map grows while the speaker
	carries on, not all at once when they stop.
-->
<Story asChild name="Voice one breath">
	<div class="frame tall">
		<TableCanvas document={null} editable onready={onvoiceready} />
		<TableControls
			editable tool={view.tool} canUndo={view.canUndo} canRedo={view.canRedo}
			ontool={(tool, geo) => api?.setTool(tool as TableTool, geo)} onundo={() => api?.undo()} onredo={() => api?.redo()} onfit={() => api?.zoomToFit()}
			voice={{ status: oneBreath.status, level: oneBreath.level, notice: oneBreath.notice, correct: oneBreath.correct, arrange: oneBreath.arrange, commands: oneBreath.commands, did: oneBreath.did, thinking: oneBreath.thinking > 0, usage: oneBreath.usageView, words: oneBreath.words, shape: oneBreath.shape }}
			onvoice={oneBreath.toggle} onvoicecorrect={(on) => (oneBreath.correct = on)} onvoicearrange={(on) => (oneBreath.arrange = on)} onvoicecommands={(on) => (oneBreath.commands = on)} onvoicemeter={(on) => (oneBreath.meter = on)} onvoicewords={(words) => (oneBreath.words = words)} onvoiceshape={(shape) => (oneBreath.shape = shape)}
		/>
	</div>
</Story>

<!-- The same passage on a table in mind map mode: each part lands in its place with its curved line, drawn once. -->
<Story asChild name="Voice one breath mind map">
	<div class="frame tall">
		<TableCanvas document={null} editable onready={onvoicemindmap} />
		<TableControls
			editable tool={view.tool} canUndo={view.canUndo} canRedo={view.canRedo}
			ontool={(tool, geo) => api?.setTool(tool as TableTool, geo)} onundo={() => api?.undo()} onredo={() => api?.redo()} onfit={() => api?.zoomToFit()}
			voice={{ status: oneBreath.status, level: oneBreath.level, notice: oneBreath.notice, correct: oneBreath.correct, arrange: oneBreath.arrange, commands: oneBreath.commands, did: oneBreath.did, thinking: oneBreath.thinking > 0, usage: oneBreath.usageView, words: oneBreath.words, shape: oneBreath.shape }}
			onvoice={oneBreath.toggle} onvoicecorrect={(on) => (oneBreath.correct = on)} onvoicearrange={(on) => (oneBreath.arrange = on)} onvoicecommands={(on) => (oneBreath.commands = on)} onvoicemeter={(on) => (oneBreath.meter = on)} onvoicewords={(words) => (oneBreath.words = words)} onvoiceshape={(shape) => (oneBreath.shape = shape)}
		/>
	</div>
</Story>

<!-- Shared computer sound on a mind map, with a node picked: the place for the next note never lies over the talk's words, and its passages never lie over each other. -->
<Story asChild name="Voice shared sound mind map">
	<div class="frame tall">
		<TableCanvas document={null} editable onready={ontalkready} />
		<TableControls
			editable tool={view.tool} canUndo={view.canUndo} canRedo={view.canRedo}
			ontool={(tool, geo) => api?.setTool(tool as TableTool, geo)} onundo={() => api?.undo()} onredo={() => api?.redo()} onfit={() => api?.zoomToFit()}
			voice={{ status: owner.status, level: owner.level, notice: owner.notice, correct: owner.correct, arrange: owner.arrange, commands: owner.commands, did: owner.did, thinking: computerSound.thinking > 0, usage: owner.usageView, words: owner.words, shape: owner.shape }}
			onvoice={startTalk}
		/>
	</div>
</Story>

<!-- Lists said with cleanup off, on a mind map: each list becomes a node for each thing, side by side. -->
<Story asChild name="Voice lists, cleanup off">
	<div class="frame tall">
		<TableCanvas document={null} editable onready={onvoicemindmap} />
		<TableControls
			editable tool={view.tool} canUndo={view.canUndo} canRedo={view.canRedo}
			ontool={(tool, geo) => api?.setTool(tool as TableTool, geo)} onundo={() => api?.undo()} onredo={() => api?.redo()} onfit={() => api?.zoomToFit()}
			voice={{ status: listsAloud.status, level: listsAloud.level, notice: listsAloud.notice, correct: listsAloud.correct, arrange: listsAloud.arrange, commands: listsAloud.commands, did: listsAloud.did, thinking: listsAloud.thinking > 0, usage: listsAloud.usageView, words: listsAloud.words, shape: listsAloud.shape }}
			onvoice={listsAloud.toggle} onvoicecorrect={(on) => (listsAloud.correct = on)} onvoicearrange={(on) => (listsAloud.arrange = on)} onvoicecommands={(on) => (listsAloud.commands = on)} onvoicemeter={(on) => (listsAloud.meter = on)} onvoicewords={(words) => (listsAloud.words = words)} onvoiceshape={(shape) => (listsAloud.shape = shape)}
		/>
	</div>
</Story>

<!--
	What new notes are: "use stickies" makes each note a sticky, "switch to text" a text block, and "match
	what I'm adding from" makes a note said about a sticky a sticky and one said about text text. The same
	choice is in the microphone's menu, and it is remembered.
-->
<Story asChild name="Voice shapes">
	<div class="frame tall">
		<TableCanvas document={null} editable onready={onvoiceready} />
		<TableControls
			editable tool={view.tool} canUndo={view.canUndo} canRedo={view.canRedo}
			ontool={(tool, geo) => api?.setTool(tool as TableTool, geo)} onundo={() => api?.undo()} onredo={() => api?.redo()} onfit={() => api?.zoomToFit()}
			voice={{ status: shaping.status, level: shaping.level, notice: shaping.notice, correct: shaping.correct, arrange: shaping.arrange, commands: shaping.commands, did: shaping.did, thinking: shaping.thinking > 0, usage: shaping.usageView, words: shaping.words, shape: shaping.shape }}
			onvoice={shaping.toggle} onvoicecorrect={(on) => (shaping.correct = on)} onvoicearrange={(on) => (shaping.arrange = on)} onvoicecommands={(on) => (shaping.commands = on)} onvoicemeter={(on) => (shaping.meter = on)} onvoicewords={(words) => (shaping.words = words)} onvoiceshape={(shape) => (shaping.shape = shape)}
		/>
	</div>
</Story>

<!--
	Shapes changed and steps taken back aloud: "make everything stickies" and "turn all of the sticky
	notes into text boxes" change every one on the table, arrows kept; "make that a sticky" changes what
	is selected, or the note just spoken; "undo" and "redo" step through the table's history.
-->
<Story asChild name="Voice convert and undo">
	<div class="frame tall">
		<TableCanvas document={null} editable onready={onvoiceready} />
		<TableControls
			editable tool={view.tool} canUndo={view.canUndo} canRedo={view.canRedo}
			ontool={(tool, geo) => api?.setTool(tool as TableTool, geo)} onundo={() => api?.undo()} onredo={() => api?.redo()} onfit={() => api?.zoomToFit()}
			voice={{ status: converting.status, level: converting.level, notice: converting.notice, correct: converting.correct, arrange: converting.arrange, commands: converting.commands, did: converting.did, thinking: converting.thinking > 0, usage: converting.usageView, words: converting.words, shape: converting.shape }}
			onvoice={converting.toggle} onvoicecorrect={(on) => (converting.correct = on)} onvoicearrange={(on) => (converting.arrange = on)} onvoicecommands={(on) => (converting.commands = on)} onvoicemeter={(on) => (converting.meter = on)} onvoicewords={(words) => (converting.words = words)} onvoiceshape={(shape) => (converting.shape = shape)}
		/>
	</div>
</Story>

<!--
	The Add drawer by voice: "show similar items" opens it on what is like the note just spoken (or the
	selection), and "get context" on the selected block's page in pieces. While it is listening the lines
	are numbered: "add the second one", "add the first two" and "add new avenues" add from the list, a tap
	still adds one, and "close the drawer" puts it away.
-->
<Story asChild name="Voice drawer">
	<div class="frame tall">
		<TableCanvas document={null} editable onready={ondrawerready} />
		<TableControls
			editable tool={view.tool} canUndo={view.canUndo} canRedo={view.canRedo} {adding} onadd={() => (adding = !adding)}
			ontool={(tool, geo) => api?.setTool(tool as TableTool, geo)} onundo={() => api?.undo()} onredo={() => api?.redo()} onfit={() => api?.zoomToFit()}
			voice={{ status: asking.status, level: asking.level, notice: asking.notice, correct: asking.correct, arrange: asking.arrange, commands: asking.commands, did: asking.did, thinking: asking.thinking > 0, usage: asking.usageView, words: asking.words }}
			onvoice={asking.toggle} onvoicecorrect={(on) => (asking.correct = on)} onvoicearrange={(on) => (asking.arrange = on)} onvoicecommands={(on) => (asking.commands = on)} onvoicemeter={(on) => (asking.meter = on)} onvoicewords={(words) => (asking.words = words)}
		/>
		{#if adding}
			<div class="picker">
				<BlockPicker
					search={async () => []} {similar} {pieces} {source} {like} placed={view.placed} prefer={pickerTab === 'similar' ? 'similar' : 'page'} bind:tab={pickerTab}
					numbered={asking.listening && asking.commands} onlisted={(found, busy) => (listed = { blocks: found, busy })}
					onadd={(added) => api?.addBlocks(added, undefined, { near: source })} onclose={() => (adding = false)}
				/>
			</div>
		{/if}
	</div>
</Story>

<!--
	Pieces from a block: Add with a block selected lists its page in pieces (pictures, posts, passages).
	Each one added, by a tap or dragged out to a place, is joined to the block it came from by a line (🔗 on it for a page the block links to).
-->
<Story asChild name="Pieces joined to their block">
	<div class="frame tall">
		<TableCanvas document={null} editable onready={onpiecesready} />
		<div class="picker">
			<BlockPicker
				search={async () => []} {pieces} {source} sourceFrom={pieceIds} placed={view.placed}
				onadd={(added) => api?.addBlocks(added, undefined, { near: source })}
				onaddlinked={(added, from, as) => api?.addBlocks(added, undefined, { near: source, linkFrom: from, linkAs: as })}
			/>
		</div>
	</div>
</Story>

<!--
	Lines: things are joined by plain lines. A page the block links to (added from its pieces) gets a
	solid line with 🔗 on it; something like it (added from Similar) gets a dashed line. With a line
	selected, the bar above it sets its arrowheads and whether it is solid, dashed or dotted.
-->
<Story asChild name="Lines and their settings">
	<div class="frame tall">
		<TableCanvas document={null} editable onready={onlinesready} />
		<TableControls editable tool={view.tool} canUndo={view.canUndo} canRedo={view.canRedo} geo={view.geo} ontool={(tool, geo) => api?.setTool(tool as TableTool, geo)} selection={view.selection} line={view.line} online={(change) => api?.setLine(change)} arrange={view.arrange} onselection={(action) => api?.selectionAction(action)} onundo={() => api?.undo()} onredo={() => api?.redo()} onfit={() => api?.zoomToFit()} />
	</div>
</Story>

<!--
	Live mode, adding to the table: Calm technology comes in while Mark Weiser is on the table. Each
	page's text links to the other, so they are joined by an arrow with a head at both ends and 🔗 on
	it; the bookmark beside them links to neither and is left alone.
-->
<Story asChild name="Live mode joins linked pages">
	<div class="frame tall">
		<TableCanvas document={null} editable onready={onlivelinksready} />
	</div>
</Story>

<!--
	Link, above what is selected: hovering it shows faintly the arrows it would draw, from what is
	selected to every page on the table its text links to, or whose text links to it (a head at both
	ends when each links to the other); pressing it draws them. With several selected, each pair once.
-->
<Story asChild name="Link from what is selected">
	<div class="frame tall">
		<TableCanvas document={null} editable onready={onlinkbarready} />
		<TableControls
			editable tool={view.tool} canUndo={view.canUndo} canRedo={view.canRedo} geo={view.geo} ontool={(tool, geo) => api?.setTool(tool as TableTool, geo)}
			selection={view.selection} details={view.details} ondetails={(shown) => api?.setDetails(shown)} onselection={(action) => api?.selectionAction(action)} arrange={view.arrange}
			onlinks={() => void storyLines().then((lines) => { api?.joinLines(lines); linkFound = undefined; })}
			onlinkspreview={(on) => { linkHovering = on; if (!on) api?.previewLines([]); else void storyLines().then((lines) => linkHovering && api?.previewLines(lines)); }}
			links={{ count: linkFound?.lines?.length, busy: !!linkFound && !linkFound.lines }}
			onundo={() => api?.undo()} onredo={() => api?.redo()} onfit={() => api?.zoomToFit()}
		/>
	</div>
</Story>

<!--
	Going to what is on the table: the Add menu's gray lines are the blocks on the table already. A
	click on one closes the menu, selects the block and brings it to the middle of the view. The first
	block is on the table twice: going to it again goes to the other one.
-->
<Story asChild name="Going to a block on the table">
	<div class="frame tall">
		<TableCanvas document={null} editable onready={ongoingready} />
		{#if going}
			<div class="picker">
				<BlockPicker
					search={async () => [...sample, blocks.wiki]} placed={view.placed}
					onadd={(added) => api?.addBlocks(added)}
					ongoto={(block) => { going = false; api?.goToBlock(block); }}
					onclose={() => (going = false)}
				/>
			</div>
		{:else}
			<div class="keys"><Button variant="secondary" size="sm" icon="plus" onclick={() => (going = true)}>Add</Button></div>
		{/if}
	</div>
</Story>

<!--
	Clippings: a quote can be drawn as plain text or as its page prints it (Clipping, in the bar over
	the tools while a quote is selected). Double-click the plain quote to select some of its words,
	with the device's own selection handles, and Clip sets just those down as a clipping joined to it.
	Double-clicking a clipping opens its page at the passage. Words selected in a text block clip
	too, when an arrow joins it to the block of the page they are from.
-->
<Story asChild name="Clippings">
	<div class="frame tall">
		<TableCanvas document={null} editable onready={onclippings} />
		<TableControls editable tool={view.tool} canUndo={view.canUndo} canRedo={view.canRedo} ontool={(tool, geo) => api?.setTool(tool as TableTool, geo)} selection={view.selection} details={view.details} ondetails={(shown) => api?.setDetails(shown)} clipping={view.clipping} onclipping={(on) => api?.setClipping(on)} clip={view.clip} onclip={() => api?.clipSelection()} onclipwords={(words) => api?.chooseClipWords(words)} onundo={() => api?.undo()} onredo={() => api?.redo()} onfit={() => api?.zoomToFit()} />
	</div>
</Story>

<!--
	Markdown pasted on the table, or a .md file dropped on it, is set down as a tree: a text block per
	heading and list item, an arrow to each from the heading or item it sits under. Paragraphs stay
	together under their heading, and bold, italics, code and links are kept. Paste your own to try it.
-->
<Story asChild name="Markdown tree">
	<div class="frame tall">
		<TableCanvas document={null} editable onready={onmarkdown} />
		<TableControls editable tool={view.tool} canUndo={view.canUndo} canRedo={view.canRedo} ontool={(tool, geo) => api?.setTool(tool as TableTool, geo)} selection={view.selection} onlayout={(value, scope) => { const op = layoutOp(value, scope, view.selection.map((item) => item.id)); if (op) void api?.perform(op); }} onundo={() => api?.undo()} onredo={() => api?.redo()} onfit={() => api?.zoomToFit()} />
	</div>
</Story>

<!--
	Live mode setting down Are.na saves as they come in: each is on the table as soon as the copy has
	it, named by its address while Are.na is still fetching its page, with a line over it saying which
	step it is at (received, saving a copy, reading the page, embedding text, embedding the picture)
	and for how long. Its title and picture fill in as they arrive; "Done" shows a moment, then goes.
-->
<Story asChild name="Live saves filling in">
	<div class="frame">
		<TableCanvas document={null} editable onready={(ready) => onliveready(ready)} />
	</div>
</Story>

<!-- The same saves as live mode set them down before: nothing for twelve seconds or so, then each whole block at once. -->
<Story asChild name="Live saves, as before">
	<div class="frame">
		<TableCanvas document={null} editable onready={(ready) => onliveready(ready, true)} />
	</div>
</Story>

<style>
	.frame { position: relative; width: 100%; height: 36rem; }
	.frame.tall { height: 44rem; }
	.keys { position: absolute; left: var(--space-4); bottom: calc(var(--space-4) + 4rem); }
	.bar { position: absolute; left: 50%; bottom: 5rem; transform: translateX(-50%); z-index: 3; }
	.toast { position: absolute; left: 50%; top: var(--space-4); transform: translateX(-50%); z-index: 3; }
	.picker { position: absolute; top: var(--space-4); right: var(--space-4); bottom: 5rem; width: 22rem; }
</style>
