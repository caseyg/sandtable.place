/**
 * The Worker's side of reorganizing a section of a mind map (`$lib/reorganize` has the rules): one
 * completion. Cooperative AI answers with its text model (`./text-model`); on Workers AI it is
 * OpenAI's gpt-oss-120b rather than the Llama that tidies voice notes: tried on Casey's call map
 * (150 notes, 2026-12-04), Llama gave the outline back nearly as it was, while gpt-oss gathered the
 * trees under a few subjects, for less. Nothing is kept: the notes go to the model and the outline
 * comes back, and the log says only how many there were and how long it took.
 */
import { REORGANIZE_WORKERS_MODEL } from '../ai-features';
import { parseReorganize, parseSort, revisePrompt, reviseSortPrompt, type ReorganizeAnswer, type ReorganizeRequest, type Revise, type SortGroup, type SortTree } from '../reorganize';
import { cooperativeReady, textModel, type TextModel, type TextModelEnv } from './text-model';

/** Its price on Workers AI, dollars per million tokens. */
const GPT_OSS_PRICE = { input: 0.35, output: 0.75 };

/** gpt-oss on Workers AI, which answers chat messages as OpenAI does (`choices`), thinking first (at medium effort it gathered a made-up call's people and plans under two subjects; at low it wrapped each branch in a heading of its own). */
function gptOss(env: TextModelEnv): TextModel | undefined {
	const ai = env.AI;
	if (!ai) return undefined;
	return {
		provider: 'workers-ai',
		model: REORGANIZE_WORKERS_MODEL,
		async complete(system, user, { maxTokens, signal }) {
			const run = ai.run(REORGANIZE_WORKERS_MODEL, { messages: [{ role: 'system', content: system }, { role: 'user', content: user }], max_tokens: maxTokens, reasoning_effort: 'medium' });
			const answer = (await (signal ? Promise.race([run, new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(new Error('The model took too long')), { once: true }))]) : run)) as { choices?: { message?: { content?: unknown } }[]; response?: unknown; usage?: { prompt_tokens?: number; completion_tokens?: number } };
			const said = answer?.choices?.[0]?.message?.content ?? answer?.response;
			const text = typeof said === 'string' ? said : '';
			const input = answer?.usage?.prompt_tokens ?? 0, output = answer?.usage?.completion_tokens ?? 0;
			return { text, input, output, usd: (input * GPT_OSS_PRICE.input + output * GPT_OSS_PRICE.output) / 1_000_000 };
		}
	};
}

/** The section set out again; null when no model can answer here. Throws when the model fails, or answers with nothing that reads as an outline twice. */
/** The model for reorganizing: cooperative AI's when chosen and set up, else gpt-oss on Workers AI. */
const modelFor = (env: TextModelEnv, options: { cooperative?: boolean }) => (options.cooperative && cooperativeReady(env) ? textModel(env, options) : gptOss(env) ?? textModel(env, options));

/** A big part's trees sorted by subject (`$lib/reorganize`, in parts); null when no model can answer here. */
export async function sortTrees(env: TextModelEnv, trees: SortTree[], signal?: AbortSignal, options: { cooperative?: boolean; revise?: Revise } = {}): Promise<{ groups: SortGroup[] } | null> {
	const found = modelFor(env, options);
	if (!found) return null;
	const { system, user, ids } = reviseSortPrompt(trees, options.revise);
	const began = Date.now();
	const ask = () => found.complete(system, user, { maxTokens: Math.min(10000, 3000 + trees.length * 30), signal: signal ?? AbortSignal.timeout(90_000) });
	let reply = await ask();
	let groups = parseSort(reply.text, trees, ids);
	if (!groups) groups = parseSort((reply = await ask()).text, trees, ids);
	console.log(JSON.stringify({ event: 'reorganize_sort', ms: Date.now() - began, trees: trees.length, revised: !!options.revise, subjects: groups?.length ?? 0, model: `${found.provider}:${found.model}`, input: reply.input, output: reply.output, ok: !!groups }));
	if (!groups) throw new Error('The model’s subjects couldn’t be read');
	return { groups };
}

export async function reorganizeSection(env: TextModelEnv, request: ReorganizeRequest, signal?: AbortSignal, options: { cooperative?: boolean; revise?: Revise } = {}): Promise<ReorganizeAnswer | null> {
	const found = modelFor(env, options);
	if (!found) return null;
	const { system, user, ids } = revisePrompt(request, options.revise);
	const began = Date.now();
	// Each note comes back as a line of about a dozen tokens, after a little thinking.
	const ask = () => found.complete(system, user, { maxTokens: Math.min(10000, 3000 + request.notes.length * 25), signal: signal ?? AbortSignal.timeout(90_000) });
	let reply = await ask();
	let lines = parseReorganize(reply.text, request, ids);
	if (!lines) lines = parseReorganize((reply = await ask()).text, request, ids);
	console.log(JSON.stringify({ event: 'reorganize', ms: Date.now() - began, notes: request.notes.length, revised: !!options.revise, headings: lines?.filter((line) => line.text !== undefined).length ?? 0, model: `${found.provider}:${found.model}`, input: reply.input, output: reply.output, ok: !!lines }));
	if (!lines) throw new Error('The model’s outline couldn’t be read');
	return { lines, usage: { provider: found.provider, model: found.model, input: reply.input, output: reply.output, usd: reply.usd } };
}
