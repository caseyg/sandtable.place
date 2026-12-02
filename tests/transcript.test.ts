import { describe, expect, test } from 'bun:test';
import { appendLine, cleanSummaryRequest, clock, findLines, isLive, parseSummary, parseTranscript, quoteBlocks, readTranscriptState, speakerName, summaryPrompt, transcriptMarkdown, transcriptStatus, transcriptText, TRANSCRIPT_MAX_CHARS, TRANSCRIPT_STALE_MS, type TranscriptLine } from '../src/lib/transcript';
import { tableTexts, searchTableTexts } from '../src/lib/table-search';
import { shapeCommand } from '../src/lib/voice-notes';
import { VoiceNotes, type TranscriptSink } from '../src/lib/voice-session.svelte';
import type { VoiceListener } from '../src/lib/voice-source';
import { canClip } from '../src/lib/table-clipping';
import { outlineMarkdown } from '../src/lib/table-outline';

const LINES: TranscriptLine[] = [
	{ at: 12_000, by: 'Casey', text: 'Let’s talk about the sand table launch.' },
	{ at: 75_000, by: 'Sam', text: 'I think invites go out on Friday: people asked for it.' },
	{ at: 3_725_000, by: 'Casey', text: 'Agreed, Friday it is.' }
];

describe('transcript lines', () => {
	test('clock reads minutes, and hours past an hour', () => {
		expect(clock(0)).toBe('0:00');
		expect(clock(75_000)).toBe('1:15');
		expect(clock(3_725_000)).toBe('1:02:05');
	});

	test('written and read back the same, colons in the words and all', () => {
		const text = transcriptText(LINES);
		expect(text.split('\n')[1]).toBe('[1:15] Sam: I think invites go out on Friday: people asked for it.');
		expect(parseTranscript(text)).toEqual(LINES);
	});

	test('a speaker’s name can’t break a line', () => {
		expect(speakerName('Dr: Who\n')).toBe('Dr Who');
		expect(speakerName('')).toBe('Someone');
		expect(parseTranscript(transcriptText([{ at: 0, by: 'A: B', text: 'hi' }]))).toEqual([{ at: 0, by: 'A B', text: 'hi' }]);
	});

	test('a line written some other way is kept, said by nobody', () => {
		expect(parseTranscript('[0:01] Casey: hello\njust words')).toEqual([{ at: 1000, by: 'Casey', text: 'hello' }, { at: 1000, by: '', text: 'just words' }]);
	});

	test('appending keeps within what a table holds, dropping the oldest', () => {
		expect(appendLine('', { at: 0, by: 'Casey', text: '  ' })).toBe('');
		let text = '';
		const long = 'word '.repeat(2000);
		for (let at = 0; at < 60; at++) text = appendLine(text, { at: at * 1000, by: 'Casey', text: long });
		expect(text.length).toBeLessThanOrEqual(TRANSCRIPT_MAX_CHARS);
		expect(parseTranscript(text).at(-1)!.at).toBe(59_000);
		expect(parseTranscript(text)[0].at).toBeGreaterThan(0);
	});

	test('search finds passages holding every word, by speaker too', () => {
		expect(findLines(LINES, 'friday')).toEqual([1, 2]);
		expect(findLines(LINES, 'sam friday')).toEqual([1]);
		expect(findLines(LINES, '')).toEqual([0, 1, 2]);
	});

	test('copied out as a Markdown list', () => {
		expect(transcriptMarkdown('Call', LINES.slice(0, 1))).toBe('## Call\n\n- **Casey** (0:12): Let’s talk about the sand table launch.');
	});

	test('copied from the table whole, alone or with other things', () => {
		// As the canvas copies a transcript block (`canvas/copyOutline.ts`): its title, then a line per passage.
		const lines = transcriptMarkdown('Call', LINES.slice(0, 2)).split('\n').filter(Boolean);
		const passages = '- **Casey** (0:12): Let’s talk about the sand table launch.\n- **Sam** (1:15): I think invites go out on Friday: people asked for it.';
		expect(outlineMarkdown([{ id: 't', lines, x: 0, y: 0 }], [])).toBe(`## Call\n\n${passages}`);
		expect(outlineMarkdown([{ id: 'n', lines: ['Launch'], x: 0, y: 0 }, { id: 't', lines, x: 0, y: 300 }], [{ from: 'n', to: 't' }])).toBe(`- Launch\n  - **Call**\n${passages.replace(/^/gm, '    ')}`);
	});
});

describe('transcript status', () => {
	const began = 1_000_000;
	test('live while renewed, ended once stale', () => {
		const state = { state: 'live' as const, began, seen: began + 10_000, listening: true };
		expect(isLive(state, began + 20_000)).toBe(true);
		expect(isLive(state, began + 10_000 + TRANSCRIPT_STALE_MS + 1)).toBe(false);
		expect(transcriptStatus(state, [], began + 20_000)).toEqual({ kind: 'listening', label: 'Listening' });
		expect(transcriptStatus(state, LINES, began + 10_000 + TRANSCRIPT_STALE_MS + 1).kind).toBe('ended');
	});

	test('says who is being heard, what is being tidied, and a call nobody writes down', () => {
		const now = began + 1000;
		expect(transcriptStatus({ state: 'live', began, seen: began, listening: true, live: { Sam: 'so' } }, [], now).label).toBe('Hearing Sam…');
		expect(transcriptStatus({ state: 'live', began, seen: began, listening: true, live: { Sam: 'so', Casey: 'and' } }, [], now).label).toBe('Hearing 2 people…');
		expect(transcriptStatus({ state: 'live', began, seen: began, listening: true, thinking: 1 }, [], now).kind).toBe('tidying');
		expect(transcriptStatus({ state: 'live', began, seen: began, call: true }, [], now)).toEqual({ kind: 'live', label: 'Live · not writing it down' });
		expect(transcriptStatus({ state: 'ended', began, ended: began + 23 * 60_000, call: true }, [], now).label).toBe('Call ended · 23 min');
	});

	test('a meta read back keeps only what makes sense', () => {
		expect(readTranscriptState({})).toBeUndefined();
		expect(readTranscriptState({ transcript: { state: 'live', began: 5, people: ['A', 3], live: { A: 'hi', B: '' }, thinking: -1 } })).toEqual({ state: 'live', began: 5, people: ['A'], live: { A: 'hi' } });
	});
});

describe('taking a transcript apart', () => {
	test('quotes lead back to the transcript and say who said them, and are no clippings', () => {
		const quotes = quoteBlocks({ title: 'Call · Nov 30', url: '/tables/abc#item=xyz' }, LINES.slice(1, 2));
		expect(quotes).toEqual([{ kind: 'quote', url: '/tables/abc#item=xyz', title: 'Sam · Call · Nov 30', meta: '1:15', excerpt: 'I think invites go out on Friday: people asked for it.', icon: '💬' }]);
		expect(canClip(quotes[0])).toBe(false);
		expect(canClip({ kind: 'quote', url: 'https://example.com/', excerpt: 'words' })).toBe(true);
	});

	test('a summary request keeps the latest lines within what a model is sent', () => {
		expect(cleanSummaryRequest({ lines: [] })).toBeNull();
		const many = Array.from({ length: 2000 }, (_, at) => ({ at, by: 'Casey', text: `passage ${at} ${'x'.repeat(100)}` }));
		const cleaned = cleanSummaryRequest({ title: 'Call', lines: many })!;
		expect(cleaned.lines.length).toBeLessThan(2000);
		expect(cleaned.lines.at(-1)!.text).toStartWith('passage 1999');
	});

	test('the model’s quotes come back as the speakers’ own words, only from lines that exist', () => {
		const request = { title: 'Call', lines: LINES };
		expect(summaryPrompt(request).user).toContain('2. [1:15] Sam: I think invites');
		const answer = parseSummary('Sure! {"summary": "# Launch\\n- Invites go out Friday", "quotes": [2, 9, 2]}', request);
		expect(answer).toEqual({ markdown: '# Launch\n- Invites go out Friday', quotes: [LINES[1].text] });
		expect(parseSummary('# Launch\n- Friday', request)).toEqual({ markdown: '# Launch\n- Friday', quotes: [] });
		expect(parseSummary('no idea', request)).toBeNull();
	});
});

describe('transcripts are searched', () => {
	test('a word late in a long transcript is found on the table', () => {
		const lines = Array.from({ length: 400 }, (_, at) => ({ at: at * 1000, by: 'Casey', text: `ordinary passage number ${at}` }));
		lines.push({ at: 999_000, by: 'Sam', text: 'the pelican decision' });
		const document = { store: { 'shape:t': { typeName: 'shape', id: 'shape:t', type: 'site-block', x: 0, y: 0, props: { kind: 'transcript', title: 'Call · Nov 30', excerpt: transcriptText(lines), meta: 'Casey, Sam', icon: '📞' } } } };
		const found = searchTableTexts([{ table: { id: 'abc', name: 'Launch' }, texts: tableTexts(document) }], 'pelican');
		expect(found).toHaveLength(1);
		expect(found[0]).toMatchObject({ table: 'abc', item: 't', icon: '📞', label: 'Call · Nov 30' });
		expect(found[0].excerpt).toContain('pelican');
	});
});

describe('a voice note written as one transcript', () => {
	/** A source the test speaks through, and a transcript that records what it was told. */
	function rig(refine?: (text: string) => string | null) {
		let listener: VoiceListener | undefined;
		const source = { name: 'script', start: async (heard: VoiceListener) => { listener = heard; return () => {}; } };
		const told: string[] = [];
		const lines: { by: string; text: string }[] = [];
		const sink: TranscriptSink = {
			live: (by, words) => told.push(`live ${by}: ${words}`),
			add: (by, text) => lines.push({ by, text }) - 1,
			rewrite: (place, heard, text) => { if (lines[place]?.text === heard) lines[place] = { ...lines[place], text }; },
			thinking: (change) => told.push(`thinking ${change}`)
		};
		const voice = new VoiceNotes({
			canvas: () => undefined,
			sources: () => [source],
			transcript: () => sink,
			name: () => 'Casey',
			...(refine ? { refine: async (request) => { const text = refine(request.text); return text === null ? null : { text }; } } : {})
		});
		voice.shape = 'transcript';
		voice.correct = !!refine;
		const say = (text: string) => {
			listener!.onevent({ type: 'partial', text });
			listener!.onevent({ type: 'final', text });
			listener!.onevent({ type: 'break' });
		};
		return { voice, say, told, lines };
	}

	test('words show as they arrive, and a pause makes them a passage', async () => {
		const { voice, say, told, lines } = rig();
		await voice.start();
		say('hello there');
		say('second thought');
		expect(told).toContain('live Casey: hello there');
		expect(told).toContain('live Casey: ');
		expect(lines).toEqual([{ by: 'Casey', text: 'hello there' }, { by: 'Casey', text: 'second thought' }]);
		voice.stop();
	});

	test('a model’s correction replaces the passage as heard', async () => {
		const { voice, say, told, lines } = rig((text) => text.replace('sand table', 'Sandtable'));
		await voice.start();
		say('welcome to sand table');
		expect(lines[0].text).toBe('welcome to sand table');
		await voice.settled();
		expect(lines[0].text).toBe('welcome to Sandtable');
		expect(told.filter((line) => line.startsWith('thinking'))).toEqual(['thinking 1', 'thinking -1']);
		voice.stop();
	});

	test('only commands about the voice note itself are heard', async () => {
		const { voice, say, lines } = rig();
		await voice.start();
		say('connect these two with an arrow');
		expect(lines).toEqual([{ by: 'Casey', text: 'connect these two with an arrow' }]);
		say('use text blocks');
		expect(voice.shape).toBe('text');
		expect(lines).toHaveLength(1);
		voice.shape = 'transcript';
		say('that’s all');
		expect(voice.listening).toBe(false);
		expect(lines).toHaveLength(1);
	});

	test('started by a call, everything said goes into the call’s block and no notes are made', async () => {
		let listener: VoiceListener | undefined;
		const source = { name: 'script', start: async (heard: VoiceListener) => { listener = heard; return () => {}; } };
		const lines: { by: string; text: string }[] = [];
		const record: TranscriptSink = { live: () => {}, add: (by, text) => lines.push({ by, text }) - 1, rewrite: () => {}, thinking: () => {} };
		const written: string[] = [];
		const canvas = new Proxy({}, { get: (_target, key) => (...args: unknown[]) => { written.push(String(key)); return key === 'texts' ? [] : 'shape:x'; } });
		let block: TranscriptSink | undefined;
		const voice = new VoiceNotes({ canvas: () => canvas as never, sources: () => [source], record: () => block, name: () => 'Casey' });
		voice.correct = false;
		voice.forCall = true;
		await voice.start();
		const say = (text: string) => { listener!.onevent({ type: 'partial', text }); listener!.onevent({ type: 'final', text }); listener!.onevent({ type: 'break' }); };
		// Before the call's block is there, nothing is made of it.
		say('one moment');
		block = record;
		say('let’s start with the budget');
		say('use stickies');
		expect(lines).toEqual([{ by: 'Casey', text: 'let’s start with the budget' }, { by: 'Casey', text: 'use stickies' }]);
		expect(voice.shape).toBe('auto');
		expect(written.filter((call) => call === 'write')).toEqual([]);
		voice.stop();
		expect(voice.forCall).toBe(false);
	});

	test('can be asked for aloud', () => {
		expect(shapeCommand('use a transcript')).toBe('transcript');
		expect(shapeCommand('transcript mode')).toBe('transcript');
		expect(shapeCommand('the transcript is long')).toBeNull();
	});
});
