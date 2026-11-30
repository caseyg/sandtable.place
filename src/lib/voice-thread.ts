/**
 * A voice note kept as a chat: each passage is a message of what was said, answered by what was
 * made of it (a note written, an arrow drawn, nothing). The voice note itself never goes through
 * the chat (`voice-session.svelte.ts` hears, asks its own model and changes the table); it already
 * says what happened to each passage in a line for the log, and those lines are read here into
 * turns the thread keeps (`ChatThread.voice`, `POST /api/tables/voice/thread`).
 *
 * Pure, so the browser, the Worker and the tests share it.
 */
import { VOICE_TOOL, type ChatAuthor, type ChatMessage, type ChatToolUse } from './chat';
import type { VoiceLogEntry } from './voice-notes';

/** One thing a passage came to. */
export interface VoiceStep {
	label: string;
	/** The words written on the table, where a note was. */
	wrote?: string;
	failed?: boolean;
}

/** A passage of a voice note: what was heard, and what was made of it. */
export interface VoiceTurn {
	/** Unique in its thread: the voice note's name and the passage's number. */
	id: string;
	at: number;
	heard: string;
	steps: VoiceStep[];
	/** Who said it, when it wasn't Casey: a guest on a call at the table, by the name they go by there. */
	by?: string;
}

/** The most turns one request carries, and one thread keeps. */
export const VOICE_TURNS_SENT = 40;
export const VOICE_TURNS_MAX = 600;

const words = (value: unknown, most: number) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, most) : '');

/**
 * A `passage` line of the voice note's log as a turn; null for any other line, for "that's all"
 * (which ends the note and isn't part of it) and for a passage nothing was heard in.
 */
export function voiceTurn(entry: VoiceLogEntry, at = Date.now()): VoiceTurn | null {
	if (entry.kind !== 'passage') return null;
	const heard = words(entry.heard, 4000), was = words(entry.was, 80), did = words(entry.did, 200);
	if (!heard || was === 'that’s all') return null;
	const note = words(entry.note, 16) || 'note', n = typeof entry.n === 'number' ? entry.n : 0;
	const steps: VoiceStep[] = [];
	if (was === 'failed') steps.push({ label: 'Couldn’t take that down', failed: true });
	else if (was.startsWith('nothing')) steps.push({ label: 'Nothing done' });
	else if (was.startsWith('note')) {
		const more = typeof entry.more === 'number' && entry.more > 0 ? Math.round(entry.more) : 0;
		const wrote = words(entry.text, 4000);
		steps.push({ label: was.includes('empty sticky') ? 'Filled the empty sticky' : more ? `Wrote ${more + 1} notes` : 'Wrote a note', ...(wrote && wrote !== heard ? { wrote } : {}) });
		if (was.includes('command')) steps.push({ label: did || 'Changed the table' });
	} else steps.push({ label: did || 'Changed the table' });
	const by = words(entry.speaker, 40);
	return { id: `${note}-${n}`.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40), at: Math.round(at), heard, steps, ...(by ? { by } : {}) };
}

/** Turns as a browser sent them, cleaned up: known shapes and bounded sizes. */
export function cleanVoiceTurns(value: unknown): VoiceTurn[] {
	if (!Array.isArray(value)) return [];
	const seen = new Set<string>();
	return value.slice(0, VOICE_TURNS_SENT).flatMap((one): VoiceTurn[] => {
		const { id, at, heard, steps, by } = (one ?? {}) as Record<string, unknown>;
		const speaker = words(by, 40);
		const said = typeof heard === 'string' ? heard.trim().slice(0, 4000) : '';
		if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,40}$/.test(id) || seen.has(id) || !said) return [];
		seen.add(id);
		const done = (Array.isArray(steps) ? steps : []).slice(0, 6).flatMap((step): VoiceStep[] => {
			const { label, wrote, failed } = (step ?? {}) as Record<string, unknown>;
			const named = words(label, 200);
			return named ? [{ label: named, ...(typeof wrote === 'string' && wrote.trim() ? { wrote: wrote.trim().slice(0, 4000) } : {}), ...(failed === true ? { failed: true } : {}) }] : [];
		});
		return [{ id, at: Number.isFinite(at) && Number(at) > 0 ? Math.round(Number(at)) : Date.now(), heard: said, steps: done, ...(speaker ? { by: speaker } : {}) }];
	});
}

/** A turn as the chat shows it: Casey's message, and a reply that is only its steps. */
export function voiceMessages(turn: VoiceTurn, author: ChatAuthor): ChatMessage[] {
	// A guest's words are set down under their name; the thread itself stays Casey's.
	const said: ChatMessage = { id: `v-${turn.id}`, role: 'user', content: turn.by ? `${turn.by}: ${turn.heard}` : turn.heard, author, status: 'done', createdAt: turn.at };
	if (!turn.steps.length) return [said];
	const tools: ChatToolUse[] = turn.steps.map((step) => ({ tool: VOICE_TOOL, label: step.label, status: step.failed ? 'failed' : 'done', at: 0, ...(step.wrote ? { response: step.wrote } : {}) }));
	return [said, { id: `r-v-${turn.id}`, role: 'assistant', content: '', tools, status: 'done', createdAt: turn.at + 1 }];
}

/**
 * Messages kept apart from the assistant's transcript (a voice note's), set among its messages by
 * when they happened: each goes before the first message newer than it.
 */
export function mergeByTime(messages: readonly ChatMessage[], extra: readonly ChatMessage[]): ChatMessage[] {
	if (!extra.length) return [...messages];
	const merged = [...messages];
	let from = 0;
	for (const message of extra) {
		let at = merged.length;
		for (let index = from; index < merged.length; index++) if (merged[index].createdAt > message.createdAt) { at = index; break; }
		merged.splice(at, 0, message);
		from = at + 1;
	}
	return merged;
}

/**
 * What the assistant is told of a voice note when Casey writes in its chat: it took no part in
 * it, so the passages come as an account before the message, the newest ones when there are many.
 */
export function voiceBrief(turns: readonly VoiceTurn[], table?: string): string {
	if (!turns.length) return '';
	const shown = turns.slice(-30);
	const lines = shown.map((turn) => `- ${turn.by ? `${turn.by} (a guest on a call with Casey) said` : 'Casey said'}: “${turn.heard.slice(0, 400)}” → ${turn.steps.map((step) => `${step.label}${step.wrote ? `: “${step.wrote.slice(0, 300)}”` : ''}`).join('; ') || 'nothing done'}`);
	return [
		`Before this message Casey took a voice note${table ? ` on the table at ${table}` : ' on a table'}: speaking aloud, with the site writing notes on the table and carrying out spoken commands. You took no part in it. What was said and what was made of it${turns.length > shown.length ? ` (the last ${shown.length} of ${turns.length} passages)` : ''}:`,
		...lines,
		'Read the table for how it stands now.'
	].join('\n');
}

/** A voice note's chat is called by its table until it is named for what was said. */
export const voiceTitle = (table: string | undefined) => (table?.trim() ? `Voice note on ${table.trim()}` : 'Voice note').slice(0, 60);
