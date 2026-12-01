/**
 * Which transcript block is being written now, on the owner's page (`$lib/transcript`). A call
 * lives on the table as a block of its own from the moment the owner joins it until it ends: who
 * came, how long it ran, and (with voice notes on, written as one transcript) everything said, by
 * whom. A voice note written as one transcript off a call gets a block of its own each time it is
 * switched on. Only the owner's page writes them; everyone else sees them as the table syncs.
 */
import { TRANSCRIPT_BEAT_MS } from './transcript';
import type { TranscriptCanvas } from './components/tables/canvas/transcriptBlocks';
import type { TranscriptSink } from './voice-session.svelte';

export interface TranscriptKeeperOptions {
	canvas: () => TranscriptCanvas | undefined;
	/** The table's id, for the blocks' links back to it. */
	table: string;
}

/** What the page says about now: whether it is on a call it holds, who is on it, and whether words go into a transcript. */
export interface TranscriptNow {
	/** On a call at this table, as its owner. */
	call: boolean;
	/** Everyone on the call by name, the owner first. */
	people: string[];
	/** A voice note is listening and writing one transcript. */
	writing: boolean;
}

export class TranscriptKeeper {
	/** The block being written, and whether it is the call's. */
	current = $state<{ id: string; call: boolean } | undefined>();
	#options: TranscriptKeeperOptions;
	#beat: ReturnType<typeof setInterval> | undefined;
	/** Passages a model is tidying, across every voice writing into the block. */
	#thinking = 0;

	constructor(options: TranscriptKeeperOptions) {
		this.#options = options;
	}

	/**
	 * Brings the blocks in line with the page: a call's block made (or carried on, after a reload)
	 * when the owner joins and ended when they leave; a voice note's ended when it stops.
	 */
	sync(now: TranscriptNow) {
		const canvas = this.#options.canvas();
		if (!canvas) return;
		const held = this.current && canvas.has(this.current.id) ? this.current : undefined;
		if (!held) this.current = undefined;
		if (now.call) {
			if (held && !held.call) this.#end(canvas, held.id);
			if (!held || !held.call) {
				const id = canvas.resume(true) ?? canvas.open({ table: this.#options.table, call: true, people: now.people });
				this.current = { id, call: true };
			}
			canvas.status(this.current!.id, { state: 'live', listening: now.writing, join: now.people });
		} else if (held?.call) {
			this.#end(canvas, held.id);
		} else if (now.writing) {
			if (!held) this.current = { id: canvas.open({ table: this.#options.table, people: now.people }), call: false };
			canvas.status(this.current!.id, { state: 'live', listening: true, join: now.people });
		} else if (held) {
			this.#end(canvas, held.id);
		}
		this.#keepBeating(!!this.current);
	}

	#end(canvas: TranscriptCanvas, id: string) {
		canvas.status(id, { state: 'ended' });
		if (this.current?.id === id) this.current = undefined;
	}

	/** A live block is renewed now and then, so one left by a page that closed reads as ended. */
	#keepBeating(on: boolean) {
		if (!on) {
			clearInterval(this.#beat);
			this.#beat = undefined;
			return;
		}
		this.#beat ??= setInterval(() => {
			const id = this.current?.id;
			if (id) this.#options.canvas()?.status(id, {});
		}, TRANSCRIPT_BEAT_MS);
	}

	/** Where a voice note's words go: the current block, made if there is none yet. */
	sink(): TranscriptSink | undefined {
		const canvas = this.#options.canvas();
		if (!canvas) return undefined;
		if (!this.current || !canvas.has(this.current.id)) this.current = { id: canvas.open({ table: this.#options.table }), call: false };
		const id = this.current.id;
		return {
			live: (by, words) => canvas.live(id, by, words),
			add: (by, text, said) => canvas.add(id, { by, text, said }),
			rewrite: (place, heard, text) => canvas.rewrite(id, place, heard, text),
			thinking: (change) => {
				this.#thinking = Math.max(0, this.#thinking + change);
				canvas.status(id, { thinking: this.#thinking });
			}
		};
	}

	/** The call's block, while there is one: what is said on a call is kept there whatever the notes are written as. */
	callSink(): TranscriptSink | undefined {
		return this.current?.call ? this.sink() : undefined;
	}

	/** Ends whatever is live: the page is going. */
	stop() {
		const canvas = this.#options.canvas();
		if (canvas && this.current) this.#end(canvas, this.current.id);
		this.#keepBeating(false);
	}
}
