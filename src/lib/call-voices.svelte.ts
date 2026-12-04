/**
 * Voice notes on a call: while the owner's voice note listens and they are on a call, everyone
 * else on it is listened to as well, each apart from the rest. A guest's sound arrives on its own
 * connection, so it is written down by a voice note of its own (`VoiceNotes` with a `speaker`)
 * and what it writes carries their name. All of it happens on the owner's page: guests' browsers
 * send nothing but their call.
 *
 * Guests' words are always notes. Whether they are heard as commands too ("connect these two")
 * is the owner's choice, off until they switch it on.
 */
import { untrack } from 'svelte';
import type { Call, CallPerson } from './call.svelte';
import type { VoiceLogEntry, VoiceRefineAnswer, VoiceRefineRequest } from './voice-notes';
import { VoiceNotes, type TranscriptSink } from './voice-session.svelte';
import type { VoiceShape } from './voice-notes';
import { streamSource, type VoiceSource } from './voice-source';
import type { VoiceCanvas } from './components/tables/canvas/textBlocks';

/** One thing at a time, in the order asked: shared by every voice note writing on one table. */
export function inTurn(): <T>(work: () => Promise<T>) => Promise<T> {
	let last: Promise<unknown> = Promise.resolve();
	return (work) => {
		const next = last.then(work, work);
		last = next.catch(() => {});
		return next;
	};
}

export interface CallVoicesOptions {
	call: Pick<Call, 'joined' | 'role' | 'people'>;
	/** The owner's own voice note, which the guests' follow: on with it, off with it, counted on its tally. */
	voice: VoiceNotes;
	canvas: () => VoiceCanvas | undefined;
	refine?: (request: VoiceRefineRequest) => Promise<VoiceRefineAnswer | null>;
	log?: (entry: VoiceLogEntry) => void;
	turn: <T>(work: () => Promise<T>) => Promise<T>;
	/** How a person on the call is listened to; their sound through the Worker's speech model unless a story says otherwise. */
	source?: (person: () => CallPerson | undefined) => VoiceSource;
	storage?: Pick<Storage, 'getItem' | 'setItem'>;
	/** The call's transcript, when the owner's voice note writes one: everyone's words go into the same block, each by name. */
	transcript?: () => TranscriptSink | undefined;
	/** The call's block, which keeps what everyone says whatever the notes are written as. */
	record?: () => TranscriptSink | undefined;
	/** Sound from the owner's computer (a lecture in a tab), written down as one more speaker (`$lib/shared-sound`). */
	extra?: () => CallPerson[];
}

const KEY = 'tables-voice-guests';
/** A guest whose sound hadn't arrived is tried again no sooner than this. */
const RETRY_MS = 3000;

export class CallVoices {
	#guestCommands = $state(false);
	/** How many people other than the owner are being written down. */
	hearing = $state(0);
	#options: CallVoicesOptions;
	#sessions = new Map<string, { name: string; notes: VoiceNotes; tried: number }>();
	#again: ReturnType<typeof setTimeout> | undefined;
	/** Who was on the call as last logged. */
	#seen = '';

	constructor(options: CallVoicesOptions) {
		this.#options = options;
		try { this.#guestCommands = options.storage?.getItem(KEY) === 'on'; } catch { /* nothing kept */ }
	}

	/** Whether what guests say is heard as commands as well as notes. */
	get guestCommands() { return this.#guestCommands; }
	set guestCommands(on: boolean) {
		this.#guestCommands = on;
		try { this.#options.storage?.setItem(KEY, on ? 'on' : 'off'); } catch { /* private window */ }
	}

	/**
	 * Brings the guests' voice notes in line with the call and the owner's voice note. Reads both,
	 * so an effect that calls it runs again whenever either changes.
	 */
	sync() {
		const { call, voice } = this.#options;
		const on = voice.listening && voice.via !== 'browser' && call.joined && call.role === 'owner';
		const people = on ? [...call.people, ...(this.#options.extra?.() ?? [])].filter((person) => person.audio && person.stream) : [];
		// Who is on the call and whether their sound has arrived, logged when it changes: why someone isn't written down.
		if (on) {
			const seen = call.people.map((person) => `${person.role}:${person.state}:${person.audio ? 'mic' : 'muted'}:${person.stream ? (person.stream.getAudioTracks?.().some((track) => track.readyState === 'live') ? 'sound' : 'no sound') : 'no stream'}`).join(',');
			if (seen !== this.#seen) untrack(() => this.#options.log?.({ kind: 'call', people: seen || 'nobody else' }));
			this.#seen = seen;
		}
		const how = { correct: voice.correct, arrange: voice.arrange, summarize: voice.summarize, commands: voice.commands && this.#guestCommands, words: voice.words, shape: voice.shape };
		// Only the call and the owner's voice note are watched: what the guests' own voice notes do meanwhile is theirs.
		untrack(() => this.#match(people, how));
	}

	#match(people: CallPerson[], how: { correct: boolean; arrange: boolean; summarize: boolean; commands: boolean; words: string[]; shape: VoiceShape }) {
		const { call, voice } = this.#options;
		clearTimeout(this.#again);
		this.#again = undefined;
		for (const [id, held] of this.#sessions) {
			const person = people.find((one) => one.id === id);
			if (person && person.name === held.name) continue;
			held.notes.stop();
			this.#sessions.delete(id);
		}
		for (const person of people) {
			let held = this.#sessions.get(person.id);
			if (!held) {
				const id = person.id;
				const now = () => call.people.find((one) => one.id === id) ?? this.#options.extra?.().find((one) => one.id === id);
				const notes = new VoiceNotes({
					canvas: this.#options.canvas,
					sources: () => [(this.#options.source ?? ((who) => streamSource(() => who()?.stream)))(now)],
					refine: this.#options.refine,
					log: (entry) => {
						// Someone speaking keeps the owner's voice note from switching itself off for quiet.
						if (entry.kind === 'passage') voice.awake();
						this.#options.log?.(entry);
					},
					speaker: { name: person.name },
					account: (add) => voice.account(add),
					turn: this.#options.turn,
					transcript: this.#options.transcript,
					record: this.#options.record
				});
				this.#sessions.set(id, (held = { name: person.name, notes, tried: 0 }));
			}
			// A command changes the table, which a viewer's invitation doesn't allow.
			Object.assign(held.notes, { correct: how.correct, arrange: how.arrange, summarize: how.summarize, commands: how.commands && person.role === 'guest' });
			// Written as one transcript, everyone's words go into the call's block, as the owner's do.
			if (held.notes.shape !== how.shape) held.notes.shape = how.shape;
			if (held.notes.words.join('\n') !== how.words.join('\n')) held.notes.words = how.words;
			if (!held.notes.listening) {
				const wait = held.tried + RETRY_MS - Date.now();
				if (wait > 0) {
					this.#again = setTimeout(() => this.sync(), wait);
				} else {
					held.tried = Date.now();
					const notes = held.notes;
					void notes.start().then(() => { if (!notes.listening && this.#sessions.get(person.id)?.notes === notes) this.#again ??= setTimeout(() => this.sync(), RETRY_MS); this.#count(); });
				}
			}
		}
		this.#count();
	}

	#count() {
		this.hearing = [...this.#sessions.values()].filter((held) => held.notes.listening).length;
	}

	stop() {
		clearTimeout(this.#again);
		for (const held of this.#sessions.values()) held.notes.stop();
		this.#sessions.clear();
		this.hearing = 0;
	}
}
