/**
 * A voice note being taken on a table: switched on, it writes what is heard into a text block as
 * the words arrive, closes the block at a pause and starts the next below it. Two choices, kept
 * in this browser, say what happens to a finished block: `correct` has a model fix what was
 * misheard, and `arrange` joins it by an arrow to the block it follows and sets the note out as
 * a tree. A third, `commands`, hears a request to change the table ("connect these two with an
 * arrow") and carries it out instead of writing it down. Listening itself (the microphone, its
 * sources, switching on and off) is `VoiceListening`, shared with the chat's dictation. Sources
 * (`voice-source.ts`), the canvas (`VoiceCanvas`) and the model are handed in, so Storybook and
 * the tests run the same session with scripted ones.
 */
import { mightCommand, convertCommand, historyCommand, steerCommand, type SteerCommand, type ConvertCommand, type HistoryCommand, shapeCommand, VOICE_SHAPES, VOICE_SHAPE_SAID, type VoiceShape, drawerCommand, listPick, pickListed, emptyHeading, RECENT_MAX, cleanWords, learnedWords, recentLine, endsSession, addText, spendLines, usageUsd, blockText, describeOps, hear, TurnCutter, VOICE_HEARD_WORDS, VOICE_HEARD_WAIT_MS, listSplit, quickCommand, type QuickCommand, noUsage, readUsage, type VoiceUsage, type VoiceLogEntry, type SpokenBlock, type VoiceEvent, type VoiceRefineAnswer, type VoiceRefineRequest } from './voice-notes';
import { VoiceListening, keepChoices, keptChoices } from './voice-listening.svelte';
import type { VoiceSource, VoiceWordsStore } from './voice-source';
import type { VoiceCanvas } from './components/tables/canvas/textBlocks';

/**
 * The table's Add drawer, as a voice note uses it: opened on what is like the selection, and what
 * it lists added by place or by name.
 */
export interface VoiceDrawer {
	/**
	 * Opens the drawer on what is like the selection (`similar`), or on the selected block's page in
	 * pieces (`pieces`). False when nothing is selected that it could be asked of; a string says why
	 * it can't be done here.
	 */
	show(list: 'similar' | 'pieces'): boolean | string;
	/** Whether the drawer is showing. */
	open(): boolean;
	/** The titles of the lines that can be added, top to bottom, once the list has finished loading. */
	listed(): Promise<string[]>;
	/** The same as they stand now, or nothing while the list is loading. */
	loaded(): string[] | undefined;
	/** Adds the lines at these places in `listed`; answers how many were added. */
	add(places: number[]): number;
	close(): void;
}

export interface VoiceOptions {
	/** The table's Add drawer; left out, "show similar items" is a note like any other. */
	drawer?: () => VoiceDrawer | undefined;
	/** The open table's canvas; undefined until it has loaded. */
	canvas: () => VoiceCanvas | undefined;
	/** The ways to listen, best first. */
	sources: () => VoiceSource[];
	/** Asks a model about a finished block; resolves `null` when none can be asked. */
	refine?: (request: VoiceRefineRequest) => Promise<VoiceRefineAnswer | null>;
	/** Takes a line for the log (when the note starts, each passage with its timings and what was made of it, when it ends). */
	log?: (entry: VoiceLogEntry) => void;
	/** The owner's known words as the site keeps them, the same on every device. Left out, they stay in this browser. */
	wordsStore?: VoiceWordsStore;
	/** Where the choices are remembered; left out, they last as long as the page. */
	storage?: Pick<Storage, 'getItem' | 'setItem'>;
	/**
	 * Whose voice this is, when it isn't the owner's own: a guest on a call at the table, by the
	 * name they go by there. Their notes carry the name, the log and the kept chat say who spoke,
	 * and their session never moves the owner's selection or switches itself off for quiet.
	 */
	speaker?: { name: string };
	/** Where what this session uses is counted, when another session keeps the tally (the owner's, for a guest's). */
	account?: (add: (usage: VoiceUsage) => VoiceUsage) => void;
	/**
	 * Runs one finished passage's changes to the table at a time across every session writing on
	 * it, so two people speaking at once don't set things out over each other.
	 */
	turn?: <T>(work: () => Promise<T>) => Promise<T>;
	/**
	 * Where a voice note written as one transcript (`shape: 'transcript'`) goes: the call's block on
	 * a call, or one of its own. Left out, or answering nothing, notes are blocks as before.
	 */
	transcript?: () => TranscriptSink | undefined;
	/**
	 * On a call, the call's own block, which keeps everything said whatever the notes are written as:
	 * words show in it as they arrive, and each passage that became a note is added as it reads once tidied.
	 */
	record?: () => TranscriptSink | undefined;
	/** The owner's name, for their passages in a transcript; a guest's is `speaker`. */
	name?: () => string;
}

/** A transcript block as a voice note writes into it (`$lib/transcript`, `canvas/transcriptBlocks`). */
export interface TranscriptSink {
	/** Words still arriving from someone; empty when there are none. */
	live(by: string, words: string): void;
	/** A finished passage, at the time it began; answers its place, for a correction to find it. */
	add(by: string, text: string, said: number): number;
	/** A correction of the passage at that place, kept only while it still reads as heard. */
	rewrite(place: number, heard: string, text: string): void;
	/** A passage is being tidied by a model (+1), or is done (-1). */
	thinking(change: number): void;
}

const KEY = 'tables-voice';
/** The calendar month's usage, kept in this browser: `{ month, usage }`. */
const USAGE_KEY = 'tables-voice-usage';
/** The known words, kept in this browser. */
const WORDS_KEY = 'tables-voice-words';
/** What new notes are written as, kept in this browser. */
const SHAPE_KEY = 'tables-voice-shape';
const thisMonth = () => new Date().toISOString().slice(0, 7);

export class VoiceNotes extends VoiceListening {
	/** What the last spoken command did, in a few words; a new object each time, so saying the same twice shows twice. */
	did = $state<{ text: string } | undefined>();
	#correct = $state(true);
	#arrange = $state(false);
	/** A mind map's notes are short points with their details under them; off, they keep the words as said (Casey, 2026-12-03). */
	#summarize = $state(true);
	#commands = $state(true);
	#meter = $state(false);
	#shape = $state<VoiceShape>('auto');
	/**
	 * Started by joining a call rather than by hand: everything said goes into the call's block
	 * only, as a transcript, and no notes are made of it. Switching off ends it.
	 */
	forCall = $state(false);
	/** "New topic" was said: the next note starts a tree of its own, whatever a model thinks it follows. */
	#loose = false;
	/** How many times "up", "left", "new topic"… have moved the voice note: a note said before a move doesn't move it back once it settles. */
	#moves = 0;
	/** What the canvas was last told to show of where the next words land, so it is told only of changes. */
	#steered = '';
	/** What voice notes have used since this page opened, and this calendar month in this browser. */
	usage = $state<VoiceUsage>(noUsage());
	month = $state<VoiceUsage>(noUsage());
	/** Words the speaker uses, spelled their way: told to the model with every passage. Kept in this browser. */
	#words = $state<string[]>([]);
	#synced = false;
	/** Finished blocks a model is still considering: corrected, or taken as a command. */
	thinking = $state(0);
	/** A head start: the question asked of a model when the speaker had probably finished, kept if they had. */
	#early: { id: string; text: string; answer: Promise<VoiceRefineAnswer | null>; took: { ms: number; failed: string; anchor?: string; blank?: string; loose?: boolean; picked?: boolean; moves?: number; fixed?: boolean; placing?: Promise<void>; words?: string } } | undefined;
	#clock: ReturnType<typeof setInterval> | undefined;
	/** Which voice note this is, so one that has ended doesn't select its blocks during the next. */
	#note = 0;
	/** For the log: this voice note's name, when it began, its passages counted, and the times of the one being spoken. */
	#trace = '';
	#began = 0;
	#passages = 0;
	#spoke = 0;
	#likely = 0;
	/** Lets a long turn go a few sentences at a time (`TurnCutter`). */
	#cutter = new TurnCutter();
	/** Someone else’s words waiting for more (`#wait`): when they go anyway. */
	#holding: ReturnType<typeof setTimeout> | undefined;
	/** The words of the draft as last written. */
	#drafted = '';
	#tally = { likely: 0, early: 0, notes: 0, commands: 0 };
	#counted = 0;
	/** A sticky a command made with nothing in it: what is said next is written there. */
	#blank: string | undefined;
	/** When what is waiting is a heading made with no words: its `#`s, which the words keep. */
	#heading = '';
	/** Stickies this voice note made or filled: part of its map, though they aren't text blocks. */
	#made: string[] = [];
	/** The trees of this voice's map when it was last looked back over, so it is asked again only once they change. */
	#grouped = '';
	/** What was said and done lately in this voice note, a line each: what "it" and "the other direction" are read against. */
	#recent: string[] = [];
	/** Where the voice note is working: the item it keeps selected, so the next thing said has somewhere to go. */
	#focus: string | undefined;
	/**
	 * Where another voice (a guest, a lecture's shared sound) is working in its own map: the node its
	 * last note hung from, kept here rather than in the selection, which is the owner's.
	 */
	#topic: string | undefined;
	/** Blocks made stickies after they were spoken, by the id they had as text. */
	#became = new Map<string, string>();
	/** Blocks that were wholly a command, and so taken away. */
	#gone = new Set<string>();
	/** Blocks of this voice note that an undo took away, which a redo may bring back. */
	#undone = new Set<string>();
	/** Each conversion made aloud, as what a thing was and became: an undo or redo may put either back. */
	#swaps: [was: string, now: string][] = [];

	#options: VoiceOptions;
	#block: SpokenBlock = { settled: '', partial: '' };
	/** The block being written, the one before it, and every block of this note, by id. */
	#writing: string | undefined;
	/** The node the draft being spoken will hang from, shown joined to it while the words arrive. */
	#draftFrom: string | undefined;
	#last: { id: string; text: string } | undefined;
	#session: string[] = [];
	/** Finished blocks are placed one at a time, in the order they were spoken. */
	#settling: Promise<void> = Promise.resolve();

	constructor(options: VoiceOptions) {
		super(options.sources);
		this.#options = options;
		if (options.speaker) this.idles = false;
		const kept = keptChoices(options.storage, KEY);
		this.#correct = kept.correct ?? this.#correct;
		this.#arrange = kept.arrange ?? this.#arrange;
		this.#summarize = kept.summarize ?? this.#summarize;
		this.#commands = kept.commands ?? this.#commands;
		this.#meter = kept.meter ?? this.#meter;
		try { this.#words = cleanWords(JSON.parse(options.storage?.getItem(WORDS_KEY) ?? '[]')); } catch { /* nothing kept */ }
		try { const shape = options.storage?.getItem(SHAPE_KEY) as VoiceShape | null | undefined; if (shape && VOICE_SHAPES.includes(shape)) this.#shape = shape; } catch { /* nothing kept */ }
		try {
			const spent = JSON.parse(options.storage?.getItem(USAGE_KEY) ?? 'null') as { month?: unknown; usage?: unknown } | null;
			if (spent?.month === thisMonth()) this.month = readUsage(spent.usage);
		} catch { /* nothing kept */ }
	}

	get correct() { return this.#correct; }
	set correct(value: boolean) { this.#correct = value; this.#keep(); }
	get arrange() { return this.#arrange; }
	set arrange(value: boolean) { this.#arrange = value; this.#keep(); }
	/** Whether a mind map's notes are summaries (points, details under them) or the words as said. */
	get summarize() { return this.#summarize; }
	set summarize(value: boolean) { this.#summarize = value; this.#keep(); }
	get commands() { return this.#commands; }
	set commands(value: boolean) { this.#commands = value; this.#keep(); }
	/** Whether the running cost shows beside the microphone. */
	get meter() { return this.#meter; }
	set meter(value: boolean) { this.#meter = value; this.#keep(); }

	/**
	 * What new notes are: text blocks, stickies, or (`auto`) whichever each is added from, so a note
	 * said about a sticky is a sticky. Chosen in the menu or aloud ("use stickies"), and remembered.
	 */
	get shape() { return this.#shape; }
	set shape(value: VoiceShape) {
		this.#shape = value;
		try { this.#options.storage?.setItem(SHAPE_KEY, value); } catch { /* private window */ }
	}

	/** Whether finished notes are joined and set out as a tree: asked for, or the table is a mind map. */
	#arranging(canvas: VoiceCanvas) { return this.#arrange || canvas.mindMap(); }

	/** This voice note's own map: what it said and made, by id. */
	#mine(): Set<string> {
		return new Set([...this.#session, ...this.#made].filter((id) => !this.#gone.has(id)));
	}

	/**
	 * Tells the canvas to show where the next words will land (a ring on the node being built from,
	 * and the place the next note takes), or to stop. A guest's voice never moves the owner's.
	 */
	#steer() {
		const canvas = this.#options.canvas();
		if (!canvas || this.#options.speaker) return;
		// The draft being spoken, and what it hangs from: drawn joined, with the place after it, until the pause sets it down.
		const state = this.listening ? { ...(this.#writing ? { draft: this.#writing, ...(this.#draftFrom ? { from: this.#draftFrom } : {}) } : {}) } : undefined;
		const key = JSON.stringify(state ?? null);
		if (key === this.#steered) return;
		this.#steered = key;
		canvas.steer(state);
	}

	/**
	 * The node a draft is written beside, in the place its first child would take: the one thing
	 * selected (by hand, aloud, or by the voice note keeping its place), while the notes make a tree.
	 */
	#under(canvas: VoiceCanvas, own: string | undefined): string | undefined {
		if (this.#loose || !this.#arranging(canvas)) return undefined;
		// Another voice builds its own map: its next words are drawn where its last note went, never where the owner is pointing.
		if (this.#options.speaker) return this.#topic && this.#topic !== own && canvas.kind(this.#topic) ? this.#topic : undefined;
		const chosen = canvas.selected();
		return chosen.length === 1 && chosen[0] !== own ? chosen[0] : undefined;
	}

	/**
	 * "Up", "go left", "down twice": the voice note moves onto another node of the map, and the next
	 * note hangs from it. "Go deeper" moves onto the note just said, so what follows hangs under it;
	 * "stay here" keeps the ring where it is. "New topic": the
	 * selection is let go and the next note starts a tree of its own. Answers what was done.
	 */
	#steerBy(canvas: VoiceCanvas, command: SteerCommand): string {
		if (command.kind === 'grow') {
			// "Go deeper" builds under what was just said: the ring moves onto it, once. "Stay here" leaves it.
			const last = this.#last && !this.#gone.has(this.#last.id) ? this.#last.id : undefined;
			if (command.grow === 'branch') return 'Staying here';
			if (!last) return 'Nothing said yet to go under';
			this.#moves++;
			this.#loose = false;
			this.#focus = last;
			canvas.show([last], false);
			return `Under “${this.#last!.text.length > 32 ? `${this.#last!.text.slice(0, 30)}…` : this.#last!.text}”`;
		}
		if (command.kind === 'new') {
			this.#moves++;
			this.#focus = undefined;
			this.#last = undefined;
			this.#loose = true;
			canvas.show([], false);
			return 'Next note starts a new topic';
		}
		const chosen = canvas.selected();
		const start = chosen.length === 1 ? chosen[0] : this.#focus ?? (this.#last && !this.#gone.has(this.#last.id) ? this.#last.id : undefined);
		if (!start) return 'Select a note to move from';
		let at = start;
		for (let step = 0; step < command.times; step++) {
			const next = canvas.step(at, command.direction);
			if (!next) break;
			at = next;
		}
		if (at === start) return `Nothing ${command.direction === 'left' ? 'it hangs from' : command.direction === 'right' ? 'hangs from it' : `${command.direction} from here`}`;
		this.#moves++;
		this.#loose = false;
		this.#focus = at;
		canvas.show([at], false);
		const words = canvas.texts(500).find((item) => item.id === at)?.text ?? '';
		// What is said next follows on from here: going deeper, it hangs from this node.
		this.#last = { id: at, text: words };
		return words ? `On “${words.length > 32 ? `${words.slice(0, 30)}…` : words}”` : 'Moved';
	}

	/**
	 * A finished note made the shape it should be: the one chosen, or the shape of what it is added
	 * from. A sticky is another thing on the table than the text block the words arrived in, so the
	 * voice note is told its new id, which is returned.
	 */
	#cast(canvas: VoiceCanvas, id: string, from: string | null | undefined): string {
		const as = this.#shape === 'auto' ? (from && canvas.kind(from) === 'note' ? 'note' : 'text') : this.#shape === 'transcript' ? 'text' : this.#shape;
		const made = as === 'note' ? canvas.recast(id, as) : undefined;
		if (!made) return id;
		this.#became.set(id, made);
		this.#rename(id, made);
		this.#made.push(made);
		return made;
	}

	/** A block of this voice note is another thing on the table now: everything that named it names that. */
	#rename(was: string, now: string) {
		this.#session = this.#session.map((one) => (one === was ? now : one));
		this.#made = this.#made.map((one) => (one === was ? now : one));
		if (this.#last?.id === was) this.#last = { ...this.#last, id: now };
		if (this.#focus === was) this.#focus = now;
		if (this.#topic === was) this.#topic = now;
	}

	/**
	 * "Turn all the stickies into text", "make this a sticky": text blocks and stickies made the
	 * other, where they stand. "This" is what is selected, else the note just spoken. Answers what was done.
	 */
	async #convert(canvas: VoiceCanvas, command: ConvertCommand): Promise<string> {
		let ids: string[] | undefined;
		if (command.scope === 'these') {
			// What the voice note selected itself, to show where it is working, is not the speaker pointing.
			const chosen = canvas.selected().filter((id) => canvas.kind(id) && id !== this.#focus);
			ids = chosen.length ? chosen : this.#last && !this.#gone.has(this.#last.id) ? [this.#last.id] : [];
			if (!ids.length) return 'Select what to convert';
		}
		const made = canvas.convert(command.to, ids);
		for (const [was, now] of made) {
			for (const [first, then] of this.#became) if (then === was) this.#became.set(first, now);
			this.#became.set(was, now);
			this.#rename(was, now);
			this.#swaps.push([was, now]);
		}
		// Stickies are larger than their words and text smaller: the map is set out again around them.
		const among = [...this.#session.filter((id) => !this.#gone.has(id)), ...this.#made];
		if (made.length && this.#arranging(canvas) && among.length) await canvas.map(among.at(-1)!, among);
		const kind = command.to === 'note' ? (made.length === 1 ? 'sticky' : 'stickies') : made.length === 1 ? 'text block' : 'text blocks';
		return made.length ? `Made ${made.length} ${kind}` : command.to === 'note' ? 'No text to make stickies' : 'No stickies to make text';
	}

	/** "Undo", "redo twice": steps through the table's history, after which the voice note looks again at which of its blocks are there. */
	#history(canvas: VoiceCanvas, command: HistoryCommand): string {
		const taken = canvas.history(command.kind, command.times);
		const left = new Map(canvas.texts(500).map((item) => [item.id, item.text]));
		// A block made a sticky is what it was before again, or after a redo the sticky once more.
		for (const [was, now] of command.kind === 'undo' ? [...this.#swaps].reverse() : this.#swaps) {
			if (left.has(was) && !left.has(now)) { this.#became.delete(was); this.#rename(now, was); }
			else if (left.has(now) && !left.has(was)) { this.#became.set(was, now); this.#rename(was, now); }
		}
		for (const id of this.#undone) {
			if (!left.has(id)) continue;
			this.#undone.delete(id);
			this.#gone.delete(id);
			this.#session.push(id);
		}
		for (const id of this.#session) if (!left.has(id)) { this.#undone.add(id); this.#gone.add(id); }
		this.#session = this.#session.filter((id) => !this.#gone.has(id));
		if (!this.#last || this.#gone.has(this.#last.id) || command.kind === 'redo') {
			const id = this.#session.at(-1);
			this.#last = id ? { id, text: left.get(id) ?? '' } : undefined;
		}
		if (this.#focus && !left.has(this.#focus)) this.#focus = undefined;
		const did = command.kind === 'undo' ? 'Undid' : 'Redid';
		return taken ? (taken === 1 ? `${did} 1 step` : `${did} ${taken} steps`) : `Nothing to ${command.kind}`;
	}

	/** What a block is called now, if it has been made a sticky since it was named. */
	#now<T extends string | null | undefined>(id: T): T | string { return (id && this.#became.get(id)) || id; }

	/** The known words, as the control lists them; setting them keeps them. */
	get words() { return this.#words; }
	set words(value: string[]) {
		const before = this.#words, after = cleanWords(value);
		const has = (list: string[], word: string) => list.some((one) => one.toLowerCase() === word.toLowerCase());
		this.#hold(after);
		// The site is told what was added and taken out, not the whole list, so another device's words aren't undone.
		const add = after.filter((word) => !has(before, word)), remove = before.filter((word) => !has(after, word));
		if (add.length || remove.length) void this.#options.wordsStore?.change(add, remove).then((kept) => { if (kept) this.#hold(kept); });
	}

	/** The list as it now stands, with a copy in this browser for the next visit's first moments. */
	#hold(words: string[]) {
		this.#words = cleanWords(words);
		try { this.#options.storage?.setItem(WORDS_KEY, JSON.stringify(this.#words)); } catch { /* private window */ }
	}

	/**
	 * Fetches the known words from the site: once the owner is known, and again whenever a voice
	 * note starts, so a word added on another device is there. Words this browser had kept before
	 * the site did are handed over the first time.
	 */
	async syncWords() {
		const store = this.#options.wordsStore;
		const kept = await store?.load();
		if (!store || !kept) return;
		const has = (word: string) => kept.some((one) => one.toLowerCase() === word.toLowerCase());
		const mine = this.#synced ? [] : this.#words.filter((word) => !has(word));
		this.#synced = true;
		this.#hold(mine.length ? (await store.change(mine, [])) ?? kept : kept);
	}

	/** A hand edit of something on the table: a word it corrected is a word to know (`learnedWords`). Returns what was learnt. */
	learn(before: string, after: string): string[] {
		const learnt = learnedWords(before, after, this.#words);
		if (learnt.length) this.words = [...learnt, ...this.#words];
		return learnt;
	}

	/** The usage as the control shows it. */
	get usageView() { return { lines: spendLines(this.usage), usd: usageUsd(this.usage), monthUsd: usageUsd(this.month), shown: this.#meter }; }

	/** Adds to both tallies and keeps the month's. */
	#spend(add: (usage: VoiceUsage) => VoiceUsage) {
		if (this.#options.account) return this.#options.account(add);
		this.account(add);
	}

	/** Adds to the tallies; a guest's session on a call counts what it uses here, on the owner's. */
	account(add: (usage: VoiceUsage) => VoiceUsage) {
		this.usage = add(this.usage);
		this.month = add(this.month);
		try { this.#options.storage?.setItem(USAGE_KEY, JSON.stringify({ month: thisMonth(), usage: this.month })); } catch { /* private window */ }
	}

	/** Counts the time listened since it was last counted, to whichever source is listening. */
	#tick() {
		const now = Date.now(), seconds = this.#counted ? (now - this.#counted) / 1000 : 0;
		this.#counted = now;
		if (seconds <= 0) return;
		const paid = this.via === 'worker';
		// A source that is neither the Worker's model nor the browser's dictation (a story's script) uses nothing.
		if (!paid && this.via !== 'browser') return;
		this.#spend((usage) => (paid ? { ...usage, speech: { ...usage.speech, seconds: usage.speech.seconds + seconds } } : { ...usage, browser: usage.browser + seconds }));
	}

	#keep() {
		keepChoices(this.#options.storage, KEY, { correct: this.#correct, arrange: this.#arrange, summarize: this.#summarize, commands: this.#commands, meter: this.#meter });
	}

	protected begin() {
		this.#block = { settled: '', partial: '' };
		this.#writing = this.#last = undefined;
		this.#session = [];
		this.#gone.clear();
		this.#undone.clear();
		this.#swaps = [];
		this.#became.clear();
		this.did = undefined;
		this.#early = undefined;
		this.#blank = undefined;
		this.#made = [];
		this.#recent = [];
		this.#focus = undefined;
		this.#topic = undefined;
		this.#loose = false;
		this.#note++;
		this.#trace = Math.random().toString(36).slice(2, 10);
		this.#began = Date.now();
		this.#passages = this.#spoke = this.#likely = 0;
		this.#cutter = new TurnCutter();
		clearTimeout(this.#holding);
		this.#holding = undefined;
		this.#tally = { likely: 0, early: 0, notes: 0, commands: 0 };
	}

	/** A line for the log, named for this voice note and timed from its start. */
	/** The last reason starting failed, so it is logged once. */
	#failed = '';

	#log(kind: string, entry: VoiceLogEntry = {}) {
		try { this.#options.log?.({ kind, note: this.#trace, at_ms: Date.now() - this.#began, ...(this.#options.speaker ? { speaker: this.#options.speaker.name } : {}), ...entry }); } catch { /* the log is never worth an error */ }
	}

	protected odd(what: string) { this.#log('odd', { what }); }

	async start() {
		void this.syncWords();
		await super.start();
		if (this.status !== 'listening') {
			// Why it couldn't start goes in the log once (a guest on a call is tried again every few seconds).
			if (this.notice && this.notice !== this.#failed) this.#log('start_failed', { notice: this.notice });
			this.#failed = this.notice;
			this.forCall = false;
			return;
		}
		this.#failed = '';
		// Time listened is counted every few seconds, to whichever source is listening.
		clearInterval(this.#clock);
		this.#log('start', { via: this.via, correct: this.#correct, arrange: this.#arrange, summarize: this.#summarize, commands: this.#commands, shape: this.#shape, call_block: !!this.#options.record?.(), for_call: this.forCall, page: typeof location === 'undefined' ? '' : location.pathname });
		this.#counted = Date.now();
		this.#clock = setInterval(() => this.#tick(), 5000);
		this.#steer();
	}

	stop(reason = '') {
		if (!this.listening) return;
		clearInterval(this.#clock);
		if (this.status === 'listening') this.#tick();
		this.#counted = 0;
		const starting = this.status === 'starting';
		// Switching off keeps what was being said as a block (`heard` is told of a last pause).
		super.stop(reason);
		this.forCall = false;
		this.#steer();
		// Once everything has settled, what this voice note added is selected, to be moved or removed as one.
		const canvas = this.#options.canvas(), note = this.#note;
		void this.#settling.then(() => {
			const kept = this.#session.filter((id) => !this.#gone.has(id));
			if (note === this.#note) this.#log('stop', { reason: reason || (starting ? 'switched off while starting' : 'switched off'), notice: this.notice, passages: this.#passages, kept: kept.length, likely: this.#tally.likely, early_used: this.#tally.early, notes: this.#tally.notes, commands: this.#tally.commands });
			if (!canvas || note !== this.#note || this.listening || !kept.length || this.#options.speaker) return;
			canvas.show(kept, false);
			this.did = { text: `Added ${kept.length === 1 ? '1 note' : `${kept.length} notes`}` };
		});
	}

	/**
	 * "Select the pricing note" and "focus on the last one" are acted on as they are heard, with no
	 * model: the selection follows the words while they arrive. Returns what was shown.
	 */
	#quick(canvas: VoiceCanvas, text: string, own: string | undefined, settled: boolean): QuickCommand | null {
		// "Show me similar things" is for the drawer, not a search for the word "similar".
		if (!this.#commands || this.#options.speaker || (this.#options.drawer?.() && drawerCommand(text))) return null;
		const found = quickCommand(text, canvas.texts(200).filter((item) => item.id !== own), this.#session);
		// Selecting follows every word; zooming waits for the passage to end, so the view moves once.
		// A selection asked for aloud is the speaker pointing, even at what the voice note had selected itself.
		if (found) this.#focus = undefined;
		if (found) canvas.show(found.ids, settled && found.kind === 'focus');
		return found;
	}

	/**
	 * A passage meant for the Add drawer, as something to do once what was said before it has settled:
	 * "show similar items" opens it on what is like the selection (the note just spoken, when nothing
	 * else is selected), "get context" on the selected block's page in pieces, and with it showing "add the second one", "add the first three" or "add" and
	 * a line's name adds from its list. `null` when the passage is none of these. Resolves to what was done.
	 */
	#drawer(canvas: VoiceCanvas, text: string): (() => Promise<string>) | null {
		const drawer = this.#options.drawer?.();
		if (!drawer) return null;
		const what = drawerCommand(text);
		if (what === 'similar' || what === 'pieces') {
			return async () => {
				let shown = drawer.show(what);
				// Nothing selected: the last thing said is what to find the like of.
				if (what === 'similar' && shown === false && this.#last && !this.#gone.has(this.#last.id)) {
					this.#focus = this.#last.id;
					canvas.show([this.#last.id], false);
					shown = drawer.show(what);
				}
				if (typeof shown === 'string') return shown;
				return what === 'similar' ? (shown ? 'Showing similar' : 'Select something to find the like of') : shown ? 'Showing its pieces' : 'Select a post, link or page to see its pieces';
			};
		}
		if (!drawer.open()) return null;
		if (what === 'close') return async () => (drawer.close(), 'Closed');
		const pick = listPick(text);
		if (!pick) return null;
		// "Add" and words no line answers to, with the list there to see: not the drawer's, and a model may make more of it.
		const there = 'name' in pick ? drawer.loaded() : undefined;
		if (there && !pickListed(pick, there).length) return null;
		return async () => {
			const titles = await drawer.listed();
			const places = pickListed(pick, titles);
			const added = places.length ? drawer.add(places) : 0;
			if (!added) return !titles.length ? 'Nothing listed to add' : 'name' in pick ? `Nothing listed is called “${pick.name.join(' ')}”` : `Only ${titles.length} listed`;
			this.#recent.push(recentLine(text, []));
			return added === 1 ? `Added “${titles[places[0]].slice(0, 40)}”` : `Added ${added}`;
		};
	}

	protected heard(event: VoiceEvent) {
		this.#heard(event);
		// The draft stands where the next note goes, joined to what it hangs from; the place moves on past it.
		this.#steer();
	}

	#heard(event: VoiceEvent) {
		clearTimeout(this.#holding);
		// A transcript or a call's record keeps a turn whole; notes on the canvas take a long one a few sentences at a time.
		if (this.#shape === 'transcript' || this.forCall) return this.#onePassage(event);
		for (const one of this.#cutter.feed(event)) this.#onePassage(one);
	}

	/**
	 * Someone else's words (a lecture, a guest) made into a mind map are held across their pauses
	 * until there is a point's worth (`VOICE_HEARD_WORDS`), so notes are taken on what they said
	 * rather than a block written for every breath. Still held after `VOICE_HEARD_WAIT_MS` of quiet,
	 * or when listening stops, they go as they are. Answers whether this break is held.
	 */
	#wait(event: VoiceEvent, text: string): boolean {
		if (!this.#options.speaker || event.type !== 'break' || !this.listening || !this.#correct) return false;
		const canvas = this.#options.canvas();
		if (!canvas || !this.#arranging(canvas)) return false;
		if (text.split(/\s+/).filter(Boolean).length >= VOICE_HEARD_WORDS) return false;
		this.#holding = setTimeout(() => { this.#holding = undefined; this.#onePassage({ type: 'break' }, true); this.#steer(); }, VOICE_HEARD_WAIT_MS);
		return true;
	}

	#onePassage(event: VoiceEvent, waited = false) {
		// Written as one transcript: every word goes into it, nothing becomes a block of its own.
		const sink = this.#shape === 'transcript' ? this.#options.transcript?.() : this.forCall ? this.#options.record?.() : undefined;
		if (sink) return this.#transcribe(sink, event);
		// Listening for a call makes no notes, even in the moment before the call's block is there.
		if (this.forCall) return;
		const canvas = this.#options.canvas();
		if (!canvas) return;
		const heard = hear(this.#block, event);
		const block = heard.block, text = blockText(block);
		// A pause in someone else's talk before they have made a point: the words wait for more.
		const done = heard.done && (waited || !this.#wait(event, text));
		this.#block = block;
		// "Undo" and "redo" are never written down, even as a draft: a draft is an edit, and an edit ends what redo could bring back.
		const again = this.#commands && text ? historyCommand(text) : null;
		// "Up", "go deeper", "new topic" move where notes go; they aren't written down either, so the draft doesn't jump about.
		const steer = this.#commands && text && !this.#options.speaker ? steerCommand(text) : null;
		const record = this.#options.record?.();
		if (record && !done && text && !again && !steer) record.live(this.#by(), text);
		if (record && done) record.live(this.#by(), '');
		if (text && event.type !== 'break' && !((again || steer) && !this.#writing)) {
			const fresh = !this.#writing;
			// The ring is wherever the selection is: picked another node mid-sentence, the draft has moved there (`installVoiceFollow`).
			if (fresh || this.#under(canvas, this.#writing)) this.#draftFrom = this.#under(canvas, this.#writing);
			this.#writing = canvas.write(this.#writing, text, this.#loose ? undefined : this.#last?.id, this.#options.speaker?.name, this.#draftFrom);
			this.#drafted = text;
			// Words still arriving are drawn faint: they are a draft until the pause settles them.
			if (fresh) { canvas.pending(this.#writing, true); this.#passages++; this.#spoke = Date.now(); this.#likely = 0; }
			if (this.#quick(canvas, text, this.#writing, false) && event.type === 'likely') return;
		}
		// Probably finished: the model is asked now, and the answer is waiting if the pause confirms it.
		if (event.type === 'likely' && text && this.#writing && this.#early?.text !== text && !(this.#options.speaker && text.split(/\s+/).length < VOICE_HEARD_WORDS)) {
			const id = this.#writing, how = { correct: this.#correct, arrange: this.#arranging(canvas), commands: this.#commands, session: [...this.#session, id] };
			const took = { ms: 0, failed: '' };
			this.#likely = Date.now();
			this.#tally.likely++;
			this.#early = { id, text, took, answer: this.#ask(canvas, { id, text }, this.#last, how, took) };
		}
		if (!done) return;
		const paused = Date.now();
		/** When the passage began, for the call's record. */
		const said = this.#spoke || paused;
		if (again) {
			if (this.#writing) canvas.remove(this.#writing);
			else this.#passages++;
			this.#writing = undefined;
			this.#block = { settled: '', partial: '' };
			const n = this.#passages;
			// In turn: what was said before it has settled by the time it is taken back.
			this.#settling = this.#settling.then(() => {
				this.did = { text: this.#history(canvas, again) };
				this.#tally.commands++;
				this.#log('passage', { n, heard: text, spoke_ms: 0, was: `${again.kind}, without a model`, did: this.did.text });
			});
			return;
		}
		if (steer) {
			if (this.#writing) canvas.remove(this.#writing);
			else this.#passages++;
			this.#writing = undefined;
			this.#block = { settled: '', partial: '' };
			// At once, from what is selected now: the speaker steers by what they see.
			this.did = { text: this.#steerBy(canvas, steer) };
			this.#tally.commands++;
			this.#log('passage', { n: this.#passages, heard: text, spoke_ms: 0, was: 'steer, without a model', did: this.did.text });
			return;
		}
		if (!this.#writing || this.#under(canvas, this.#writing)) this.#draftFrom = this.#under(canvas, this.#writing);
		const id = this.#writing ?? canvas.write(undefined, text, this.#loose ? undefined : this.#last?.id, this.#options.speaker?.name, this.#draftFrom);
		const drafted = this.#draftFrom;
		this.#draftFrom = undefined;
		// For the log: which passage this is, how long it was spoken for, and how long before the pause the model was asked.
		const passage: VoiceLogEntry = { n: this.#passages, heard: text, spoke_ms: this.#spoke ? paused - this.#spoke : 0, ...(this.#likely ? { head_start_ms: paused - this.#likely } : {}), ...(event.type === 'break' && !this.listening ? { cut_off: true } : {}), ...(event.type === 'break' && event.midTurn ? { mid_turn: true } : {}) };
		// "That's all": the voice note is over, and those words aren't part of it.
		if (this.#commands && endsSession(text)) {
			canvas.remove(id);
			this.#writing = undefined;
			this.#block = { settled: '', partial: '' };
			this.#log('passage', { ...passage, was: 'that’s all' });
			return this.stop();
		}
		// "Use stickies", "switch to text", "match what I'm adding from": what new notes are from here on.
		const shape = this.#commands ? shapeCommand(text) : null;
		if (shape) {
			canvas.remove(id);
			this.#writing = undefined;
			this.#block = { settled: '', partial: '' };
			// In turn: what was said before this is still the shape it was said in.
			this.#settling = this.#settling.then(() => {
				this.shape = shape;
				this.did = { text: VOICE_SHAPE_SAID[shape] };
				this.#tally.commands++;
				this.#log('passage', { ...passage, was: 'shape, without a model', did: this.did.text });
			});
			return;
		}
		// "Turn all the stickies into text", "make this a sticky": done in turn, with no model.
		const convert = this.#commands ? convertCommand(text) : null;
		if (convert) {
			canvas.remove(id);
			this.#writing = undefined;
			this.#block = { settled: '', partial: '' };
			this.#settling = this.#settling.then(async () => {
				this.did = { text: await this.#convert(canvas, convert) };
				this.#tally.commands++;
				this.#recent.push(recentLine(text, []));
				this.#log('passage', { ...passage, was: 'convert, without a model', did: this.did.text });
			});
			return;
		}
		// "Show similar items", and "add the second one" of what the drawer lists: the drawer's, done in turn, with no model.
		const asked = this.#commands ? this.#drawer(canvas, text) : null;
		if (asked) {
			canvas.remove(id);
			this.#writing = undefined;
			this.#block = { settled: '', partial: '' };
			this.#settling = this.#settling.then(asked).then((did) => {
				this.did = { text: did };
				this.#tally.commands++;
				this.#log('passage', { ...passage, was: 'drawer, without a model', did });
			}).catch((error) => this.#log('passage', { ...passage, was: 'failed', error: String((error as Error)?.message ?? error) }));
			return;
		}
		// All of it was "select…" or "focus on…", and something answered: done already, nothing to write down or ask.
		const quick = this.#quick(canvas, text, id, true);
		if (quick) {
			canvas.remove(id);
			this.#writing = undefined;
			this.#block = { settled: '', partial: '' };
			this.did = { text: `${quick.kind === 'focus' ? 'Went to' : 'Selected'} ${quick.ids.length === 1 ? '1 block' : `${quick.ids.length} blocks`}` };
			this.#log('passage', { ...passage, was: `${quick.kind}, without a model`, did: this.did.text });
			return;
		}
		const before = this.#last;
		this.#last = { id, text };
		this.#session.push(id);
		this.#writing = undefined;
		this.#block = { settled: '', partial: '' };
		const how = { correct: this.#correct, arrange: this.#arranging(canvas), commands: this.#commands, session: [...this.#session] };
		// The model is asked at once, not after the blocks before this one have settled; answers are still applied in the order spoken.
		const early = this.#early?.id === id && this.#early.text === text ? this.#early : undefined;
		this.#early = undefined;
		if (early) this.#tally.early++;
		const took: { ms: number; failed: string; anchor?: string; blank?: string; loose?: boolean; picked?: boolean; moves?: number; fixed?: boolean; placing?: Promise<void>; words?: string } = early?.took ?? { ms: 0, failed: '' };
		took.moves = this.#moves;
		this.#place(canvas, id, drafted, how, took);
		const answer = early?.answer ?? this.#ask(canvas, { id, text }, before, how, took);
		if (this.#options.refine && (how.correct || how.commands || how.arrange)) {
			this.thinking++;
			canvas.pending(id, true);
		}
		this.#settling = this.#settling
			.then(() => (this.#options.turn ?? ((work) => work()))(async () => {
				const made = await this.#finish(canvas, { id, text }, before, how, answer, took);
				// Another voice's map is looked back over once a passage is down, while nothing else is being written.
				if (how.arrange) await this.#regroup(canvas);
				return made;
			}))
			.then((made) => {
				// The call's record keeps what became a note, as it reads now: a command isn't something said in the meeting.
				if (took.words && String(made.was).startsWith('note')) this.#options.record?.()?.add(this.#by(), took.words, said);
				if (String(made.was).includes('command')) this.#tally.commands++;
				else this.#tally.notes += 1 + (typeof made.more === 'number' ? made.more : 0);
				this.#log('passage', { ...passage, trace: `${this.#trace}.${passage.n}`, early: !!early, ask_ms: took.ms, ...(took.failed ? { ask_failed: took.failed } : {}), wait_ms: Date.now() - paused, ...made });
			})
			.catch((error) => {
				console.error('Voice note block failed:', error);
				this.#log('passage', { ...passage, was: 'failed', error: String((error as Error)?.message ?? error) });
			})
			.finally(() => {
				canvas.pending(id, false);
				if (this.#options.refine && (how.correct || how.commands || how.arrange)) this.thinking = Math.max(0, this.thinking - 1);
				this.#steer();
			});
	}

	/**
	 * Sets a note down at the pause, before any model answers: hung from the node the ring was on
	 * while it was said, in the tree's place for it. A model may still tidy its words or split it,
	 * but it stays where it was shown going. The ring stays where it is: what is said next hangs
	 * beside this, unless the speaker moves it ("go deeper", "right", an arrow key, a click).
	 */
	#place(canvas: VoiceCanvas, id: string, from: string | undefined, how: { arrange: boolean }, took: { anchor?: string; picked?: boolean; fixed?: boolean; placing?: Promise<void>; words?: string }) {
		// Another voice's note isn't pinned where its draft was drawn: which of its own notes it follows is the model's to say.
		if (!how.arrange || !from || from === id || this.#blank || this.#options.speaker) return;
		// An empty sticky is waiting for words, not to have them hung from it: a model fills it.
		if (!canvas.texts(500).some((item) => item.id === from)) return;
		took.anchor = from;
		took.picked = from !== this.#focus;
		took.fixed = true;
		took.placing = canvas.settle(id, { follows: from, arrange: true, session: [...this.#session.filter((one) => !this.#gone.has(one)), ...this.#made] }).catch((error) => console.error('Voice note could not be placed:', error));
	}

	/** Who is speaking, as a transcript names them. */
	#by() { return this.#options.speaker?.name ?? this.#options.name?.() ?? 'Me'; }

	/**
	 * A voice note written as one transcript: words still arriving show in it as they come, and a
	 * pause makes them a passage of it, tidied by a model when that is chosen. Of the spoken
	 * commands only those about the voice note itself are heard ("that's all", "use text blocks"):
	 * a meeting is written down, not carried out.
	 */
	#transcribe(sink: TranscriptSink, event: VoiceEvent) {
		const { block, done } = hear(this.#block, event);
		this.#block = block;
		const text = blockText(block);
		const by = this.#by();
		if (!done) {
			if (text && !this.#spoke) { this.#spoke = Date.now(); this.#passages++; }
			if (text) sink.live(by, text);
			return;
		}
		this.#block = { settled: '', partial: '' };
		const said = this.#spoke || Date.now();
		this.#spoke = 0;
		sink.live(by, '');
		if (!text) return;
		const passage: VoiceLogEntry = { n: this.#passages, heard: text, spoke_ms: Date.now() - said, transcript: true };
		// A call is written down as said: what sounds like a command to the voice note is only talk.
		if (this.#commands && !this.#options.speaker && !this.forCall) {
			if (endsSession(text)) {
				this.#log('passage', { ...passage, was: 'that’s all' });
				return this.stop();
			}
			const shape = shapeCommand(text);
			if (shape) {
				this.shape = shape;
				this.did = { text: VOICE_SHAPE_SAID[shape] };
				this.#tally.commands++;
				this.#log('passage', { ...passage, was: 'shape, without a model', did: this.did.text });
				return;
			}
		}
		const place = sink.add(by, text, said);
		this.#tally.notes++;
		const refine = this.#correct ? this.#options.refine : undefined;
		if (!refine) return this.#log('passage', { ...passage, was: 'transcript, as heard' });
		this.thinking++;
		sink.thinking(1);
		const began = Date.now();
		const asked = refine({ text, correct: true, connect: false, trace: `${this.#trace}.${passage.n}`, ...(this.#words.length ? { words: this.#words } : {}) });
		// Corrections are written in the order the passages were said.
		this.#settling = this.#settling
			.then(async () => {
				const answer = await asked;
				if (answer?.usage) { const used = answer.usage; this.#spend((usage) => addText(usage, used)); }
				const tidy = answer ? [answer.text, ...(answer.more ?? [])].filter(Boolean).join(' ') : '';
				if (tidy && tidy !== text) sink.rewrite(place, text, tidy);
				if (!answer) this.notice = 'No model is set up here to correct the text, so it stays as heard.';
				this.#log('passage', { ...passage, was: answer ? 'transcript' : 'transcript, as heard (no answer)', ask_ms: Date.now() - began, ...(tidy ? { text: tidy } : {}) });
			})
			.catch((error) => {
				this.notice = 'The text couldn’t be corrected just now, so it stays as heard.';
				this.#log('passage', { ...passage, was: 'transcript, as heard', error: String((error as Error)?.message ?? error).slice(0, 200) });
			})
			.finally(() => {
				this.thinking = Math.max(0, this.thinking - 1);
				sink.thinking(-1);
			});
	}

	/** Asks a model about a block: what it should read, what it follows, and whether part of it was a command. Never throws. */
	async #ask(canvas: VoiceCanvas, block: { id: string; text: string }, before: { id: string; text: string } | undefined, how: { correct: boolean; arrange: boolean; commands: boolean; session: string[] }, took: { ms: number; failed: string; anchor?: string; blank?: string; loose?: boolean; picked?: boolean; moves?: number; fixed?: boolean; placing?: Promise<void>; words?: string } = { ms: 0, failed: '' }): Promise<VoiceRefineAnswer | null> {
		const session = how.session.filter((id) => !this.#gone.has(id));
		// Another voice (a guest, a lecture's sound) builds its own map, beside the owner's notes rather than into them.
		const mine = this.#options.speaker ? this.#mine() : undefined;
		const others = how.arrange ? canvas.texts().filter((item) => item.id !== block.id && (!mine || mine.has(item.id))) : [];
		if (!this.#options.refine || !(how.correct || how.commands || others.length)) return null;
		const began = Date.now();
		try {
			const read = how.commands || how.arrange ? await canvas.read() : undefined;
			// What the owner has selected is where the owner is pointing, not this voice: another voice sees only its own map and nothing selected.
			const seen = read && mine ? { items: read.items.filter((item) => item.id === block.id || mine.has(item.id) || (item.type === 'arrow' && !!item.from && mine.has(item.from))), selected: [] } : read;
			const table = seen ? { ...seen, spoken: session } : undefined;
			// Only a passage that could be a command is sent with the command instructions, most of what a model reads: the rest are answered much sooner.
			const commanding = how.commands && mightCommand(block.text);
			// The one thing selected is where the speaker is pointing: an empty sticky is waiting for these words, anything else is the topic they branch from.
			const chosen = seen?.selected.filter((id) => id !== block.id) ?? [];
			const pointed = chosen.length === 1 ? seen!.items.find((item) => item.id === chosen[0]) : undefined;
			// A selection the voice note made itself only shows where it is working: the model is told, and decides. One made by hand is the speaker pointing.
			const working = pointed && pointed.id === this.#focus ? pointed.id : undefined;
			if (!working) this.#focus = undefined;
			// "New topic": nothing is built from, whatever is selected meanwhile.
			if (this.#loose) { took.loose = true; this.#loose = false; }
			// Set down already, from the node the ring was on when it was said: that stands, whatever is selected since.
			if (took.fixed) { /* placed at the pause */ }
			else if (pointed && !pointed.text && (pointed.type === 'note' || pointed.type === 'geo')) took.blank = pointed.id;
			// While the notes make a tree, the node the voice note is on is built from as surely as one picked by hand:
			// the ring and the place shown for the next note are where it goes, not a model's guess.
			else if (pointed && !took.loose && (!working || how.arrange) && pointed.type !== 'arrow' && pointed.type !== 'frame') { took.anchor = pointed.id; took.picked = !working; }
			if (table && working) table.selected = table.selected.filter((id) => id !== working);
			const answer = await this.#options.refine({ text: block.text, correct: how.correct, ...(how.correct ? { split: true } : {}), ...(how.correct && how.arrange ? { map: true, ...(this.#summarize ? { summarize: true } : {}) } : {}), connect: others.length > 0, ...(before ? { before: before.text } : {}), ...(others.length ? { items: others } : {}), ...(table && (commanding || how.arrange) ? { ...(commanding ? { commands: true } : {}), id: block.id, table } : {}), trace: `${this.#trace}.${this.#passages}`, ...(this.#recent.length ? { recent: this.#recent.slice(-RECENT_MAX) } : {}), ...(working ? { focus: working } : {}), ...(this.#words.length ? { words: this.#words } : {}) });
			took.ms = Date.now() - began;
			if (!answer) took.failed = 'no model';
			if (answer?.usage) { const used = answer.usage; this.#spend((usage) => addText(usage, used)); }
			if (!answer && how.correct) this.notice = 'No model is set up here to correct the text, so it stays as heard.';
			return answer;
		} catch (error) {
			took.ms = Date.now() - began;
			took.failed = String((error as Error)?.message ?? error).slice(0, 200);
			if (how.correct) this.notice = 'The text couldn’t be corrected just now, so it stays as heard.';
			return null;
		}
	}

	/** A finished block, once a model has answered: corrected, any command in it carried out, then set in its place. */
	async #finish(canvas: VoiceCanvas, block: { id: string; text: string }, before: { id: string; text: string } | undefined, how: { correct: boolean; arrange: boolean; commands: boolean; session: string[] }, asked: Promise<VoiceRefineAnswer | null>, took: { ms: number; failed: string; anchor?: string; blank?: string; loose?: boolean; picked?: boolean; moves?: number; fixed?: boolean; placing?: Promise<void>; words?: string } = { ms: 0, failed: '' }): Promise<VoiceLogEntry> {
		let answer = await asked;
		await took.placing;
		// A list said aloud is its parts even when the model wasn't asked to map it (cleanup off) or didn't answer.
		let listed = how.arrange && !answer?.more?.length && !answer?.ops?.length && !answer?.none ? listSplit(answer?.text || block.text) : null;
		// Items with nothing to hang beside would be loose on the table: such a list stays one note.
		if (listed?.siblings && !(took.anchor || answer?.follows || before)) listed = null;
		if (listed) answer = { ...(answer ?? {}), text: listed.text, more: listed.more, hangs: listed.siblings ? undefined : listed.more.map(() => 0) };
		// What this follows may have been made a sticky since the model was asked.
		if (before) before = { ...before, id: this.#now(before.id) };
		if (took.anchor) took.anchor = this.#now(took.anchor);
		if (answer?.follows) answer.follows = this.#now(answer.follows);
		// Another voice hangs its notes only in its own map, and with no word from a model, beside its last note.
		if (this.#options.speaker && answer) {
			const mine = this.#mine();
			if (answer.follows && !mine.has(answer.follows)) answer = { ...answer, follows: undefined };
			if (answer.hangs) answer = { ...answer, hangs: answer.hangs.map((hung) => (typeof hung === 'string' && !mine.has(this.#now(hung)) ? undefined : hung)) as typeof answer.hangs };
		}
		const fallback = this.#options.speaker && this.#topic && this.#topic !== block.id && !this.#gone.has(this.#topic) ? this.#topic : before && !this.#gone.has(before.id) ? before.id : undefined;
		// What was made of the passage, for the log.
		const made: VoiceLogEntry = { was: 'note, as heard', text: block.text };
		const session = how.session.map((id) => this.#now(id)).filter((id) => !this.#gone.has(id));
		const ops = answer?.ops ?? [];
		// A passage that was all command leaves no block; the block spoken before it is the last again.
		if (answer?.none) {
			// Nothing was made of it: not a note, and not a command that could be done. It isn't written down.
			canvas.remove(block.id);
			this.#gone.add(block.id);
			this.#session = this.#session.filter((id) => id !== block.id);
			if (this.#last?.id === block.id) this.#last = before;
			this.#recent.push(recentLine(block.text, []));
			this.did = { text: 'Nothing done' };
			return { was: 'nothing: no note, and no command that could be done', text: '' };
		}
		if (ops.length && !answer!.text) {
			canvas.remove(block.id);
			this.#gone.add(block.id);
			this.#session = this.#session.filter((id) => id !== block.id);
			if (this.#last?.id === block.id) this.#last = before;
			made.was = 'command';
			made.text = '';
		} else if (!ops.length && (took.blank ?? this.#blank) && (await this.#fill(canvas, took.blank ?? this.#blank!, block, [answer?.text || block.text, ...(answer?.more ?? [])].join('\n'), how))) {
			// An empty sticky was waiting for these words.
			made.was = 'note, into the empty sticky';
			made.text = answer?.text || block.text;
			took.words = [answer?.text || block.text, ...(answer?.more ?? [])].join(' ');
		} else {
			const rewritten = !!answer && (answer.text === block.text || ((how.correct || ops.length > 0 || !!listed) && canvas.rewrite(block.id, answer.text, block.text)));
			if (rewritten && this.#last?.id === block.id) this.#last = { id: block.id, text: answer!.text };
			made.was = ops.length ? 'note and command' : !answer ? 'note, as heard (no answer)' : rewritten ? 'note' : 'note, as heard (the block had changed)';
			if (rewritten) made.text = answer!.text;
			took.words = rewritten ? [answer!.text, ...(answer?.more ?? [])].filter(Boolean).join(' ') || block.text : block.text;
			if (rewritten && answer?.more?.length) made.more = answer.more.length;
			// With no opinion from a model, a block follows the one spoken before it.
			// What is selected is the topic being spoken about; otherwise the model says, and failing that the block before.
			const follows = how.arrange && took.fixed ? took.anchor : how.arrange && took.loose ? null : (how.arrange && took.anchor && took.anchor !== block.id ? took.anchor : answer && answer.follows !== undefined ? answer.follows : fallback);
			if (how.arrange && took.anchor && follows === took.anchor) made.branch_of = 'the selection';
			// A sticky when stickies were asked for, or when it is added from one.
			const from = (how.arrange ? follows : undefined) ?? took.anchor ?? before?.id;
			block = { ...block, id: this.#cast(canvas, block.id, from === block.id ? undefined : from) };
			// Split into several (a list, a ramble), the map is set out once when all are down, not once for the first and again for the rest.
			const several = how.arrange && rewritten && !!answer?.more?.length;
			await canvas.settle(block.id, { follows, arrange: how.arrange, session: [...session, ...this.#made], ...(several ? { quiet: true } : {}) });
			if (!ops.length) {
				this.#recent.push(recentLine(block.text, [], { id: block.id, follows: how.arrange ? follows : undefined }));
				// The topic stays where the voice note is working; a note that began a new subject is the topic now.
				if (took.moves === this.#moves) await this.#work(canvas, how.arrange && follows ? follows : block.id, took.anchor);
			}
			// A ramble that held several things: a block for each, one under the other, or (a mind map) each hung where it belongs.
			let above = block.id;
			const branches = [block.id];
			for (const [at, words] of (rewritten ? answer?.more ?? [] : []).entries()) {
				const hung = answer?.hangs?.[at];
				// A "new subject" is still part of what the ring was on: in a tree being steered, nothing said is left loose beside it.
				// Items of a list said without its topic hang beside the first, from what it hangs from.
				const under = listed?.siblings && typeof follows === 'string' ? follows : hung === undefined ? above : typeof hung === 'number' ? branches[hung] : hung === null ? (how.arrange && took.fixed ? took.anchor ?? null : null) : this.#now(hung);
				// Written straight into the place a new child of what it hangs from takes, and set out with the rest at once.
				const written = canvas.write(undefined, words, above, this.#options.speaker?.name, how.arrange ? (under ?? above) : undefined);
				this.#session.splice(this.#session.indexOf(above) + 1, 0, written);
				const id = this.#cast(canvas, written, under ?? above);
				if (this.#last?.id === above) this.#last = { id, text: words };
				await canvas.settle(id, { follows: under, arrange: how.arrange, session: [...this.#session.filter((one) => !this.#gone.has(one)), ...this.#made], quiet: how.arrange });
				branches.push(id);
				above = id;
			}
			if (how.arrange && branches.length > 1) await canvas.map(above, [...this.#session.filter((one) => !this.#gone.has(one)), ...this.#made]);
			// The map grew under the words still being said: they move to where the next note now goes, not left lying over what was just set out.
			if (how.arrange && this.#writing && this.#writing !== block.id && !branches.includes(this.#writing) && this.#draftFrom && this.#drafted) canvas.write(this.#writing, this.#drafted, this.#loose ? undefined : this.#last?.id, this.#options.speaker?.name, this.#draftFrom);
		}
		if (!ops.length) return made;
		const done = await canvas.run(ops);
		this.#recent.push(recentLine(block.text, done));
		made.ops_asked = ops.length;
		made.ops_done = done.length;
		// A sticky made with nothing in it waits for the next thing said; any sticky made is part of this note's map.
		for (const op of done) {
			if (op.op !== 'add_note' || !op.made) continue;
			this.#made.push(op.made);
			// A heading asked for with no words waits the same way, and keeps its level.
			const level = op.style === 'text' ? emptyHeading(op.text) : null;
			this.#blank = op.text && !level ? this.#blank : op.made;
			if (this.#blank === op.made) this.#heading = level ?? '';
		}
		if (how.arrange && this.#made.length) await canvas.map(this.#made.at(-1)!, [...this.#session, ...this.#made, ...ops.flatMap((op) => (op.op === 'connect' ? op.links.map((link) => link.from) : []))]);
		// Blocks of this voice note that a command took away ("scratch that") are no longer part of it.
		const left = new Map(canvas.texts(500).map((item) => [item.id, item.text]));
		for (const id of this.#session) if (!left.has(id)) this.#gone.add(id);
		this.#session = this.#session.filter((id) => !this.#gone.has(id));
		if (this.#last && this.#gone.has(this.#last.id)) {
			const id = this.#session.at(-1);
			this.#last = id ? { id, text: left.get(id) ?? '' } : undefined;
		}
		this.did = { text: done.length ? describeOps(done) : 'That couldn’t be done here.' };
		made.did = this.did.text;
		// What a command made or changed last is where the voice note is working now.
		const touched = done.flatMap((op) => (op.op === 'add_note' || op.op === 'add_shape' ? (op.made ? [op.made] : []) : op.op === 'edit' ? op.edits.map((edit) => edit.id) : [])).at(-1);
		if (touched) await this.#work(canvas, touched);
		return made;
	}

	/**
	 * Looks back over the map another voice (a lecture, a call's tab sound, a guest) has made, once
	 * it has three trees or more: trees on one subject are gathered under it, by a model that sorts
	 * them. Casey, 2026-12-04: a call's notes were each a tree of their own, Compute here and Compute
	 * working group further down, and nothing went back to group them. Never throws.
	 */
	async #regroup(canvas: VoiceCanvas) {
		if (!this.#options.speaker || !this.#options.refine) return;
		try {
			const mine = this.#mine();
			const read = await canvas.read();
			const items = read.items.filter((item) => (item.type === 'arrow' ? !!item.from && !!item.to && mine.has(item.from) && mine.has(item.to) : mine.has(item.id) && !!item.text));
			const hung = new Set(items.filter((item) => item.type === 'arrow').map((item) => item.to));
			const roots = items.filter((item) => item.type !== 'arrow' && !hung.has(item.id)).map((item) => item.id);
			const key = [...roots].sort().join(' ');
			if (roots.length < 3 || key === this.#grouped) return;
			this.#grouped = key;
			const began = Date.now();
			const answer = await this.#options.refine({ text: '', correct: false, connect: false, regroup: true, table: { items, selected: [], spoken: [] }, trace: `${this.#trace}.${this.#passages}g` });
			if (answer?.usage) { const used = answer.usage; this.#spend((usage) => addText(usage, used)); }
			const ops = answer?.ops ?? [];
			if (!ops.length) return this.#log('regroup', { trees: roots.length, moved: 0, ask_ms: Date.now() - began });
			const done = await canvas.run(ops);
			for (const op of done) if (op.op === 'add_note' && op.made) this.#made.push(op.made);
			// Each subject set out again from its top, the trees it gathered now its branches.
			const named = new Map(done.flatMap((op) => (op.op === 'add_note' && op.as && op.made ? [[op.as, op.made] as const] : [])));
			const heads = [...new Set(done.flatMap((op) => (op.op === 'connect' && op.links[0] ? [named.get(op.links[0].from) ?? op.links[0].from] : [])))].map((id) => this.#now(id));
			for (const head of heads) await canvas.map(head, [...this.#mine()]);
			this.#log('regroup', { trees: roots.length, moved: done.reduce((count, op) => count + (op.op === 'connect' ? op.links.length : 0), 0), subjects: heads.length, ask_ms: Date.now() - began });
		} catch (error) {
			this.#log('regroup', { failed: String((error as Error)?.message ?? error).slice(0, 200) });
		}
	}

	/** Writes a passage into an empty sticky that was waiting for it, in place of a block of its own. False when the sticky is gone or no longer empty. */
	async #fill(canvas: VoiceCanvas, sticky: string, block: { id: string; text: string }, words: string, how: { arrange: boolean }): Promise<boolean> {
		const level = this.#blank === sticky ? this.#heading : '';
		this.#blank = undefined;
		this.#heading = '';
		const there = (await canvas.read()).items.find((item) => item.id === sticky);
		// Still as it was made: empty, or a heading holding only its stand-in word.
		if (!there || (there.text && !(level && emptyHeading(there.text)))) return false;
		if (level) words = `${level} ${words.split('\n')[0].replace(/[.]$/, '')}`;
		const done = await canvas.run([{ op: 'edit', edits: [{ id: sticky, text: words }] }]);
		if (!done.length) return false;
		canvas.remove(block.id);
		this.#gone.add(block.id);
		this.#session = this.#session.filter((id) => id !== block.id);
		if (!this.#made.includes(sticky)) this.#made.push(sticky);
		// The sticky is now the last thing said, for what follows to hang from.
		if (this.#last?.id === block.id) this.#last = { id: sticky, text: words };
		if (how.arrange) await canvas.map(sticky, [...this.#session, ...this.#made]);
		this.#recent.push(recentLine(block.text, [{ op: 'edit', edits: [{ id: sticky, text: words }] }]));
		await this.#work(canvas, sticky);
		return true;
	}

	/**
	 * Shows where the voice note is working by selecting it, so the speaker sees what the next thing
	 * said will be about. A selection made by hand meanwhile is left alone: that is the speaker pointing.
	 */
	async #work(canvas: VoiceCanvas, id: string, from?: string) {
		if (!this.listening) return;
		// The selection is the owner's: another voice keeps where it is working to itself, as a collaborator would.
		if (this.#options.speaker) return void (this.#topic = id);
		const chosen = (await canvas.read()).selected;
		// `from`: the node picked by hand that this note was built from, which the voice note now carries on from.
		if (chosen.length && !(chosen.length === 1 && (chosen[0] === this.#focus || (from && chosen[0] === from)))) return;
		this.#focus = id;
		canvas.show([id], false);
	}

	/** Resolves once every finished block has been corrected and placed. */
	settled() { return this.#settling; }
}
