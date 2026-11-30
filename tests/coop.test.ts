import { describe, expect, test } from 'bun:test';
import { coop, shortened, COOP_URL } from '../src/lib/server/coop';
import { cleanAiChoice, COOP_EMBED_DIMENSIONS, COOP_EMBED_MODEL, COOP_VISION_MODEL } from '../src/lib/ai-features';

describe('inference.coop', () => {
	test('is there only with its key', () => {
		expect(coop(undefined)).toBeUndefined();
		expect(coop({})).toBeUndefined();
		expect(coop({ INFERENCE_COOP_API_KEY: 'k' })).toBeDefined();
	});

	test('vectors are cut short and made unit length again', () => {
		const cut = shortened([3, 4, 12], 2);
		expect(cut).toEqual([0.6, 0.8]);
	});

	test('embeds with the GreenPT model, in order, cut to size', async () => {
		const seen: { url: string; body: Record<string, unknown>; auth: string | null }[] = [];
		const client = coop({ INFERENCE_COOP_API_KEY: 'k' }, async (url, init) => {
			seen.push({ url, body: JSON.parse(String(init?.body)), auth: new Headers(init?.headers).get('authorization') });
			const long = (first: number) => [first, ...Array(4095).fill(0)];
			return Response.json({ data: [{ index: 1, embedding: long(2) }, { index: 0, embedding: long(1) }], usage: { prompt_tokens: 7 } });
		})!;
		const { vectors, tokens } = await client.embed(['a', 'b']);
		expect(seen[0].url).toBe(`${COOP_URL}/embeddings`);
		expect(seen[0].body.model).toBe(COOP_EMBED_MODEL);
		expect(seen[0].auth).toBe('Bearer k');
		expect(vectors.map((vector) => vector.length)).toEqual([COOP_EMBED_DIMENSIONS, COOP_EMBED_DIMENSIONS]);
		expect(vectors[0][0]).toBe(1);
		expect(tokens).toBe(7);
	});

	test('reads a picture with the GreenPT vision model, and an error says only its status', async () => {
		let body: Record<string, unknown> = {};
		const client = coop({ INFERENCE_COOP_API_KEY: 'k' }, async (_url, init) => {
			body = JSON.parse(String(init?.body));
			return Response.json({ choices: [{ message: { content: 'A red door.' } }], usage: { prompt_tokens: 300, completion_tokens: 5 } });
		})!;
		expect(await client.see('data:image/png;base64,AA', 'What is it?', 50)).toEqual({ said: 'A red door.', input: 300, output: 5 });
		expect(body.model).toBe(COOP_VISION_MODEL);
		const failing = coop({ INFERENCE_COOP_API_KEY: 'k' }, async () => new Response('private words echoed', { status: 500 }))!;
		await expect(failing.see('data:,', 'x', 5)).rejects.toThrow('inference.coop 500');
	});

	test('cooperative is the default until corporate is chosen', () => {
		expect(cleanAiChoice({}).cooperative).toBe(true);
		expect(cleanAiChoice({ cooperative: false }).cooperative).toBe(false);
	});
});
