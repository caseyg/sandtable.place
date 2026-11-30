/**
 * The Worker's side of voice notes on tables (`src/lib/voice-notes.ts` has the rules).
 *
 * Listening: the owner's browser opens a WebSocket and sends its microphone as raw 16-bit PCM;
 * the Worker hands that socket to a Workers AI speech model, which answers on it with what it
 * hears, as it hears it. Deepgram's Flux is the default because it marks the end of a turn of
 * speech, which is where one block ends and the next begins. No audio is kept anywhere.
 *
 * Refining: one small completion about a finished block (fix what was misheard, name the block
 * it follows), answered by Workers AI unless `VOICE_TEXT_MODEL` names a keyed provider (`./text-model`).
 */
import { VOICE_MODEL, VOICE_TERMS_MAX, cleanWords, parseRefine, readable, refineLog, withoutWords, refinePrompt, shortIds, type VoiceRefineAnswer, type VoiceRefineRequest } from '../voice-notes';
import type { ChatModelEnv } from './net/model-provider';
import { parseSummary, summaryPrompt, type SummaryAnswer, type SummaryRequest } from '../transcript';
import { textModel } from './text-model';

export interface VoiceEnv extends ChatModelEnv {
	AI?: { run(model: string, input: Record<string, unknown>, options?: Record<string, unknown>): Promise<unknown> };
	/** Another Workers AI realtime speech model, such as `@cf/deepgram/nova-3` for languages Flux doesn't hear. */
	VOICE_MODEL?: string;
	/** The model that corrects and places blocks, as the Model menu names it (`anthropic:claude-haiku-5-5`); the chat's own otherwise. */
	VOICE_TEXT_MODEL?: string;
	/** `on` sends the known words to the speech model as key terms. Off by default: Flux closed the socket when given them. */
	VOICE_KEYTERMS?: string;
}

const refuse = (status: number, message: string) => new Response(message, { status, headers: { 'cache-control': 'no-store' } });

function sameOrigin(request: Request): boolean {
	const origin = request.headers.get('origin');
	try {
		return !!origin && new URL(origin).host === new URL(request.url).host;
	} catch {
		return false;
	}
}

/** What each model is asked for: 16-bit PCM at the browser's rate, words as they come, and pauses marked. */
export function listenOptions(model: string, rate: number): Record<string, string> {
	const audio = { encoding: 'linear16', sample_rate: String(rate) };
	// Flux ends a turn when it is fairly sure the speaker is done, or after this much quiet. Before
	// that, when it is half sure, it says so (EagerEndOfTurn), which gives a model a head start.
	if (model.endsWith('/flux')) return { ...audio, eager_eot_threshold: '0.5', eot_threshold: '0.7', eot_timeout_ms: '3000' };
	return { ...audio, interim_results: 'true', smart_format: 'true', punctuate: 'true', endpointing: '800', utterance_end_ms: '1500', vad_events: 'true' };
}

/**
 * `GET /api/tables/voice/listen` as a WebSocket, from the site's own pages, for the signed-in
 * owner only (`owner` is the Worker's own check of the passkey session). Answers with the
 * model's socket, so audio goes up and transcripts come down without passing through any code here.
 */
export async function voiceListen(request: Request, env: VoiceEnv, owner: () => Promise<boolean>): Promise<Response> {
	if (request.headers.get('upgrade')?.toLowerCase() !== 'websocket') return refuse(426, 'Voice notes listen over a WebSocket.');
	if (!sameOrigin(request)) return refuse(403, 'Forbidden');
	if (!(await owner().catch(() => false))) return refuse(403, 'Sign in to use voice notes.');
	if (!env.AI) return refuse(503, 'No speech model here.');
	const asked = Number(new URL(request.url).searchParams.get('rate'));
	const rate = Number.isFinite(asked) && asked >= 8000 && asked <= 48000 ? Math.round(asked) : 16000;
	const model = env.VOICE_MODEL || VOICE_MODEL;
	// Known words could be the model's key terms, but Flux on Workers AI opened and then closed the socket at the first words when
	// given `keyterm` (Casey's preview, 2026-11-28), so they are sent only where `VOICE_KEYTERMS` says to try again. The text model gets them either way.
	const terms = env.VOICE_KEYTERMS === 'on' ? cleanWords(new URL(request.url).searchParams.getAll('term')).slice(0, VOICE_TERMS_MAX) : [];
	const open = async (input: Record<string, string | string[]>) => {
		const answer = await env.AI!.run(model, input, { websocket: true });
		return answer instanceof Response && answer.status < 400 ? answer : undefined;
	};
	try {
		const options = listenOptions(model, rate);
		const answer = (terms.length ? await open({ ...options, keyterm: terms }).catch((error) => {
			console.error(JSON.stringify({ event: 'voice_terms_refused', model, error: String((error as Error)?.message ?? error).slice(0, 200) }));
			return undefined;
		}) : undefined) ?? (await open(options));
		return answer ?? refuse(502, 'The speech model didn’t open.');
	} catch (error) {
		console.error(JSON.stringify({ event: 'voice_listen_failed', model, error: String((error as Error)?.message ?? error).slice(0, 200) }));
		return refuse(502, 'The speech model didn’t open.');
	}
}

/** The model that answers here (`./text-model`). */
export const fastTextModel = textModel;

export const canRefine = (env: VoiceEnv) => !!fastTextModel(env);

/** A finished block, corrected and placed by a model; `null` when no model can answer here. Throws when one fails. */
export async function refineSpeech(env: VoiceEnv, request: VoiceRefineRequest, signal?: AbortSignal, options: { cooperative?: boolean } = {}): Promise<VoiceRefineAnswer | null> {
	const found = fastTextModel(env, options);
	if (!found) return null;
	// The model is shown short ids (`b1`…) in place of the canvas's long random ones, and its answer is read back into them.
	const brief = shortIds(request);
	const { system, user } = refinePrompt(brief.request);
	const began = Date.now();
	// The passage comes back whole, so the answer is about as long as the passage.
	const ask = () => found.complete(system, user, { maxTokens: 2000, signal: signal ?? AbortSignal.timeout(20_000) });
	let reply = await ask();
	// An answer that can't be read (cut off at its limit, or not JSON) is asked for once more: a fast model's slip is rarely repeated.
	const retried = !readable(reply.text);
	if (retried) reply = await ask();
	const { text, input, output, usd } = reply;
	const answer = brief.back(parseRefine(text, brief.request));
	// One line per answer (`voice_refine`): what was heard, what came back, how long it took.
	console.log(JSON.stringify({ event: 'voice_refine', ...withoutWords(refineLog(request, text, answer, { ms: Date.now() - began, model: `${found.provider}:${found.model}`, input, output })), ...(retried ? { retried: true } : {}) }));
	return { ...answer, usage: { provider: found.provider, model: found.model, input, output, usd, speech: env.VOICE_MODEL || VOICE_MODEL } };
}

/**
 * A transcript summarised (`$lib/transcript`): an outline in Markdown and the passages most worth
 * quoting. `null` when no model can answer here; throws when one fails. Nothing is kept: the words
 * go to the model and the answer comes back, and the log says only how long it was.
 */
export async function summarizeTranscript(env: VoiceEnv, request: SummaryRequest, signal?: AbortSignal, options: { cooperative?: boolean } = {}): Promise<SummaryAnswer | null> {
	const found = fastTextModel(env, options);
	if (!found) return null;
	const { system, user } = summaryPrompt(request);
	const began = Date.now();
	const ask = () => found.complete(system, user, { maxTokens: 1500, signal: signal ?? AbortSignal.timeout(45_000) });
	let reply = await ask();
	let answer = parseSummary(reply.text, request);
	if (!answer) answer = parseSummary((reply = await ask()).text, request);
	console.log(JSON.stringify({ event: 'transcript_summary', ms: Date.now() - began, lines: request.lines.length, model: `${found.provider}:${found.model}`, input: reply.input, output: reply.output, ok: !!answer }));
	if (!answer) throw new Error('The model’s summary couldn’t be read');
	return { ...answer, usage: { provider: found.provider, model: found.model, input: reply.input, output: reply.output, usd: reply.usd } };
}
