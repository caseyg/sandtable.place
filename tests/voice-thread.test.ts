import { describe, expect, test } from 'bun:test';
import { addVisit, chatsForTable, chatVisits, editedTables, messageParts, stepsSummary, visitLabel, VISITS_MAX, VOICE_TOOL, type ChatAuthor, type ChatMessage, type ChatThreadSummary, type ChatVisit } from '../src/lib/chat';
import { cleanVoiceTurns, mergeByTime, voiceBrief, voiceMessages, voiceTitle, voiceTurn } from '../src/lib/voice-thread';
import { voiceThread } from '../src/lib/voice-source';

const casey: ChatAuthor = { id: 'web:https://caseyagollan.com/', name: 'Casey Gollan', via: 'owner' };

describe('a voice note passage as a turn', () => {
	test('a note says what was written when it differs from what was heard', () => {
		const turn = voiceTurn({ kind: 'passage', note: 'ab12cd34', n: 2, heard: 'um calm technology informs', was: 'note', text: 'Calm technology informs.' }, 1000)!;
		expect(turn).toEqual({ id: 'ab12cd34-2', at: 1000, heard: 'um calm technology informs', steps: [{ label: 'Wrote a note', wrote: 'Calm technology informs.' }] });
		expect(voiceTurn({ kind: 'passage', note: 'n', n: 1, heard: 'As heard.', was: 'note, as heard', text: 'As heard.' })!.steps).toEqual([{ label: 'Wrote a note' }]);
	});

	test('a ramble counts its notes, and a command says what it did', () => {
		expect(voiceTurn({ kind: 'passage', note: 'n', n: 1, heard: 'one two three', was: 'note', text: 'One', more: 2 })!.steps[0].label).toBe('Wrote 3 notes');
		expect(voiceTurn({ kind: 'passage', note: 'n', n: 2, heard: 'connect those', was: 'command', text: '', did: 'Drew 1 line' })!.steps).toEqual([{ label: 'Drew 1 line' }]);
		expect(voiceTurn({ kind: 'passage', note: 'n', n: 3, heard: 'pricing, and frame it', was: 'note and command', text: 'Pricing', did: 'Made the area “Money”' })!.steps.map((step) => step.label)).toEqual(['Wrote a note', 'Made the area “Money”']);
		expect(voiceTurn({ kind: 'passage', note: 'n', n: 4, heard: 'undo', was: 'undo, without a model', did: 'Undid 1 step' })!.steps).toEqual([{ label: 'Undid 1 step' }]);
	});

	test('nothing done, a failure, and what isn’t a turn', () => {
		expect(voiceTurn({ kind: 'passage', note: 'n', n: 1, heard: 'hmm', was: 'nothing: no note, and no command that could be done', text: '' })!.steps).toEqual([{ label: 'Nothing done' }]);
		expect(voiceTurn({ kind: 'passage', note: 'n', n: 1, heard: 'something', was: 'failed', error: 'boom' })!.steps[0].failed).toBe(true);
		expect(voiceTurn({ kind: 'passage', note: 'n', n: 1, heard: 'that’s all', was: 'that’s all' })).toBeNull();
		expect(voiceTurn({ kind: 'start', note: 'n' })).toBeNull();
		expect(voiceTurn({ kind: 'passage', note: 'n', n: 1, heard: '  ', was: 'note' })).toBeNull();
	});

	test('turns from a browser are bounded and well-formed', () => {
		const turns = cleanVoiceTurns([{ id: 'a-1', at: 5, heard: ' Hello ', steps: [{ label: 'Wrote a note', wrote: 'Hello.', extra: 1 }, { label: '' }] }, { id: 'a-1', heard: 'again' }, { id: 'bad id', heard: 'x' }, { id: 'a-2', heard: '' }, null]);
		expect(turns).toEqual([{ id: 'a-1', at: 5, heard: 'Hello', steps: [{ label: 'Wrote a note', wrote: 'Hello.' }] }]);
		expect(cleanVoiceTurns('no')).toEqual([]);
		expect(cleanVoiceTurns(Array.from({ length: 80 }, (_, n) => ({ id: `t-${n}`, heard: 'x' })))).toHaveLength(40);
	});
});

describe('a voice note as a chat', () => {
	const turn = { id: 'n-1', at: 2000, heard: 'Connect those two.', steps: [{ label: 'Drew 1 line' }, { label: 'Couldn’t take that down', failed: true }] };

	test('each turn is Casey’s message and a reply of steps', () => {
		const [said, reply] = voiceMessages(turn, casey);
		expect(said).toMatchObject({ id: 'v-n-1', role: 'user', content: 'Connect those two.', author: casey, createdAt: 2000 });
		expect(reply).toMatchObject({ id: 'r-v-n-1', role: 'assistant', content: '', status: 'done' });
		expect(reply.tools!.map((use) => [use.tool, use.label, use.status])).toEqual([[VOICE_TOOL, 'Drew 1 line', 'done'], [VOICE_TOOL, 'Couldn’t take that down', 'failed']]);
		// The reply is drawn as one group of steps and no text.
		expect(messageParts(reply).map((part) => part.type)).toEqual(['steps']);
		expect(voiceMessages({ ...turn, steps: [] }, casey)).toHaveLength(1);
	});

	test('voice notes are counted as such in a summary of steps', () => {
		expect(stepsSummary([{ tool: VOICE_TOOL, label: 'a', status: 'done' }, { tool: VOICE_TOOL, label: 'b', status: 'done' }])).toBe('Took 2 voice notes');
	});

	test('voice messages sit among the assistant’s by when they happened', () => {
		const message = (id: string, createdAt: number): ChatMessage => ({ id, role: 'user', content: id, status: 'done', createdAt });
		const merged = mergeByTime([message('a', 10), message('b', 40)], [message('v1', 20), message('v2', 21), message('v3', 50)]);
		expect(merged.map((one) => one.id)).toEqual(['a', 'v1', 'v2', 'b', 'v3']);
		expect(mergeByTime([], [message('v1', 1), message('v2', 1)]).map((one) => one.id)).toEqual(['v1', 'v2']);
	});

	test('the assistant is told what was said and done', () => {
		const brief = voiceBrief([{ id: 'n-1', at: 1, heard: 'calm tech', steps: [{ label: 'Wrote a note', wrote: 'Calm technology.' }] }, turn], 'https://caseyagollan.com/tables/calm');
		expect(brief).toContain('https://caseyagollan.com/tables/calm');
		expect(brief).toContain('“calm tech” → Wrote a note: “Calm technology.”');
		expect(brief).toContain('“Connect those two.” → Drew 1 line; Couldn’t take that down');
		expect(voiceBrief([])).toBe('');
		const many = Array.from({ length: 45 }, (_, n) => ({ id: `n-${n}`, at: n, heard: `passage ${n}`, steps: [] }));
		expect(voiceBrief(many)).toContain('the last 30 of 45 passages');
		expect(voiceBrief(many)).not.toContain('“passage 3”');
	});

	test('a title until it is named', () => {
		expect(voiceTitle('Calm technology')).toBe('Voice note on Calm technology');
		expect(voiceTitle('')).toBe('Voice note');
	});
});

describe('the pages a chat has been to', () => {
	test('a page comes to the front, keeps that it was changed, and loses the site’s name', () => {
		let visits = addVisit([], { path: '/tables/calm?x=1', title: 'Calm - Tables - Casey Gollan', table: 'calm', edited: true }, 1);
		visits = addVisit(visits, { path: '/2026/11/14/post/', title: 'A post - Casey Gollan' }, 2);
		visits = addVisit(visits, { path: '/tables/calm', title: '', table: 'calm' }, 3);
		expect(visits).toEqual([{ path: '/tables/calm', title: 'Calm - Tables', table: 'calm', edited: true, at: 3 }, { path: '/2026/11/14/post/', title: 'A post', at: 2 }]);
	});

	test('the chat’s own pages and other sites aren’t places', () => {
		expect(addVisit([], { path: '/chat/abcdefghij' })).toEqual([]);
		expect(addVisit([], { path: '/chat' })).toEqual([]);
		expect(addVisit([], { path: '//evil.example/' })).toEqual([]);
	});

	test('a full list forgets an unchanged page before a changed table', () => {
		let visits: ChatVisit[] = addVisit([], { path: '/tables/first', table: 'first', edited: true }, 0);
		for (let n = 1; n <= VISITS_MAX + 3; n++) visits = addVisit(visits, { path: `/page/${n}/` }, n);
		expect(visits).toHaveLength(VISITS_MAX);
		expect(visits.some((visit) => visit.table === 'first')).toBe(true);
		expect(visits[0].path).toBe(`/page/${VISITS_MAX + 3}/`);
	});

	test('what was stored is cleaned on the way out', () => {
		expect(chatVisits([{ path: '/a/', title: 'A', table: 'BAD ID', edited: 'yes', at: '7' }, { path: 'https://x.example/' }, null])).toEqual([{ path: '/a/', title: 'A', at: 7 }]);
		expect(chatVisits('nope')).toEqual([]);
	});

	test('labels, and the chats of one table', () => {
		expect(visitLabel({ path: '/tables/calm', title: 'Calm - Tables', table: 'calm', at: 0 })).toBe('Calm');
		expect(visitLabel({ path: '/2026/11/14/a-post/', at: 0 })).toBe('2026/11/14/a-post');
		expect(visitLabel({ path: '/', at: 0 })).toBe('Home');
		const thread = (id: string, visits?: ChatVisit[]): ChatThreadSummary => ({ id, title: id, createdAt: 0, updatedAt: 0, messageCount: 1, ...(visits ? { visits } : {}) });
		const threads = [thread('plain'), thread('changed', [{ path: '/tables/calm', table: 'calm', edited: true, at: 1 }]), thread('read', [{ path: '/tables/calm', table: 'calm', at: 1 }]), thread('other', [{ path: '/tables/else', table: 'else', edited: true, at: 1 }])];
		expect(editedTables(threads[1])).toEqual(['calm']);
		const { here, rest } = chatsForTable(threads, 'calm');
		expect(here.map((one) => one.id)).toEqual(['changed']);
		expect(rest.map((one) => one.id)).toEqual(['plain', 'read', 'other']);
		expect(chatsForTable(threads, undefined).here).toEqual([]);
	});
});

describe('keeping a voice note as it is spoken', () => {
	function recorder(answers: (() => Response)[] = []) {
		const sent: Record<string, unknown>[] = [];
		const real = globalThis.fetch;
		globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
			sent.push(JSON.parse(String(init?.body)));
			return (answers.shift() ?? (() => Response.json({ id: 'abcdefghij' })))();
		}) as typeof fetch;
		const made: string[] = [];
		const keep = voiceThread(() => 'csrf', () => ({ id: 'calm', name: 'Calm' }), { wait: 5, onthread: (id) => made.push(id) });
		return { sent, made, keep, done: async () => { await new Promise((resolve) => setTimeout(resolve, 40)); globalThis.fetch = real; } };
	}

	test('passages go a moment after they settle, then to the thread the first made', async () => {
		const { sent, made, keep, done } = recorder();
		keep({ kind: 'start', note: 'abc' });
		keep({ kind: 'passage', note: 'abc', n: 1, heard: 'one', was: 'note', text: 'One.' });
		keep({ kind: 'passage', note: 'abc', n: 1, heard: 'two', was: 'command', did: 'Drew 1 line' });
		await new Promise((resolve) => setTimeout(resolve, 25));
		keep({ kind: 'passage', note: 'abc', n: 2, heard: 'three', was: 'note', text: 'three' });
		keep({ kind: 'stop', note: 'abc' });
		await done();
		expect(sent).toHaveLength(2);
		expect(sent[0]).toMatchObject({ table: 'calm', name: 'Calm' });
		expect(sent[0].thread).toBeUndefined();
		// Two passages the note numbered alike are both kept.
		expect((sent[0].turns as { id: string }[]).map((turn) => turn.id)).toEqual(['abc-1', 'abc-2']);
		expect(sent[1]).toMatchObject({ thread: 'abcdefghij', end: true });
		expect((sent[1].turns as { id: string }[]).map((turn) => turn.id)).toEqual(['abc-3']);
		expect(made).toEqual(['abcdefghij']);
	});

	test('a voice note nothing was said in makes no chat', async () => {
		const { sent, keep, done } = recorder();
		keep({ kind: 'start', note: 'abc' });
		keep({ kind: 'passage', note: 'abc', n: 1, heard: 'that’s all', was: 'that’s all' });
		keep({ kind: 'stop', note: 'abc' });
		await done();
		expect(sent).toEqual([]);
	});

	test('turns the site couldn’t take wait for the next send', async () => {
		const { sent, keep, done } = recorder([() => new Response(null, { status: 503 })]);
		keep({ kind: 'start', note: 'abc' });
		keep({ kind: 'passage', note: 'abc', n: 1, heard: 'one', was: 'note', text: 'one' });
		await new Promise((resolve) => setTimeout(resolve, 25));
		keep({ kind: 'stop', note: 'abc' });
		await done();
		expect(sent).toHaveLength(2);
		expect((sent[1].turns as { id: string }[]).map((turn) => turn.id)).toEqual(['abc-1']);
	});
});
