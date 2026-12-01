/**
 * Transcripts: a voice note or a call kept on a table as one block (`kind: 'transcript'`), its
 * passages one after another with who said each and when. The block's excerpt holds them as lines
 * (`[mm:ss] Name: words`), so a table's search finds any word in them and a saved table reads them
 * back with nothing else to load. How it stands now (live, who is speaking, the words still
 * arriving) is the shape's `meta.transcript`, which changes without being an edit to undo.
 *
 * A transcript can be taken apart: passages pulled out as quotes beside it, or (with voice notes
 * on, `ai-features.ts`) a summary set down as an outline. This file holds the rules shared by the
 * browser, the Worker and the tests; nothing here draws.
 */
import type { Block } from './tables';

/** What a shape's meta can hold. */
type Json = string | number | boolean | null | Json[] | { [key: string]: Json };

/** One passage: when it was said (from the transcript's start), who said it, and the words. */
export interface TranscriptLine {
	at: number;
	by: string;
	text: string;
}

/**
 * How a transcript stands, kept in its shape's `meta.transcript`. `seen` is renewed while it is
 * live, so one left live by a page that closed reads as ended once it goes stale.
 */
export interface TranscriptState {
	state: 'live' | 'ended';
	/** When it began and ended, as epoch milliseconds. */
	began: number;
	ended?: number;
	seen?: number;
	/** A call's own block: everyone on it, and their words when voice notes are on. */
	call?: boolean;
	/** Whether words are being written down now (a call can be live with nobody listening). */
	listening?: boolean;
	/** Everyone who has been heard or has joined, in the order they came. */
	people?: string[];
	/** Words still arriving, by who is saying them. */
	live?: Record<string, string>;
	/** How many finished passages a model is still tidying. */
	thinking?: number;
}

/** What a transcript shows as its status, in words and as a kind for its colour. */
export interface TranscriptStatus {
	kind: 'listening' | 'hearing' | 'tidying' | 'live' | 'ended';
	label: string;
}

/** A live transcript not renewed for this long was left by a page that closed: it is ended. */
export const TRANSCRIPT_STALE_MS = 90_000;
/** How often a live transcript is renewed. */
export const TRANSCRIPT_BEAT_MS = 30_000;
/** As much of a transcript as a table keeps: a long meeting, well short of a table's size limit. */
export const TRANSCRIPT_MAX_CHARS = 400_000;
/** As much as is sent to a model for a summary. */
export const SUMMARY_MAX_CHARS = 60_000;
export const SUMMARY_PATH = '/api/tables/voice/summary';
/** The size a transcript block starts at. */
export const TRANSCRIPT_SIZE = { w: 380, h: 440 };

const LINE = /^\[(\d{1,3}):(\d{2})(?::(\d{2}))?\] ([^:\n]{1,60}): (.*)$/;

/** A speaker's name as a line can hold it: no colon, no line break, not too long. */
export const speakerName = (name: string | undefined) => (name ?? '').replace(/[:\n\r[\]]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60) || 'Someone';

/** `m:ss`, or `h:mm:ss` past an hour. */
export function clock(ms: number): string {
	const seconds = Math.max(0, Math.floor(ms / 1000));
	const h = Math.floor(seconds / 3600), m = Math.floor((seconds % 3600) / 60), s = seconds % 60;
	const two = (n: number) => String(n).padStart(2, '0');
	return h ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}`;
}

export function lineText(line: TranscriptLine): string {
	return `[${clock(line.at)}] ${speakerName(line.by)}: ${line.text.replace(/\s+/g, ' ').trim()}`;
}

/** The lines as a block's excerpt holds them. */
export function transcriptText(lines: TranscriptLine[]): string {
	return lines.map(lineText).join('\n');
}

/** A block's excerpt read back into lines. A line written some other way is kept, said by nobody. */
export function parseTranscript(text: string): TranscriptLine[] {
	const lines: TranscriptLine[] = [];
	for (const raw of (text ?? '').split('\n')) {
		const line = raw.trim();
		if (!line) continue;
		const match = LINE.exec(line);
		if (!match) {
			const last = lines.at(-1);
			lines.push({ at: last?.at ?? 0, by: '', text: line });
			continue;
		}
		const [, a, b, c, by, words] = match;
		const seconds = c === undefined ? Number(a) * 60 + Number(b) : Number(a) * 3600 + Number(b) * 60 + Number(c);
		lines.push({ at: seconds * 1000, by: by.trim(), text: words.trim() });
	}
	return lines;
}

/** Adds a passage, keeping the transcript within what a table holds: the oldest words go first. */
export function appendLine(text: string, line: TranscriptLine): string {
	const words = line.text.replace(/\s+/g, ' ').trim();
	if (!words) return text;
	let next = text ? `${text}\n${lineText({ ...line, text: words })}` : lineText({ ...line, text: words });
	while (next.length > TRANSCRIPT_MAX_CHARS && next.includes('\n')) next = next.slice(next.indexOf('\n') + 1);
	return next.slice(-TRANSCRIPT_MAX_CHARS);
}

/** A transcript's state as kept in a shape's meta, or undefined when there is none worth reading. */
export function readTranscriptState(meta: unknown): TranscriptState | undefined {
	const raw = (meta as { transcript?: unknown } | null | undefined)?.transcript as Record<string, unknown> | undefined;
	if (!raw || typeof raw !== 'object' || typeof raw.began !== 'number') return undefined;
	const live: Record<string, string> = {};
	if (raw.live && typeof raw.live === 'object') for (const [who, words] of Object.entries(raw.live as Record<string, unknown>)) if (typeof words === 'string' && words.trim()) live[who] = words;
	return {
		state: raw.state === 'live' ? 'live' : 'ended',
		began: raw.began,
		...(typeof raw.ended === 'number' ? { ended: raw.ended } : {}),
		...(typeof raw.seen === 'number' ? { seen: raw.seen } : {}),
		...(raw.call === true ? { call: true } : {}),
		...(raw.listening === true ? { listening: true } : {}),
		...(Array.isArray(raw.people) ? { people: raw.people.filter((one): one is string => typeof one === 'string').slice(0, 50) } : {}),
		...(Object.keys(live).length ? { live } : {}),
		...(typeof raw.thinking === 'number' && raw.thinking > 0 ? { thinking: raw.thinking } : {})
	};
}

/** The same, as a shape's meta keeps it: only what is set, since a meta holds no `undefined`. */
export function writeTranscriptState(state: TranscriptState): { [key: string]: Json } {
	return JSON.parse(JSON.stringify(state)) as { [key: string]: Json };
}

/** Whether a transcript is live now: it says so, and has been renewed lately. */
export function isLive(state: TranscriptState | undefined, now = Date.now()): boolean {
	return !!state && state.state === 'live' && now - (state.seen ?? state.began) < TRANSCRIPT_STALE_MS;
}

/** How long it ran, as "23 min" or "45 s". */
export function duration(ms: number): string {
	const seconds = Math.max(0, Math.round(ms / 1000));
	if (seconds < 60) return `${seconds} s`;
	const minutes = Math.round(seconds / 60);
	return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

/** When it ended, for an ended one: its own end, or its last renewal or passage. */
export function endedAt(state: TranscriptState, lines: TranscriptLine[] = []): number {
	return state.ended ?? Math.max(state.seen ?? state.began, state.began + (lines.at(-1)?.at ?? 0));
}

/** What a transcript shows as its status: plain enough to tell at a glance whether it is listening. */
export function transcriptStatus(state: TranscriptState | undefined, lines: TranscriptLine[] = [], now = Date.now()): TranscriptStatus {
	if (!state) return { kind: 'ended', label: lines.length ? `${lines.length} ${lines.length === 1 ? 'passage' : 'passages'}` : 'Empty' };
	const what = state.call ? 'Call' : 'Voice note';
	if (!isLive(state, now)) return { kind: 'ended', label: `${what} ended · ${duration(endedAt(state, lines) - state.began)}` };
	const speaking = Object.keys(state.live ?? {});
	if (state.listening && speaking.length) return { kind: 'hearing', label: `Hearing ${speaking.length === 1 ? speaking[0] : `${speaking.length} people`}…` };
	if (state.thinking) return { kind: 'tidying', label: 'Tidying the last words…' };
	if (state.listening) return { kind: 'listening', label: state.call ? 'Live · writing it down' : 'Listening' };
	return { kind: 'live', label: 'Live · not writing it down' };
}

/** A transcript's name: what it is, and when it began, in the reader's own time. */
export function transcriptTitle(began: number, call = false, locale?: string): string {
	const when = new Date(began).toLocaleString(locale, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
	return `${call ? 'Call' : 'Voice note'} · ${when}`;
}

/** The line under its title: everyone in it, which the table's search reads too. */
export function transcriptMeta(people: string[]): string {
	return people.length ? people.join(', ').slice(0, 200) : '';
}

/** Where a transcript is on its table, for the quotes taken from it to lead back to. */
export const transcriptUrl = (table: string, id: string) => `/tables/${encodeURIComponent(table)}#item=${encodeURIComponent(id.replace(/^shape:/, ''))}`;

/** A new transcript block, empty. */
export function transcriptBlock(options: { began: number; call?: boolean; table: string; people?: string[] }): Block {
	return { kind: 'transcript', url: `/tables/${encodeURIComponent(options.table)}`, title: transcriptTitle(options.began, options.call), meta: transcriptMeta(options.people ?? []), excerpt: '', icon: options.call ? '📞' : '🎙️' };
}

/** Passages pulled out of a transcript, each a quote of its own that leads back to it. */
export function quoteBlocks(from: { title: string; url: string }, lines: TranscriptLine[]): Block[] {
	// A quote's card shows its title as where it is from: who said it, and in which voice note or call.
	return lines.filter((line) => line.text.trim()).map((line) => ({ kind: 'quote' as const, url: from.url, title: [line.by, from.title].filter(Boolean).join(' · '), meta: clock(line.at), excerpt: line.text.trim(), icon: '💬' }));
}

/** A transcript as Markdown, for copying out: a list, each passage with who said it. */
export function transcriptMarkdown(title: string, lines: TranscriptLine[]): string {
	return [`## ${title}`, '', ...lines.map((line) => `- **${line.by || 'Someone'}** (${clock(line.at)}): ${line.text}`)].join('\n');
}

/** Which lines hold every word searched for, by place. */
export function findLines(lines: TranscriptLine[], query: string): number[] {
	const fold = (text: string) => text.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
	const words = fold(query).split(/\s+/).filter(Boolean);
	if (!words.length) return lines.map((_, index) => index);
	return lines.flatMap((line, index) => { const all = fold(`${line.by} ${line.text}`); return words.every((word) => all.includes(word)) ? [index] : []; });
}

/** What is sent for a summary: the transcript's name, and its lines. */
export interface SummaryRequest {
	title: string;
	lines: TranscriptLine[];
}

/** What comes back: an outline in Markdown, and the words of the passages worth quoting. */
export interface SummaryAnswer {
	markdown: string;
	quotes: string[];
	usage?: { provider: string; model: string; input: number; output: number; usd: number };
}

/** A request as the Worker accepts it: lines kept to what a model is sent, the latest kept when there is too much. */
export function cleanSummaryRequest(value: unknown): SummaryRequest | null {
	const raw = value as { title?: unknown; lines?: unknown } | null;
	if (!raw || !Array.isArray(raw.lines)) return null;
	const lines: TranscriptLine[] = [];
	for (const one of raw.lines.slice(-2000)) {
		const line = one as Partial<TranscriptLine> | null;
		if (!line || typeof line.text !== 'string' || !line.text.trim()) continue;
		lines.push({ at: typeof line.at === 'number' && Number.isFinite(line.at) ? Math.max(0, line.at) : 0, by: speakerName(typeof line.by === 'string' ? line.by : ''), text: line.text.replace(/\s+/g, ' ').trim().slice(0, 4000) });
	}
	if (!lines.length) return null;
	let total = 0, from = lines.length;
	while (from > 0 && total + lines[from - 1].text.length + 40 <= SUMMARY_MAX_CHARS) total += lines[--from].text.length + 40;
	return { title: typeof raw.title === 'string' ? raw.title.replace(/\s+/g, ' ').trim().slice(0, 200) : 'Transcript', lines: lines.slice(from) };
}

/** The question a model is asked for a summary. Lines are numbered, so the quotes it picks are the speakers' own words. */
export function summaryPrompt(request: SummaryRequest): { system: string; user: string } {
	const system = [
		'You summarise a transcript of a voice note or a call.',
		'Answer with JSON only: {"summary": "<markdown>", "quotes": [<line numbers>]}.',
		'The summary is a short Markdown outline: a "# " heading naming what it was about, then "- " bullets for the main points, decisions and things to do, with "  - " sub-bullets where a point has parts. Use the speakers\' names where it matters who said something. At most about 12 bullets. Write only what the transcript says.',
		'quotes: the numbers of up to 5 lines worth keeping word for word, the most telling first.'
	].join('\n');
	const user = `Transcript: ${request.title}\n\n${request.lines.map((line, index) => `${index + 1}. [${clock(line.at)}] ${line.by}: ${line.text}`).join('\n')}`;
	return { system, user };
}

/** A model's answer read back: its outline, and only the line numbers that are lines. */
export function parseSummary(text: string, request: SummaryRequest): Omit<SummaryAnswer, 'usage'> | null {
	const body = text.replace(/^[\s\S]*?(\{[\s\S]*\})[\s\S]*$/, '$1');
	let data: { summary?: unknown; quotes?: unknown } | null = null;
	try { data = JSON.parse(body); } catch { data = null; }
	const markdown = typeof data?.summary === 'string' ? data.summary.trim() : '';
	if (!markdown) {
		// Some models answer with the outline alone.
		const plain = text.trim();
		return plain && !plain.startsWith('{') && /^(#|-|\*)/m.test(plain) ? { markdown: plain.slice(0, 8000), quotes: [] } : null;
	}
	const quotes = Array.isArray(data?.quotes) ? [...new Set(data!.quotes.map(Number).filter((n) => Number.isInteger(n) && n >= 1 && n <= request.lines.length).map((n) => request.lines[n - 1].text))].slice(0, 5) : [];
	return { markdown: markdown.slice(0, 8000), quotes };
}

/** Asks the Worker for a summary (`POST SUMMARY_PATH?table=`); throws, in words to show, when it can't be had. */
export function transcriptSummarizer(csrf: () => string | Promise<string>, path: string) {
	return async (request: SummaryRequest): Promise<SummaryAnswer> => {
		const response = await fetch(path, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json', 'x-csrf-token': await csrf() }, body: JSON.stringify(request) });
		if (response.status === 403) throw new Error('Summaries are part of voice notes, which are off for you or for someone on this table.');
		const body = (await response.json().catch(() => null)) as (SummaryAnswer & { error?: string }) | null;
		if (!response.ok || !body?.markdown) throw new Error(body?.error || 'The summary couldn’t be made just now.');
		return body;
	};
}
