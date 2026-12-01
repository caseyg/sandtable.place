/**
 * Transcript blocks on the canvas (`$lib/transcript`): made, written into as words are heard, and
 * read back for the panel that takes them apart. Everything here changes the table without a step
 * to undo: a transcript is a record of what was said, and an undo meant for a note made by hand
 * must not take its last words away. Taking one away by hand, or undoing what was pulled out of
 * it, are ordinary edits.
 */
import { createShapeId, react, type Editor, type TLShapeId } from 'tldraw';
import { BLOCK_SHAPE } from '$lib/tables';
import { blockProps } from '$lib/table-block-props';
import { appendLine, isLive, parseTranscript, transcriptText, readTranscriptState, speakerName, transcriptBlock, transcriptMeta, writeTranscriptState, type TranscriptLine, type TranscriptState } from '$lib/transcript';
import type { SiteBlockShape } from './SiteBlockShapeUtil';

const long = (id: string) => (id.startsWith('shape:') ? id : `shape:${id}`) as TLShapeId;
const short = (id: string) => id.replace(/^shape:/, '');

/** What a voice note and a call write a transcript with. Ids are without `shape:`. */
export interface TranscriptCanvas {
	/** A new transcript, set down where there is room in view; answers its id. */
	open(options: { table: string; call?: boolean; people?: string[]; began?: number }): string;
	/** A transcript still on the table, live or not. */
	has(id: string): boolean;
	/** The transcript a page that reopened mid-call can carry on with: the newest live one of that kind. */
	resume(call: boolean): string | undefined;
	/**
	 * How it stands: live or ended, whether words are being written down, how many passages a model
	 * is tidying, and people who joined. Renews it, so it doesn't read as left behind.
	 */
	status(id: string, change: { state?: 'live' | 'ended'; listening?: boolean; thinking?: number; join?: string[] }): void;
	/** Words still arriving from someone; empty when they have finished. */
	live(id: string, by: string, words: string): void;
	/** A finished passage, at the time it was said; answers its place among the lines. */
	add(id: string, line: { by: string; text: string; said?: number }): number;
	/** The passage at that place made to read otherwise (a model's correction), if it still reads as heard. */
	rewrite(id: string, place: number, heard: string, text: string): void;
}

/** A transcript as the panel reads it. */
export interface TranscriptView {
	id: string;
	title: string;
	url: string;
	lines: TranscriptLine[];
	state?: TranscriptState;
}

function transcriptShape(editor: Editor, id: string): SiteBlockShape | undefined {
	const shape = editor.getShape(long(id));
	return shape && editor.isShapeOfType<SiteBlockShape>(shape, BLOCK_SHAPE) && (shape as SiteBlockShape).props.kind === 'transcript' ? (shape as SiteBlockShape) : undefined;
}

export const isTranscript = (editor: Editor, id: string | null | undefined) => !!id && !!transcriptShape(editor, id);

export function readTranscript(editor: Editor, id: string): TranscriptView | undefined {
	const shape = transcriptShape(editor, id);
	if (!shape) return undefined;
	return { id: short(shape.id), title: shape.props.title, url: shape.props.url, lines: parseTranscript(shape.props.excerpt), state: readTranscriptState(shape.meta) };
}

/** Tells `listener` how a transcript reads, now and at each change; undefined once it is gone. Returns how to stop. */
export function watchTranscript(editor: Editor, id: string, listener: (view: TranscriptView | undefined) => void): () => void {
	let last: unknown;
	return react('transcript view', () => {
		const shape = transcriptShape(editor, id);
		const key = shape ? [shape.props.excerpt, shape.props.title, shape.meta.transcript] : undefined;
		if (shape && last && JSON.stringify(key) === last) return;
		last = key && JSON.stringify(key);
		listener(shape ? readTranscript(editor, id) : undefined);
	});
}

export function transcriptCanvas(editor: Editor, deps: { openSpot(editor: Editor, size: { w: number; h: number }): { x: number; y: number } }): TranscriptCanvas {
	const quietly = (change: () => void) => editor.run(change, { history: 'ignore', ignoreShapeLock: true });
	const change = (id: string, next: (state: TranscriptState, shape: SiteBlockShape) => { state?: TranscriptState; props?: Partial<SiteBlockShape['props']> }) => {
		const shape = transcriptShape(editor, id);
		if (!shape) return;
		const state = readTranscriptState(shape.meta) ?? { state: 'ended' as const, began: Date.now() };
		const made = next(state, shape);
		if (!made.props && !made.state) return;
		quietly(() => editor.updateShape<SiteBlockShape>({ id: shape.id, type: BLOCK_SHAPE, ...(made.props ? { props: made.props } : {}), ...(made.state ? { meta: { ...shape.meta, transcript: writeTranscriptState(made.state) } } : {}) }));
	};
	return {
		open({ table, call = false, people = [], began = Date.now() }) {
			const block = transcriptBlock({ began, call, table, people });
			const props = blockProps(block);
			const at = deps.openSpot(editor, props);
			const id = createShapeId();
			const state: TranscriptState = { state: 'live', began, seen: began, ...(call ? { call: true } : {}), people: people.map(speakerName) };
			quietly(() => editor.createShape<SiteBlockShape>({ id, type: BLOCK_SHAPE, x: at.x, y: at.y, props, meta: { transcript: writeTranscriptState(state) } }));
			return short(id);
		},
		has: (id) => !!transcriptShape(editor, id),
		resume(call) {
			const found = editor.getCurrentPageShapes()
				.filter((shape) => editor.isShapeOfType<SiteBlockShape>(shape, BLOCK_SHAPE) && (shape as SiteBlockShape).props.kind === 'transcript')
				.map((shape) => ({ shape, state: readTranscriptState(shape.meta) }))
				.filter(({ state }) => isLive(state) && !!state!.call === call)
				.sort((a, b) => b.state!.began - a.state!.began)[0];
			return found && short(found.shape.id);
		},
		status(id, { state, listening, thinking, join }) {
			change(id, (now, shape) => {
				const people = [...(now.people ?? [])];
				for (const name of (join ?? []).map(speakerName)) if (!people.includes(name)) people.push(name);
				const ending = state === 'ended' && now.state !== 'ended';
				const next: TranscriptState = {
					...now,
					...(state ? { state } : {}),
					...(listening !== undefined ? { listening } : {}),
					...(thinking !== undefined ? { thinking: Math.max(0, thinking) } : {}),
					seen: Date.now(),
					people,
					...(ending ? { ended: Date.now(), listening: false, live: {}, thinking: 0 } : {})
				};
				const meta = transcriptMeta(people);
				return { state: next, ...(meta !== shape.props.meta ? { props: { meta } } : {}) };
			});
		},
		live(id, by, words) {
			const name = speakerName(by);
			change(id, (now) => {
				const live = { ...(now.live ?? {}) };
				if (words.trim()) live[name] = words.trim().slice(-600);
				else if (name in live) delete live[name];
				else return {};
				return { state: { ...now, live } };
			});
		},
		add(id, { by, text, said = Date.now() }) {
			const name = speakerName(by);
			let place = -1;
			change(id, (now, shape) => {
				place = parseTranscript(shape.props.excerpt).length;
				const live = { ...(now.live ?? {}) };
				delete live[name];
				const people = now.people?.includes(name) ? now.people : [...(now.people ?? []), name];
				const excerpt = appendLine(shape.props.excerpt, { at: Math.max(0, said - now.began), by: name, text });
				return { state: { ...now, live, people, seen: Date.now() }, props: { excerpt, meta: transcriptMeta(people) } };
			});
			return place;
		},
		rewrite(id, place, heard, text) {
			change(id, (_, shape) => {
				const lines = parseTranscript(shape.props.excerpt);
				const same = (a: string, b: string) => a.replace(/\s+/g, ' ').trim() === b.replace(/\s+/g, ' ').trim();
				// Lines are only added, but the oldest go when a transcript is full: the passage is looked for near where it was.
				const at = lines[place] && same(lines[place].text, heard) ? place : lines.findLastIndex((line) => same(line.text, heard));
				if (at < 0) return {};
				lines[at] = { ...lines[at], text: text.replace(/\s+/g, ' ').trim() };
				return { props: { excerpt: transcriptText(lines) } };
			});
		}
	};
}
