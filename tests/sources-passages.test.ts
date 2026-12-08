import { describe, expect, test } from 'bun:test';
import { PASSAGES_FROM, PASSAGES_MOST, passagesOf } from '../src/lib/server/sources/passages';
import { EMBED_DIMENSIONS, alike, embedPending } from '../src/lib/server/sources/embed';
import { sourceBlock } from '../src/lib/server/sources/access';
import { document, memoryIndex } from './helpers/sources';

const paragraph = (words: string, times = 30) => Array.from({ length: times }, () => words).join(' ');

/** A stand-in model with a direction for each subject, so a passage about one is told from a page mostly about another. */
function fakeAI(calls: number[] = []) {
	const vector = (words: string) => { const v = new Array(EMBED_DIMENSIONS).fill(0); v[0] = /tea|kettle/i.test(words) ? 1 : 0.05; v[1] = /boat|sail/i.test(words) ? 1 : 0.05; v[2] = /moss|garden/i.test(words) ? 1 : 0.05; return v; };
	return { run: async (_model: string, input: { input?: string[] }) => { calls.push(input.input?.length ?? 0); return { data: (input.input ?? []).map((words, index) => ({ index, embedding: vector(words) })) }; } };
}

describe('passages of saved pages', () => {
	test('paragraphs become passages: short ones put together, long ones cut at sentences, highlights first', () => {
		const text = ['# A heading', paragraph('Boats lean into the wind.', 14), 'A short line.', 'Another short line.', paragraph('Sails fill and the hull lifts. ', 60), paragraph('Moss grows slowly in shade.', 14)].join('\n\n');
		const passages = passagesOf(text, ['Tea steeps best below boiling, three minutes or so.', 'too short']);
		expect(passages[0]).toBe('Tea steeps best below boiling, three minutes or so.');
		// The heading goes with the paragraph after it, Markdown marks dropped.
		expect(passages[1].startsWith('A heading Boats lean')).toBe(true);
		expect(passages.every((passage) => passage.length <= 1650)).toBe(true);
		expect(passages.some((passage) => passage.startsWith('Moss grows'))).toBe(true);
		// A page short enough to be found whole has only its highlights.
		expect(passagesOf('A short page.'.repeat(10))).toEqual([]);
		expect(passagesOf(paragraph('x '.repeat(200), 200)).length).toBeLessThanOrEqual(PASSAGES_MOST);
		expect(PASSAGES_FROM).toBeGreaterThan(1000);
	});

	test('a passage deep in a long page is found on its own, under its page, and set out as a quote of it', async () => {
		const index = memoryIndex();
		const long = [paragraph('Sailing boats across the bay.', 20), paragraph('More about the boat and its sail.', 20), paragraph('A kettle whistles when the tea water boils.', 10)].join('\n\n');
		index.upsert([
			document({ id: 'sailing', title: 'Sailing', text: long }),
			document({ id: 'moss', source: 'arena', title: 'Moss', text: 'A garden of moss.', private: false })
		], '2026-11-27T12:00:00.000Z');
		const calls: number[] = [];
		const env = { AI: fakeAI(calls) };
		const round = await embedPending(index, env);
		expect(round.passages).toBe(3);
		// Made once: a second round cuts nothing up again.
		expect((await embedPending(index, env)).passages).toBe(0);
		expect(index.passageCounts()).toEqual({ passages: 3, documents: 1 });
		const found = await alike(index, env, { owner: true, seeds: [{ words: 'a kettle for tea' }], limit: 5 });
		const at = found.findIndex((hit) => hit.key === 'readwise:sailing');
		expect(at).toBeGreaterThanOrEqual(0);
		// Under its page, the passage about tea first.
		expect(found[at + 1].passage?.doc).toBe('readwise:sailing');
		expect(found[at + 1].passage?.text.startsWith('A kettle whistles')).toBe(true);
		const block = sourceBlock(found[at + 1]);
		expect(block.kind).toBe('quote');
		expect(block.url).toBe('https://example.com/sailing#:~:text=A%20kettle%20whistles%20when%20the%20tea%20water%20boils.');
		expect(block.excerpt!.length).toBeLessThanOrEqual(600);
		// A visitor gets no private page's passages.
		expect((await alike(index, env, { owner: false, seeds: [{ words: 'a kettle for tea' }] })).some((hit) => hit.passage)).toBe(false);
		// The page itself selected: its own passages are not offered.
		expect((await alike(index, env, { owner: true, seeds: [{ url: 'https://example.com/sailing' }] })).some((hit) => hit.passage?.doc === 'readwise:sailing')).toBe(false);
		// Changed words are cut up again; a removed page takes its passages with it.
		index.upsert([document({ id: 'sailing', title: 'Sailing', text: long + '\n\n' + paragraph('Moss on the deck.', 20) })], '2026-11-28T12:00:00.000Z');
		await embedPending(index, env);
		expect(index.passageCounts().passages).toBe(4);
		index.remove('readwise', ['sailing']);
		expect(index.passageCounts()).toEqual({ passages: 0, documents: 0 });
		expect((await alike(index, env, { owner: true, seeds: [{ words: 'a kettle for tea' }] })).some((hit) => hit.passage)).toBe(false);
	});

	test('passages compared at a shorter length in memory find what reading every stored number finds', () => {
		const index = memoryIndex();
		let seed = 11;
		const next = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) - 0.5;
		// Vectors whose first numbers carry most of their meaning, as the models' are.
		const vector = () => Array.from({ length: EMBED_DIMENSIONS }, (_, at) => next() / (1 + at / 32));
		for (let at = 0; at < 2000; at++) index.saveVector(`readwise:${at}#0`, 'passage', vector());
		const query = vector();
		const held = index.nearest(query, { what: 'passage', limit: 10 });
		const read = (() => {
			const raw = index as unknown as { passageMemory: { tooMany: boolean }; remembered: boolean };
			raw.passageMemory.tooMany = true;
			raw.remembered = true;
			return index.nearest(query, { what: 'passage', limit: 10 });
		})();
		expect(held.filter((hit) => read.some((one) => one.key === hit.key)).length).toBeGreaterThanOrEqual(9);
		expect(held[0]).toEqual(read[0]);
		// A document's own vectors are never mixed with passages.
		expect(index.nearest(query, { limit: 10 })).toEqual([]);
	});
});
