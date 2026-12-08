import { describe, expect, test } from 'bun:test';
import { pictureKey } from '../src/lib/server/sources/index';
import { EMBED_DIMENSIONS, EMBED_MODEL, EMBED_USAGE, FETCH_AT_ONCE, IMAGE_BATCH, READ_MODEL, READ_USAGE, TEXT_ROUND, alike, embedPending, gathered, imageWords, readAbout, readPending, readWords, saidIn, shapeOf, similar, unlooped } from '../src/lib/server/sources/embed';
import { document, memoryIndex } from './helpers/sources';

/** A stand-in for the embedding model: one direction for tea, one for boats, so likeness can be told. */
function fakeAI(calls: { model: string; texts: number; dimensions: number }[] = []) {
	const vector = (words: string) => { const v = new Array(EMBED_DIMENSIONS).fill(0); v[0] = /tea|kettle/i.test(words) ? 1 : 0.05; v[1] = /boat|sail/i.test(words) ? 1 : 0.05; return v; };
	return { run: async (model: string, input: { input?: string[]; dimensions: number }) => { calls.push({ model, texts: input.input?.length ?? 0, dimensions: input.dimensions }); return { data: (input.input ?? []).map((words, index) => ({ index, embedding: vector(words) })) }; } };
}

describe('likeness between saved things', () => {
	test('documents are embedded once, and found by meaning; privacy still holds', async () => {
		const index = memoryIndex(), calls: { model: string; texts: number; dimensions: number }[] = [];
		index.upsert([
			document({ id: 'tea', title: 'On kettles', text: 'How a kettle makes tea.' }),
			document({ id: 'tea2', source: 'arena', title: 'Tea notes', text: 'tea, mostly', private: false }),
			document({ id: 'boat', title: 'Sailing', text: 'A boat with a sail.' })
		], '2026-11-27T12:00:00.000Z');
		const env = { AI: fakeAI(calls) };
		expect(await embedPending(index, env)).toEqual({ text: 3, images: 0, passages: 0, left: false });
		expect(calls).toEqual([{ model: EMBED_MODEL, texts: 3, dimensions: EMBED_DIMENSIONS }]);
		expect(await embedPending(index, env)).toEqual({ text: 0, images: 0, passages: 0, left: false });
		const like = await similar(index, env, { owner: true, like: 'readwise:tea' });
		expect(like.map((hit) => hit.key)).toEqual(['arena:tea2', 'readwise:boat']);
		expect(like[0].score).toBeGreaterThan(like[1].score);
		expect((await similar(index, env, { owner: true, query: 'boats', limit: 1 })).map((hit) => hit.key)).toEqual(['readwise:boat']);
		// A visitor never gets a private document back, however near it is.
		expect((await similar(index, env, { owner: false, query: 'tea' })).map((hit) => hit.key)).toEqual(['arena:tea2']);
		expect(await similar(index, env, { owner: false, like: 'readwise:tea' })).toEqual([]);
		// A changed document is embedded again.
		index.upsert([document({ id: 'boat', title: 'Sailing', text: 'A boat, rewritten.' })], '2026-11-27T13:00:00.000Z');
		expect((await embedPending(index, env)).text).toBe(1);
	});

	test('a round embeds many pictures, a few at a time, and leaves the ones a busy model turned away', async () => {
		const index = memoryIndex();
		index.upsert(Array.from({ length: 60 }, (_, at) => document({ id: `p${at}`, title: `Picture ${at}`, text: 'tea', image: `https://example.com/${at}.jpg` })), '2026-11-27T12:00:00.000Z');
		let open = 0, most = 0, turnAway = false;
		const AI = { run: async (_: string, input: { input?: string[]; messages?: unknown[] }) => {
			if (!input.messages) return { data: (input.input ?? []).map((_, index) => ({ index, embedding: new Array(EMBED_DIMENSIONS).fill(0.1) })) };
			if (turnAway) throw new Error('3040: Capacity temporarily exceeded');
			most = Math.max(most, ++open);
			await new Promise((resolve) => setTimeout(resolve, 1));
			open--;
			return { data: [{ index: 0, embedding: new Array(EMBED_DIMENSIONS).fill(0.1) }], usage: { prompt_tokens: 260 } };
		} };
		const env = { AI: AI as never, see: async () => 'data:image/jpeg;base64,AAAA' };
		expect(await embedPending(index, env)).toMatchObject({ images: IMAGE_BATCH, left: true });
		expect(most).toBeGreaterThan(1);
		expect(most).toBeLessThanOrEqual(4);
		expect(index.vectorCounts().images).toEqual({ total: 60, done: IMAGE_BATCH, failed: 0 });
		expect(index.state<{ images: unknown }>(EMBED_USAGE)?.images).toEqual({ count: IMAGE_BATCH, tokens: 260 * IMAGE_BATCH, shrunk: 0 });
		turnAway = true;
		expect((await embedPending(index, env)).images).toBe(0);
		expect(index.vectorCounts().images).toEqual({ total: 60, done: IMAGE_BATCH, failed: 0 });
		// A picture whose own host is busy is gone, not a reason to wait: the ones behind it are still embedded.
		turnAway = false;
		const { PictureGone } = await import('../src/lib/server/sources/embed');
		let first = true;
		expect((await embedPending(index, { AI: AI as never, see: async () => { if (first) { first = false; throw new PictureGone('(host) answered 503'); } return 'data:image/jpeg;base64,AAAA'; } })).images).toBe(11);
		expect(index.vectorCounts().images).toEqual({ total: 60, done: 59, failed: 1 });
	});

	test('a round embeds many documents as several calls, and keeps what answered when one call fails', async () => {
		const index = memoryIndex(), calls: { model: string; texts: number; dimensions: number }[] = [];
		index.upsert(Array.from({ length: 120 }, (_, at) => document({ id: `m${at}`, title: `Note ${at}`, text: `tea ${at}` })), '2026-11-27T12:00:00.000Z');
		expect(await embedPending(index, { AI: fakeAI(calls) })).toEqual({ text: TEXT_ROUND, images: 0, passages: 0, left: true });
		expect(calls.map((call) => call.texts)).toEqual([16, 16, 16, 16, 16, 16]);
		// How far the vectors have got, for the owner's settings; this stand-in model counts no tokens, so none are kept.
		expect(index.vectorCounts()).toEqual({ text: { total: 120, done: 96 }, images: { total: 0, done: 0, failed: 0 } });
		expect(index.state<unknown>(EMBED_USAGE)).toBeUndefined();
		const counting = fakeAI();
		await embedPending(index, { AI: { run: async (name: string, input: never) => ({ ...(await counting.run(name, input)), usage: { prompt_tokens: 4000, total_tokens: 4000 } }) } });
		expect(index.state<unknown>(EMBED_USAGE)).toEqual({ text: { count: 24, tokens: 8000 }, images: { count: 0, tokens: 0 } });
		// One of two calls failing: the other's 16 stay embedded.
		index.upsert(Array.from({ length: 24 }, (_, at) => document({ id: `n${at}`, title: `Later ${at}`, text: `boat ${at}` })), '2026-11-27T13:00:00.000Z');
		const model = fakeAI();
		let asked = 0;
		await expect(embedPending(index, { AI: { run: async (name: string, input: never) => { if (asked++ === 1) throw new Error('3040: Capacity temporarily exceeded'); return model.run(name, input); } } })).rejects.toThrow('3040');
		expect(index.unembedded('text', 200)).toHaveLength(8);
	});

	test('without the model nothing is embedded and nothing breaks', async () => {
		const index = memoryIndex();
		index.upsert([document({ id: 'tea', text: 'tea' })], '2026-11-27T12:00:00.000Z');
		expect(await embedPending(index, {})).toEqual({ text: 0, images: 0, passages: 0, left: false });
		expect(await similar(index, {}, { owner: true, query: 'tea' })).toEqual([]);
	});

	/** The embedding model and the one that reads pictures: a picture's direction is told by its address, its words by `seen`. */
	function sightedAI(seen: Record<string, string>, reads: string[] = []) {
		const vector = (words: string) => { const v = new Array(EMBED_DIMENSIONS).fill(0); v[0] = /tea|kettle/i.test(words) ? 1 : 0.05; v[1] = /boat|sail/i.test(words) ? 1 : 0.05; v[2] = /garden|moss/i.test(words) ? 1 : 0.05; return v; };
		return {
			run: async (model: string, input: { input?: string[]; messages?: { content: { image_url: { url: string } }[] }[][]; image?: string; task?: string }) => {
				// Asked what a picture shows, this stand-in has nothing to say: these tests are about the words.
				if (model === READ_MODEL && input.task === 'caption') return { answer: null, caption: '' };
				if (model === READ_MODEL) { reads.push(input.image!); return { answer: seen[input.image!] ?? 'NONE' }; }
				return { data: (input.input ?? input.messages!.map((message) => message[0].content[0].image_url.url)).map((words, index) => ({ index, embedding: vector(words) })) };
			}
		};
	}
	// Pictures are "fetched" as their own address, so the stand-in model can tell them apart.
	const see = async (url: string) => url;

	test('an answer sent as a stream is put back together', async () => {
		const stream = (text: string) => new Response(text).body!;
		expect(saidIn(await gathered(stream('{"answer":"TEA","metrics":{"input_tokens":3}}')))).toBe('TEA');
		const events = await gathered(stream('data: {"response":"TE"}\n\ndata: {"response":"A"}\n\ndata: {"usage":{"prompt_tokens":7,"completion_tokens":2}}\n\ndata: [DONE]\n\n')) as { answer: string; usage: unknown };
		expect(events.answer).toBe('TEA');
		expect(events.usage).toEqual({ prompt_tokens: 7, completion_tokens: 2 });
		expect(saidIn(await gathered(stream('data: {"chunk":"TE"}\ndata: {"chunk":"A"}\ndata: {"answer":"TEA","finish_reason":"stop"}\n')))).toBe('TEA');
		expect(saidIn(await gathered(stream('data: {"choices":[{"delta":{"content":"TEA"}}]}\n')))).toBe('TEA');
		expect(await gathered(stream('TEA'))).toBe('TEA');
	});

	test('the model’s words are found however it wraps them, and a missing answer says only its shape', () => {
		expect(saidIn({ answer: 'TEA', finish_reason: 'stop' })).toBe('TEA');
		expect(saidIn({ result: { answer: 'TEA' } })).toBe('TEA');
		expect(saidIn({ response: 'TEA' })).toBe('TEA');
		expect(saidIn({ choices: [{ message: { content: 'TEA' } }] })).toBe('TEA');
		expect(saidIn({ answer: null, finish_reason: 'stop', metrics: { input_tokens: 3 } })).toBeUndefined();
		expect(shapeOf({ answer: null, finish_reason: 'stop', metrics: { input_tokens: 3 }, reasoning: { text: 'secret' } })).toBe('{answer: null, finish_reason: "stop", metrics: {input_tokens: number}, reasoning: {text: string}}');
	});

	test('what the model says is kept as the words alone', () => {
		expect(readWords('NONE')).toBe('');
		expect(readWords('No readable text.')).toBe('');
		expect(readWords('```\nTEA TIME\n4 pm\n```')).toBe('TEA TIME\n4 pm');
		expect(readWords('"Gardens of moss"')).toBe('Gardens of moss');
		expect(readWords('No text is safe from editors, said the sign')).toBe('No text is safe from editors, said the sign');
	});

	test('the words in a picture are read once, kept, searched, and survive a sync', async () => {
		const index = memoryIndex(), reads: string[] = [];
		const poster = 'https://images.example/poster.png';
		index.upsert([document({ id: 'poster', source: 'arena', kind: 'image', title: 'Untitled', image: poster }), document({ id: 'boat', title: 'Sailing', text: 'A boat with a sail.' })], '2026-11-27T12:00:00.000Z');
		expect(index.search({ owner: true, query: 'moss' }).total).toBe(0);
		const env = { AI: sightedAI({ [poster]: 'Gardens of moss, a lecture' }, reads), see };
		expect(await imageWords(index, env, poster)).toBe('Gardens of moss, a lecture');
		expect(await imageWords(index, env, poster)).toBe('Gardens of moss, a lecture');
		expect(reads).toHaveLength(1);
		expect(index.imageText(poster)).toBe('Gardens of moss, a lecture');
		expect(index.search({ owner: true, query: 'moss' }).hits.map((hit) => hit.key)).toEqual(['arena:poster']);
		// The same document synced again keeps the words it was found by.
		index.upsert([document({ id: 'poster', source: 'arena', kind: 'image', title: 'Untitled poster', image: poster })], '2026-11-28T12:00:00.000Z');
		expect(index.search({ owner: true, query: 'moss' }).hits.map((hit) => hit.key)).toEqual(['arena:poster']);
		// And its likeness is worked out with them.
		expect(index.unembedded('text', 10).find((entry) => entry.key === 'arena:poster')?.seen).toBe('Gardens of moss, a lecture');
		// A picture with no words is remembered as such, and not read again.
		const plain = 'https://images.example/plain.png';
		await imageWords(index, env, plain);
		await imageWords(index, env, plain);
		expect(index.imageText(plain)).toBe('');
		expect(reads).toHaveLength(2);
		// Without the model, only what was kept is answered.
		expect(await imageWords(index, {}, 'https://images.example/new.png')).toBeUndefined();
	});

	test('several things at once: what is near more of them comes first, and they themselves are left out', async () => {
		const index = memoryIndex();
		index.upsert([
			document({ id: 'tea', title: 'On kettles', text: 'How a kettle makes tea.' }),
			document({ id: 'teaboat', title: 'Tea on a boat', text: 'Tea, with a sail up.' }),
			document({ id: 'boat', title: 'Sailing', text: 'A boat with a sail.' }),
			document({ id: 'moss', source: 'arena', title: 'Moss', text: 'A garden of moss.', private: false })
		], '2026-11-27T12:00:00.000Z');
		const env = { AI: sightedAI({}) };
		await embedPending(index, env);
		// A sticky's words alone.
		expect((await alike(index, env, { owner: true, seeds: [{ words: 'gardens' }], limit: 1 })).map((hit) => hit.key)).toEqual(['arena:moss']);
		// A saved document and a sticky: what is like both leads, and the document itself is not offered.
		const both = await alike(index, env, { owner: true, seeds: [{ url: 'https://example.com/tea', words: 'On kettles' }, { words: 'a boat under sail' }], limit: 3 });
		expect(both[0].key).toBe('readwise:teaboat');
		expect(both.map((hit) => hit.key)).not.toContain('readwise:tea');
		// A block the copy doesn't hold is asked about by its words.
		expect((await alike(index, env, { owner: true, seeds: [{ url: 'https://elsewhere.example/x', words: 'moss in the garden' }], limit: 1 })).map((hit) => hit.key)).toEqual(['arena:moss']);
		// A visitor still only ever gets what is public.
		expect((await alike(index, env, { owner: false, seeds: [{ words: 'tea' }, { words: 'moss' }] })).map((hit) => hit.key)).toEqual(['arena:moss']);
		expect(await alike(index, env, { owner: true, seeds: [] })).toEqual([]);
		// What one thing's likes are is told before the other's are in; the answer itself isn't told, only returned.
		const parts: string[][] = [];
		const whole = await alike(index, env, { owner: true, seeds: [{ url: 'https://example.com/tea', words: 'On kettles' }, { words: 'a boat under sail' }], limit: 3 }, (hits) => void parts.push(hits.map((hit) => hit.key)));
		expect(parts).toHaveLength(1);
		expect(parts[0]).not.toContain('readwise:tea');
		expect(whole.map((hit) => hit.key)).toEqual(both.map((hit) => hit.key));
		const one: unknown[] = [];
		await alike(index, env, { owner: true, seeds: [{ words: 'gardens' }] }, (hits) => void one.push(hits));
		expect(one).toEqual([]);
	});

	test('words asked about once need no model the next time, and are answered by the words they share at once the first time', async () => {
		const index = memoryIndex();
		index.upsert([
			document({ id: 'tea', title: 'On kettles', text: 'How a kettle makes tea.' }),
			document({ id: 'boat', title: 'Sailing', text: 'A boat with a sail.' })
		], '2026-11-27T12:00:00.000Z');
		const calls: { model: string; texts: number; dimensions: number }[] = [];
		const env = { AI: fakeAI(calls) };
		await embedPending(index, env);
		calls.length = 0;
		const parts: string[][] = [];
		const first = await alike(index, env, { owner: true, seeds: [{ words: 'a sail at sea' }], limit: 2 }, (hits) => void parts.push(hits.map((hit) => hit.key)));
		expect(first[0].key).toBe('readwise:boat');
		// Before the model answered, what shares the words.
		expect(parts[0]).toEqual(['readwise:boat']);
		expect(calls).toHaveLength(1);
		parts.length = 0;
		const again = await alike(index, env, { owner: true, seeds: [{ words: 'a sail at sea' }], limit: 2 }, (hits) => void parts.push(hits.map((hit) => hit.key)));
		expect(again).toEqual(first);
		expect(calls).toHaveLength(1);
		expect(parts).toEqual([]);
		// The model changing forgets what was asked.
		index.forgetLikeness();
		expect(await similar(index, env, { owner: true, query: 'a sail at sea' })).toEqual([]);
	});

	test('vectors held in memory find the same as reading every one, as they are saved, replaced and removed', async () => {
		const index = memoryIndex();
		const random = (seed: number) => () => ((seed = (seed * 16807) % 2147483647) / 2147483647) - 0.5;
		const next = random(7);
		const vector = (size = 64) => Array.from({ length: size }, next);
		const query = vector();
		// Read from the database, as before memory held them: the whole table compared, the best of each document's vectors.
		const read = (what?: 'text' | 'image') => {
			const held = index as unknown as { memory: { tooMany: boolean }; remembered: boolean };
			held.memory.tooMany = true;
			held.remembered = true;
			const found = index.nearest(query, { what, limit: 10 });
			index.forgetMemory();
			return found;
		};
		for (let at = 0; at < 300; at++) index.saveVector(`readwise:${at}`, at % 3 ? 'text' : 'image', vector());
		expect(index.nearest(query, { limit: 10 })).toEqual(read());
		expect(index.nearest(query, { what: 'image', limit: 10 })).toEqual(read('image'));
		// Held from the first question on: saving more, replacing and removing keep it in step.
		index.nearest(query);
		index.saveVector('readwise:new', 'text', query);
		index.saveVector('readwise:5', 'text', query.map((value) => value * 0.9 + 0.01));
		index.upsert([document({ id: '7' })]);
		index.saveVector('readwise:7', 'text', query);
		const held = index.nearest(query, { limit: 10 });
		expect(held.slice(0, 2).map((hit) => hit.key).sort()).toEqual(['readwise:7', 'readwise:new']);
		expect(held[2].key).toBe('readwise:5');
		index.remove('readwise', ['7']);
		const after = index.nearest(query, { limit: 10 });
		expect(after.map((hit) => hit.key)).not.toContain('readwise:7');
		// The same order and scores as reading the database.
		expect(read()).toEqual(after);
	});

	test('a picture finds what reads like the words in it, as well as what looks like it', async () => {
		const index = memoryIndex(), reads: string[] = [];
		index.upsert([document({ id: 'moss', title: 'Moss', text: 'A garden of moss.' }), document({ id: 'boat', title: 'Sailing', text: 'A boat with a sail.' })], '2026-11-27T12:00:00.000Z');
		const flyer = 'https://images.example/flyer.png';
		const env = { AI: sightedAI({ [flyer]: 'Moss garden open day, Saturday' }, reads), see };
		await embedPending(index, env);
		expect((await alike(index, env, { owner: true, seeds: [{ picture: flyer }], limit: 1 })).map((hit) => hit.key)).toEqual(['readwise:moss']);
		await alike(index, env, { owner: true, seeds: [{ picture: flyer }], limit: 1 });
		expect(reads).toHaveLength(1);
		expect(index.imageText(flyer)).toBe('Moss garden open day, Saturday');
	});

	test('resized copies of a picture share a key', () => {
		const key = pictureKey('https://elephantinthelab.org/wp-content/uploads/2019/11/clint-adair-BW0vK-FA3eg-unsplash.jpg');
		expect(key).toBeDefined();
		expect(pictureKey('https://elephantinthelab.org/wp-content/uploads/2019/11/clint-adair-BW0vK-FA3eg-unsplash-1080x675.jpg')).toBe(key);
		expect(pictureKey('https://a.example/p/photo-scaled.JPEG?w=3#x')).toBe(pictureKey('https://a.example/p/photo.jpg'));
		expect(pictureKey('https://a.example/p/photo@2x.png')).toBe('https://a.example/p/photo.png');
		expect(pictureKey('https://a.example/p/other.jpg')).not.toBe(pictureKey('https://a.example/p/photo.jpg'));
		expect(pictureKey('https://a.example/image.php?id=3')).toBeUndefined();
	});

	test('a description is tidied, and a model stuck in a loop is cut short', () => {
		expect(readAbout('DESCRIPTION: A green poster\nwith a fern drawn on it.')).toBe('A green poster with a fern drawn on it.');
		expect(readAbout('DESCRIPTION: DESCRIPTION: A tabby cat sleeps. DESCRIPTION: A tabby cat sleeps.')).toBe('A tabby cat sleeps.');
		expect(readAbout('One. Two. Three. Four. Five.')).toBe('One. Two. Three.');
		expect(readAbout('A rug striped pink, gray, pink, gray, pink, gray, pink, gray, pink, gray, pink, gr')).toBe('A rug striped pink, gray');
		expect(readAbout('Unclear')).toBe('');
		expect(unlooped('MOSS GARDEN\nOpen day')).toBe('MOSS GARDEN\nOpen day');
		expect(unlooped('la la la la la la la la')).toBe('la');
		expect(unlooped('Buy one, get one. Buy one, get one.')).toBe('Buy one, get one. Buy one, get one.');
		// A rule of dashes once took a round's whole time to look through.
		const began = performance.now();
		expect(unlooped('Title\n' + '-'.repeat(4000) + '\nBody')).toBe('Title\n---\nBody');
		expect(performance.now() - began).toBeLessThan(200);
	});

	test('descriptions are kept and searched, twins are read once, and a picture that is gone stops nothing', async () => {
		const index = memoryIndex(), reads: string[] = [];
		const cat = 'https://images.example/cat.jpg?v=1', twin = 'https://images.example/cat-1080x675.jpg', gone = 'https://images.example/gone.jpg', old = 'https://images.example/old.jpg';
		index.upsert([cat, twin, gone, old].map((image, at) => document({ id: `d${at}`, source: 'arena', kind: 'image', title: `Picture ${at}`, image, created: `2026-11-2${at}T12:00:00.000Z` })), '2026-11-27T12:00:00.000Z');
		// Read the old way, without the mark on its model: read again.
		index.setImageText(old, 'Old words', READ_MODEL);
		expect(index.pictureCounts().read).toBe(0);
		const env = {
			see: async (url: string) => { if (url === gone) throw new Error('DNS destination is not public'); return url; },
			AI: { run: async (name: string, input: { image?: string; task?: string }) => {
				if (name !== READ_MODEL) return { data: [] };
				if (input.task === 'caption') return { answer: null, caption: input.image === old ? 'A faded sign on a wall.' : 'A tabby cat asleep on a windowsill.', usage: { input_tokens: 700, output_tokens: 20 } };
				reads.push(input.image!);
				return { answer: input.image === old ? 'Old words' : 'NONE', usage: { input_tokens: 700, output_tokens: 5 } };
			} }
		};
		expect(await readPending(index, env, 10)).toEqual({ read: 3, failed: 1, gone: 1, busy: 0, left: false, why: { 'DNS destination is not public': 1 } });
		expect(reads.filter((url) => url.includes('/cat'))).toHaveLength(1);
		expect(index.recentImageText(5).find((entry) => entry.url.includes('/cat'))?.copies).toBe(2);
		expect(index.recentImageText(5)).toHaveLength(3);
		expect(index.pictureCounts()).toEqual({ total: 4, read: 3, withWords: 1, described: 3, failed: 1 });
		expect(index.search({ owner: true, query: 'tabby' }).hits.map((hit) => hit.key).sort()).toEqual(['arena:d0', 'arena:d1']);
		expect(index.recentImageText(5).find((entry) => entry.url === old)?.about).toBe('A faded sign on a wall.');
		// Two calls a picture, counted as one picture.
		expect(index.state<unknown>(READ_USAGE)).toEqual({ pictures: 2, input: 2800, output: 50 });
	});

	test('stored pictures are read a batch at a time, only when asked, each tried once', async () => {
		const index = memoryIndex(), reads: string[] = [];
		const address = (at: number) => `https://images.example/${at}.png`;
		index.upsert(Array.from({ length: 13 }, (_, at) => document({ id: `p${at}`, source: 'arena', kind: 'image', title: `Picture ${at}`, image: address(at), created: `2026-11-${String(10 + at).padStart(2, '0')}T12:00:00.000Z` })), '2026-11-27T12:00:00.000Z');
		const seen = { [address(12)]: 'Moss garden open day', [address(11)]: 'NONE' };
		const model = sightedAI(seen, reads);
		// The newest picture can't be fetched; the model counts its tokens for the rest.
		const env = { see, AI: { run: async (name: string, input: { image?: string }) => { if (input.image === address(10)) throw new Error('gone'); const answer = await model.run(name, input as never); return name === READ_MODEL ? { ...answer, usage: { input_tokens: 1200, output_tokens: 100 } } : answer; } } };
		expect(index.pictureCounts()).toEqual({ total: 13, read: 0, withWords: 0, described: 0, failed: 0 });
		expect(await readPending(index, env, 3)).toEqual({ read: 2, failed: 1, gone: 0, busy: 0, left: true, error: 'Error: gone' });
		expect(index.pictureCounts()).toEqual({ total: 13, read: 2, withWords: 1, described: 0, failed: 1 });
		expect(index.state<unknown>(READ_USAGE)).toEqual({ pictures: 2, input: 4800, output: 400 });
		expect(index.search({ owner: true, query: 'moss' }).hits.map((hit) => hit.key)).toEqual(['arena:p12']);
		expect(index.recentImageText(5).map((entry) => entry.failed).sort()).toEqual([false, false, true]);
		// The rest, ten at a time, and never the failed one again.
		expect(await readPending(index, env, 100)).toEqual({ read: 10, failed: 0, gone: 0, busy: 0, left: false });
		expect(await readPending(index, env, 100)).toEqual({ read: 0, failed: 0, gone: 0, busy: 0, left: false });
		expect(reads.filter((url) => url === address(10))).toHaveLength(0);
		expect(index.pictureCounts()).toEqual({ total: 13, read: 12, withWords: 1, described: 0, failed: 1 });
		// Asked about on a table, the one that failed is tried again; and a failed model's marks can be cleared.
		expect(index.imageText(address(10))).toBeUndefined();
		index.forgetFailedPictures();
		expect(index.unreadPictures(5)).toEqual([address(10)]);
		expect(await readPending(index, {}, 5)).toEqual({ read: 0, failed: 0, gone: 0, busy: 0, left: false });
	});

	test('pictures fetched here take turns, a few at once', async () => {
		const index = memoryIndex();
		index.upsert(Array.from({ length: 30 }, (_, at) => document({ id: `q${at}`, source: 'arena', kind: 'image', title: `Picture ${at}`, image: `https://images.example/q${at}.png`, created: `2026-10-${String(1 + at).padStart(2, '0')}T12:00:00.000Z` })), '2026-11-27T12:00:00.000Z');
		const model = sightedAI({}, []);
		let open = 0, most = 0;
		const env = { see: async (url: string) => { most = Math.max(most, ++open); await new Promise((later) => setTimeout(later, 2)); open--; if (url.endsWith('q3.png')) throw new Error('Public fetch failed'); return url; }, AI: model };
		expect(await readPending(index, env, 30)).toMatchObject({ read: 29, failed: 1, gone: 1, left: false });
		expect(most).toBe(FETCH_AT_ONCE);
	});

	test('a picture the model was too busy for is left unread, not marked', async () => {
		const index = memoryIndex();
		index.upsert([0, 1].map((at) => document({ id: `b${at}`, source: 'arena', kind: 'image', title: `Picture ${at}`, image: `https://images.example/b${at}.png`, created: `2026-11-1${at}T12:00:00.000Z` })), '2026-11-27T12:00:00.000Z');
		const model = sightedAI({}, []);
		let full = true;
		const env = { see, AI: { run: async (name: string, input: { image?: string }) => { if (full && input.image?.includes('/b1')) throw new Error('3040: Capacity temporarily exceeded, please try again.'); return model.run(name, input as never); } } };
		expect(await readPending(index, env, 10)).toMatchObject({ read: 1, failed: 0, busy: 1, left: true });
		expect(index.pictureCounts()).toMatchObject({ read: 1, failed: 0 });
		full = false;
		expect(await readPending(index, env, 10)).toMatchObject({ read: 1, failed: 0, busy: 0, left: false });
	});
});
