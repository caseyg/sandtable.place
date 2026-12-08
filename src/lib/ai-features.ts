/**
 * Sandtable's AI features, each one off until its person turns it on. Shared by the account page and
 * the first sign-in (which explain each one), the table page (which hides what is off) and the server
 * (which refuses it).
 *
 * A feature works on a table only while the table's owner and everyone who has joined it has that
 * feature on (`server/ai-settings.ts`), so nobody's words, voice or pictures go to a model on a table
 * they're part of unless they chose that.
 *
 * Every model runs on Cloudflare Workers AI unless the person chose cooperative AI, which sends the jobs
 * inference.coop's GreenPT models can do (text, reading pictures, finding similar things) there instead
 * (`server/text-model.ts`, `server/coop.ts`). Keep the model names in step with the code that calls
 * them (`voice-notes.ts`, `server/text-model.ts`, `server/coop.ts`, `server/sources/embed.ts`).
 */

export type AiFeature = 'voice' | 'naming' | 'reorganize' | 'similar' | 'pictures';

/**
 * Which features a person has on. Anything missing is off. `cooperative` asks for the cooperative
 * provider (inference.coop) wherever it offers the model, instead of the corporate one (Workers AI).
 * It is the default: only `cooperative: false` chooses corporate.
 */
export type AiChoice = Partial<Record<AiFeature, boolean>> & { cooperative?: boolean };

export interface AiModel {
	/** What it does in this feature, in a few words. */
	role: string;
	/** The model, as its maker names it. */
	name: string;
	/** Who made it. */
	maker: string;
	/** Where it runs. */
	provider: string;
	/** Its id, for anyone who wants to look it up. */
	id: string;
	/** What it costs, in plain words. */
	price: string;
	/** The same job done by a cooperative provider instead, where there is one. */
	cooperative?: Omit<AiModel, 'role' | 'cooperative' | 'withoutCooperative' | 'skippedWhenCooperative'>;
	/** With no cooperative model: what happens to this job when cooperative is chosen. */
	withoutCooperative?: string;
	/** Not done at all when cooperative is chosen (rather than left on the corporate provider). */
	skippedWhenCooperative?: boolean;
}

/** The two kinds of provider a person can choose between. */
export const AI_PROVIDERS = {
	corporate: { name: 'Corporate', provider: 'Cloudflare Workers AI', about: 'Cloudflare, a public company, runs open models on its own network, the same one Sandtable runs on. Nothing leaves Cloudflare. Cloudflare says it doesn’t use what is sent to train models.' },
	cooperative: { name: 'Cooperative', provider: 'inference.coop', about: 'inference.coop is a cooperative owned by its members. Sandtable uses only the models it runs with GreenPT, on renewable power. What is sent leaves Cloudflare for GreenPT’s servers. Hearing voice notes stays on Workers AI, and pictures are found by their words rather than by how they look. Its prices are in euros, billed in dollars at the day’s rate.' }
} as const;

/**
 * inference.coop's GreenPT models (docs.inference.coop/guides/models, read 2026-11-30), the ones on
 * renewable power, never its Tinfoil ones (Casey, 2026-11-30). The text model is as `$lib/chat-models` lists it.
 */
export const COOP_TEXT_MODEL = 'greenpt/glm-5.3-flash';
/** What reorganizes notes on Workers AI (`server/reorganize.ts`). */
export const REORGANIZE_WORKERS_MODEL = '@cf/openai/gpt-oss-120b';
export const COOP_VISION_MODEL = 'greenpt/deepseek-v4.1-flash';
export const COOP_EMBED_MODEL = 'greenpt/qwen3-embedding-8b';
/** Its 4096 numbers cut to the first 1024 (it is trained to be cut short): a quarter of the storage. */
export const COOP_EMBED_DIMENSIONS = 1024;
const COOP = 'inference.coop, run by GreenPT';
const LLAMA = { name: 'Llama 3.3 70B', maker: 'Meta', provider: 'Cloudflare Workers AI', id: '@cf/meta/llama-3.3-70b-instruct-fp8-fast', price: '$0.29 per million tokens in and $2.25 per million out, about a tenth of a cent a note' };
const GLM = { name: 'GLM 5.3 Flash', maker: 'Zhipu AI', provider: COOP, id: COOP_TEXT_MODEL, price: '€0.11 per million tokens in and €0.44 per million out, about a quarter of the corporate price, on renewable power' };

export interface AiFeatureInfo {
	id: AiFeature;
	name: string;
	icon: string;
	/** What it lets you do, in plain words. */
	enables: string;
	/** What is sent to a model, and when. */
	sends: string;
	/** What still works with it off. */
	without: string;
	models: AiModel[];
}

const WORKERS_AI = 'Cloudflare Workers AI';

export const AI_FEATURES: readonly AiFeatureInfo[] = [
	{
		id: 'voice', name: 'Voice notes', icon: '🎙️',
		enables: 'Talk to a table and see your words written down as notes, tidied up and placed beside what you were talking about. You can also say things like “show similar items” or “group these”, or keep a voice note or a call as one transcript to search, quote from and summarize.',
		sends: 'Your microphone’s sound while a voice note is on, and the words it heard. On a call, everyone else’s voice too, which is why everyone on the table has to have this on.',
		without: 'Typing notes works the same. The microphone button is hidden.',
		models: [
			{ role: 'Hears what you say', name: 'Flux', maker: 'Deepgram', provider: WORKERS_AI, id: '@cf/deepgram/flux', price: 'About three quarters of a cent a minute of talking', withoutCooperative: 'No cooperative model on renewable power hears speech as you talk yet, so this stays on Workers AI.' },
			{ role: 'Tidies the words, follows spoken commands and summarizes transcripts', ...LLAMA, cooperative: GLM }
		]
	},
	{
		id: 'naming', name: 'Naming tables', icon: '🏷️',
		enables: 'A table you leave untitled is given a short name from what’s on it, so it’s easy to find later.',
		sends: 'The titles and a little of the text of the blocks on an untitled table, once it has been left alone for a while.',
		without: 'Untitled tables stay untitled until you name them.',
		models: [{ role: 'Suggests a name', ...LLAMA, price: LLAMA.price.replace('a note', 'a name'), cooperative: { ...GLM, price: GLM.price.replace('a note', 'a name') } }]
	},
	{
		id: 'reorganize', name: 'Reorganizing notes', icon: '🗂️',
		enables: 'Select part of a mind map and choose Reorganize: its notes are set out again as a clearer outline, related points gathered under a few subjects. Nothing is reworded or removed, and one undo puts it back as it was.',
		sends: 'The words of the notes you selected, and which hangs from which, each time you choose Reorganize.',
		without: 'Mind maps are rearranged by hand, by dragging notes.',
		models: [{ role: 'Sets the notes out again', name: 'gpt-oss-120b', maker: 'OpenAI', provider: WORKERS_AI, id: REORGANIZE_WORKERS_MODEL, price: '$0.35 per million tokens in and $0.75 per million out, about a tenth of a cent for a hundred notes', cooperative: { ...GLM, price: GLM.price.replace('about a quarter of the corporate price', 'about a tenth of a cent for a hundred notes') } }]
	},
	{
		id: 'similar', name: 'Finding similar things', icon: '🧲',
		enables: 'Find things you saved that are like a block, even when they share no words with it: “similar” in the add menu, down to the paragraphs inside long pages, and search that finds things by meaning.',
		sends: 'The title and text of each thing copied from your sources, once, to turn it into a list of numbers that says what it is about; a long page’s text and your highlights in it are also sent a paragraph or so at a time, up to 40 parts a page, so each part can be found on its own. The numbers for public items are shared, so the same public post isn’t sent twice.',
		without: 'Search finds things by their words. Nothing you saved is sent to a model.',
		models: [{ role: 'Turns text into numbers that can be compared', name: 'EmbeddingGemma', maker: 'Google', provider: WORKERS_AI, id: '@cf/google/embeddinggemma-2', price: 'About a quarter of a cent for every thousand things copied, and about a cent more for every thousand long pages taken a paragraph at a time',
				cooperative: { name: 'Qwen3 Embedding 8B', maker: 'Alibaba', provider: COOP, id: COOP_EMBED_MODEL, price: '$0.25 per million tokens, about 40 cents for every thousand things copied and about $1 more for every thousand long pages taken a paragraph at a time, on renewable power' } }]
	},
	{
		id: 'pictures', name: 'Reading pictures', icon: '🖼️',
		enables: 'Pictures you saved can be found by what’s in them and by the words written in them, and pictures that look alike find each other.',
		sends: 'Each picture copied from your sources, once.',
		without: 'Pictures are found by their captions and alt text only.',
		models: [
			{ role: 'Reads the words in a picture, and says what it shows', name: 'Moondream 3.1', maker: 'Moondream', provider: WORKERS_AI, id: '@cf/moondream/moondream3.1-9B-A2B', price: 'About 80 cents for every thousand pictures',
				cooperative: { name: 'DeepSeek V4.1 Flash', maker: 'DeepSeek', provider: COOP, id: COOP_VISION_MODEL, price: '€0.36 per million tokens in and €1.45 per million out, about €2 for every thousand pictures, on renewable power' } },
			{ role: 'Turns a picture into numbers that can be compared', name: 'EmbeddingGemma', maker: 'Google', provider: WORKERS_AI, id: '@cf/google/embeddinggemma-2', price: 'Less than a tenth of a cent for every thousand pictures',
				skippedWhenCooperative: true, withoutCooperative: 'No cooperative model does this, so with cooperative chosen it isn’t done: pictures are found by their words and what they show, not by how they look.' }
		]
	}
];

export const AI_FEATURE_IDS: readonly AiFeature[] = AI_FEATURES.map((feature) => feature.id);
export const isAiFeature = (value: unknown): value is AiFeature => AI_FEATURE_IDS.includes(value as AiFeature);
export const aiFeature = (id: AiFeature) => AI_FEATURES.find((feature) => feature.id === id)!;

/** A choice as sent from a browser or read from the database, keeping only features turned on. */
export function cleanAiChoice(value: unknown): AiChoice {
	let raw = value;
	if (typeof raw === 'string') { try { raw = JSON.parse(raw); } catch { raw = {}; } }
	const given = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
	const choice: AiChoice = {};
	for (const id of AI_FEATURE_IDS) if (given[id] === true) choice[id] = true;
	// Cooperative unless corporate was chosen (Casey, 2026-11-30: cooperative is the default).
	choice.cooperative = given.cooperative !== false && given.corporate !== true;
	return choice;
}

/** What is on where several people have to agree: on only where everyone has it on. */
export function sharedAi(choices: AiChoice[]): AiChoice {
	const shared: AiChoice = {};
	for (const id of AI_FEATURE_IDS) if (choices.length && choices.every((choice) => choice[id] === true)) shared[id] = true;
	return shared;
}

/** What the account page and first sign-in say about where it all runs. */
/** A token is how models count text: about three quarters of a word. */
export const TOKEN_NOTE = 'A token is about three quarters of a word. Casey pays for all of it.';


export const anyAi = (choice: AiChoice) => AI_FEATURE_IDS.some((id) => choice[id] === true);
