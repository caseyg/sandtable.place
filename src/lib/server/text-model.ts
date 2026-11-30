/**
 * The text model that tidies voice notes and names untitled tables. Workers AI answers by default, on
 * the site's own Cloudflare account, so nothing is sent to another company. A model from a keyed
 * provider is used only when `VOICE_TEXT_MODEL` names one (`anthropic:claude-haiku-5-5`) and its key
 * is set.
 */
import { CHAT_PROVIDERS, modelKey } from '../chat-models';
import { COOP_TEXT_MODEL } from '../ai-features';
import { chatModels, type ChatModelEnv } from './net/model-provider';

/** Workers AI's model, unless `VOICE_TEXT_MODEL` names another `@cf/` one. */
export const WORKERS_TEXT_MODEL = '@cf/meta/llama-3.3-70b-instruct-fp8-fast';
/** Its price, dollars per million tokens. */
const WORKERS_PRICE = { input: 0.29, output: 2.25 };

export interface TextModelEnv extends ChatModelEnv {
	AI?: { run(model: string, input: Record<string, unknown>, options?: Record<string, unknown>): Promise<unknown> };
	VOICE_TEXT_MODEL?: string;
}

export interface TextAnswer { text: string; input: number; output: number; usd: number }
export interface TextModel {
	provider: string;
	model: string;
	complete(system: string, user: string, options: { maxTokens: number; signal?: AbortSignal }): Promise<TextAnswer>;
}

function workersModel(env: TextModelEnv, model: string): TextModel | undefined {
	const ai = env.AI;
	if (!ai) return undefined;
	return {
		provider: 'workers-ai',
		model,
		async complete(system, user, { maxTokens, signal }) {
			const run = ai.run(model, { messages: [{ role: 'system', content: system }, { role: 'user', content: user }], max_tokens: maxTokens, temperature: 0.2 });
			const answer = (await (signal ? Promise.race([run, new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(new Error('The model took too long')), { once: true }))]) : run)) as { response?: unknown; usage?: { prompt_tokens?: number; completion_tokens?: number } };
			const text = typeof answer?.response === 'string' ? answer.response : answer?.response ? JSON.stringify(answer.response) : '';
			const input = answer?.usage?.prompt_tokens ?? 0, output = answer?.usage?.completion_tokens ?? 0;
			return { text, input, output, usd: (input * WORKERS_PRICE.input + output * WORKERS_PRICE.output) / 1_000_000 };
		}
	};
}

function keyedModel(env: TextModelEnv, wanted: string): TextModel | undefined {
	const chat = chatModels(env);
	const ref = chat.resolve(wanted);
	const secret = ref && CHAT_PROVIDERS.find((one) => one.id === ref.provider)?.secret;
	if (!ref || !secret || !env[secret as keyof ChatModelEnv]) return undefined;
	const model = chat.models.getModel(ref.provider, ref.id);
	if (!model) return undefined;
	return {
		provider: model.provider,
		model: model.id,
		async complete(system, user, { maxTokens, signal }) {
			const reply = await chat.models.completeSimple(model, { systemPrompt: system, messages: [{ role: 'user', content: user, timestamp: Date.now() }] }, { maxTokens, reasoning: 'low', signal });
			if (reply.stopReason === 'error' || reply.stopReason === 'aborted') throw new Error(reply.errorMessage || 'The model stopped with an error');
			const used = reply.usage as { input?: number; output?: number; cacheRead?: number; cost?: { total?: number } } | undefined;
			const input = (used?.input ?? 0) + (used?.cacheRead ?? 0), output = used?.output ?? 0;
			const rates = model.cost as { input?: number; output?: number } | undefined;
			return { text: reply.content.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join(''), input, output, usd: used?.cost?.total ?? (input * (rates?.input ?? 0) + output * (rates?.output ?? 0)) / 1_000_000 };
		}
	};
}

/** Whether the cooperative text model can answer here: inference.coop's key is set. */
export const cooperativeReady = (env: TextModelEnv | undefined) => !!env?.INFERENCE_COOP_API_KEY;

/**
 * The model that answers here, or undefined where none can. With `cooperative` (the person chose
 * cooperative AI, `$lib/ai-features`) inference.coop answers where its key is set; otherwise Workers AI.
 */
export function textModel(env: TextModelEnv, options: { cooperative?: boolean } = {}): TextModel | undefined {
	if (options.cooperative && cooperativeReady(env)) {
		const coop = keyedModel(env, modelKey('inference-coop', COOP_TEXT_MODEL));
		if (coop) return coop;
	}
	const wanted = env.VOICE_TEXT_MODEL?.trim();
	if (wanted && !wanted.startsWith('@cf/')) {
		const keyed = keyedModel(env, wanted);
		if (keyed) return keyed;
	}
	return workersModel(env, wanted?.startsWith('@cf/') ? wanted : WORKERS_TEXT_MODEL);
}
