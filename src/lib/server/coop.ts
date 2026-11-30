/**
 * inference.coop, for people who chose cooperative AI (`$lib/ai-features`). Only its GreenPT models
 * are used, which run on renewable power; not its Tinfoil ones (Casey, 2026-11-30). It answers in
 * the OpenAI shape at `https://gateway.inference.coop/v1`, with the site's `INFERENCE_COOP_API_KEY`.
 *
 * - Finding similar things: `greenpt/qwen3-embedding-8b`. Its vectors are trained to be cut short
 *   (Matryoshka), so only the first `COOP_EMBED_DIMENSIONS` are kept, made unit length again.
 * - Reading pictures: `greenpt/deepseek-v4.1-flash`, which takes pictures, asked for the words in one
 *   and what it shows, as Moondream is on Workers AI.
 * - The text jobs (voice notes, naming tables) go through `server/text-model.ts` to `greenpt/glm-5.3-flash`.
 *
 * It has no model that puts words and pictures in one space, and no green one that hears speech, so
 * pictures are found by their words and voice notes are heard on Workers AI.
 */
import { COOP_EMBED_DIMENSIONS, COOP_EMBED_MODEL, COOP_VISION_MODEL } from '../ai-features';

export const COOP_URL = 'https://gateway.inference.coop/v1';

export interface Coop {
	/** Vectors for these texts, cut to `COOP_EMBED_DIMENSIONS`, and the tokens counted. */
	embed(input: string[]): Promise<{ vectors: number[][]; tokens: number }>;
	/** What the vision model says about a picture (a `data:` or https address). */
	see(image: string, prompt: string, maxTokens: number): Promise<{ said: string; input: number; output: number }>;
}

type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;

/** Cut to the first `size` numbers and made unit length again. */
export function shortened(vector: number[], size = COOP_EMBED_DIMENSIONS): number[] {
	const cut = vector.slice(0, size);
	const norm = Math.sqrt(cut.reduce((sum, value) => sum + value * value, 0)) || 1;
	return cut.map((value) => value / norm);
}

/** The co-op as a client, or undefined without its key. */
export function coop(env: { INFERENCE_COOP_API_KEY?: string } | undefined, fetcher: Fetcher = fetch): Coop | undefined {
	const key = env?.INFERENCE_COOP_API_KEY;
	if (!key) return undefined;
	const post = async (path: string, body: unknown, signal?: AbortSignal) => {
		const response = await fetcher(`${COOP_URL}${path}`, { method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify(body), signal: signal ?? AbortSignal.timeout(60_000) });
		// The status only: an error page may repeat what was sent, which may be someone's private words.
		if (!response.ok) throw new Error(`inference.coop ${response.status}`);
		return (await response.json()) as Record<string, unknown>;
	};
	return {
		async embed(input) {
			const answer = await post('/embeddings', { model: COOP_EMBED_MODEL, input });
			const data = [...((answer.data as { index?: number; embedding?: number[] }[] | undefined) ?? [])].sort((a, b) => (a.index ?? 0) - (b.index ?? 0)).map((entry) => entry.embedding ?? []);
			if (data.length !== input.length || data.some((vector) => vector.length < COOP_EMBED_DIMENSIONS)) throw new Error('inference.coop sent no vectors.');
			const usage = answer.usage as { prompt_tokens?: number; total_tokens?: number } | undefined;
			return { vectors: data.map((vector) => shortened(vector)), tokens: usage?.prompt_tokens ?? usage?.total_tokens ?? 0 };
		},
		async see(image, prompt, maxTokens) {
			const answer = await post('/chat/completions', {
				model: COOP_VISION_MODEL, max_tokens: maxTokens, temperature: 0,
				messages: [{ role: 'user', content: [{ type: 'image_url', image_url: { url: image } }, { type: 'text', text: prompt }] }]
			});
			const said = (answer.choices as { message?: { content?: unknown } }[] | undefined)?.[0]?.message?.content;
			if (typeof said !== 'string') throw new Error('inference.coop sent no answer.');
			const usage = answer.usage as { prompt_tokens?: number; completion_tokens?: number } | undefined;
			return { said, input: usage?.prompt_tokens ?? 0, output: usage?.completion_tokens ?? 0 };
		}
	};
}
