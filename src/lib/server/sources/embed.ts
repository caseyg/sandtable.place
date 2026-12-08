/**
 * Likeness between saved things, pictures included. Each document's words, and its picture when it
 * has one, are embedded with a multimodal model on Workers AI (`@cf/google/embeddinggemma-2`, which
 * puts text and images in one space and keeps nothing it is sent), so words find pictures and a
 * picture finds pictures like it. The vectors live in the index's own database, beside the
 * documents, and are compared there: no other service holds them.
 *
 * The words in a picture are read too (`imageWords`), by a vision model on Workers AI that also
 * keeps nothing, and kept in the index by the picture's address: read once, then searched and
 * compared like any other words.
 *
 * Without the `AI` binding none of this runs, and the rest of the cache works as before.
 */
import { viewImage } from '../net/view-image';
import type { Commons } from '../commons';
import { LIKE_SEEDS_MAX, type LikeSeed } from '../../table-feed';
import { READ_MARK, ftsTerms, pictureKey, type SourceHit, type SourceIndex } from './index';
import { FETCH_AT_ONCE, PictureGone, fetchPictureBytes, inTurn, keepPicture, type PictureBucket, type PictureEnv } from './pictures';
import type { Coop } from '../coop';
import { ownAddress } from './uploads';
import { passagesOf } from './passages';
import { COOP_EMBED_DIMENSIONS, COOP_EMBED_MODEL, COOP_VISION_MODEL } from '../../ai-features';

export const EMBED_MODEL = '@cf/google/embeddinggemma-2';
/** Shorter vectors than the model's 768: a third of the storage for a small cost in quality. */
export const EMBED_DIMENSIONS = 256;
/** Documents sent to the embedding model in one call. */
const TEXT_BATCH = 16;
/** Documents embedded in one round, as several calls at once: reading pictures queues documents far faster than one call a round clears them. */
export const TEXT_ROUND = 96;
/** Pictures embedded in one round, `IMAGE_AT_ONCE` at a time. */
export const IMAGE_BATCH = 48;
/** Four at once. The store went over its memory limit for a few minutes at this pace once, in the same minutes large pictures were first being kept whole; it is back here now those are streamed. */
const IMAGE_AT_ONCE = 4;
/** Characters of a document that are embedded: its title, summary, highlights and opening. */
const TEXT_CHARS = 6000;

type Content = string | ({ type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } })[];
interface EmbedInput { input?: string[]; messages?: { role: 'user'; content: Content }[][]; dimensions: number }
export interface EmbedEnv {
	AI?: { run(model: string, input: never): Promise<unknown> };
	IMAGES?: ImagesBinding;
	/** Another vision model to read pictures with, in place of `READ_MODEL`. */
	SOURCES_READ_MODEL?: string;
	/** How a picture is fetched, as a `data:` address; tests give their own. */
	see?: (url: string) => Promise<string>;
	/** Where pictures are kept (`pictures.ts`); without it they are fetched from their addresses each time. */
	STATE?: PictureBucket;
	fetchPicture?: PictureEnv['fetchPicture'];
	/** The shared cache of public work (`../commons.ts`); only public items are looked up in it or added. */
	COMMONS?: Commons;
	/** A picture the site itself keeps (one set down on a table, `uploads.ts`), read from where it is kept; null for any other. */
	ownPicture?: (url: string) => Promise<{ type: string; data: Uint8Array<ArrayBuffer> } | null>;
	/**
	 * inference.coop, when the person chose cooperative AI (`../coop.ts`): words are embedded and
	 * pictures read there instead. It has no model for pictures' likeness, so none is worked out.
	 */
	COOP?: Coop;
}

/** The embedding model and size this copy's vectors are made with: the shared cache keeps each apart. */
const embedding = (env: EmbedEnv): [string, number] => (env.COOP ? [COOP_EMBED_MODEL, COOP_EMBED_DIMENSIONS] : [EMBED_MODEL, EMBED_DIMENSIONS]);
/** The model pictures are read with here. */
const readModel = (env: EmbedEnv) => (env.COOP ? COOP_VISION_MODEL : env.SOURCES_READ_MODEL || READ_MODEL);

/** Reads the words in a picture: small, made for it, and keeps nothing it is sent. */
export const READ_MODEL = '@cf/moondream/moondream3.1-9B-A2B';
/** What a general vision model (inference.coop's) is asked for in place of Moondream's own captioning. */
const ABOUT_PROMPT = 'Describe what this image shows in one to three plain sentences. Reply with the description alone.';
const READ_PROMPT = 'Transcribe the text that can be clearly read in this image, exactly as written, in reading order. Leave out any text that is too small or too blurred to read for certain, and never guess at words. Reply with the text alone. If the image has no readable text, reply with the single word NONE.';
/** Pictures read for the first time in one question: each is a call to the model. */
const READ_AT_ONCE = 4;
/** Fewer words than this in a picture say too little to find anything by. */
const READ_WORTH = 12;

/** Vectors for the inputs, and the tokens the model counted for them (0 when it didn't say). */
async function counted(env: EmbedEnv, input: Omit<EmbedInput, 'dimensions'>): Promise<{ vectors: number[][]; tokens: number }> {
	if (env.COOP) {
		if (!input.input) throw new Error('inference.coop has no model for what pictures look like.');
		return env.COOP.embed(input.input);
	}
	const answer = (await env.AI!.run(EMBED_MODEL, { ...input, dimensions: EMBED_DIMENSIONS } as never)) as { data?: { index?: number; embedding?: number[] }[]; usage?: unknown };
	const data = [...(answer.data ?? [])].sort((a, b) => (a.index ?? 0) - (b.index ?? 0)).map((entry) => entry.embedding ?? []);
	if (!data.length || data.some((vector) => !vector.length)) throw new Error('The embedding model sent no vectors.');
	return { vectors: data, tokens: tokens(answer.usage, 'prompt_tokens', 'input_tokens', 'total_tokens') };
}

const run = async (env: EmbedEnv, input: Omit<EmbedInput, 'dimensions'>): Promise<number[][]> => (await counted(env, input)).vectors;

/** What embedding has used since it began being counted, as the model counts it; kept in the index's state under `EMBED_USAGE`. */
export interface EmbedUsage { text: { count: number; tokens: number }; images: { count: number; tokens: number; shrunk?: number } }
export const EMBED_USAGE = 'embed:usage';
function used(index: SourceIndex, what: 'text' | 'images', count: number, spent: number, shrunk = 0): void {
	const had = index.state<EmbedUsage>(EMBED_USAGE) ?? { text: { count: 0, tokens: 0 }, images: { count: 0, tokens: 0 } };
	// Counted only when the model said what it used, so the average a document stays true.
	if (spent > 0) index.setState(EMBED_USAGE, { ...had, [what]: { count: had[what].count + count, tokens: had[what].tokens + spent, ...(what === 'images' ? { shrunk: (had.images.shrunk ?? 0) + shrunk } : {}) } });
}

/** The model's own way of marking what is a document and what is a question. */
export const asDocument = (title: string, text: string) => `title: ${title.replace(/\s+/g, ' ').trim() || 'none'} | text: ${text}`;
export const asQuery = (words: string) => `task: search result | query: ${words}`;

/** A stored copy this small is handed to the vision model as it is; a larger one is shrunk first, as a fetched one is. */
const AS_IS_BYTES = 1_200_000;
const AS_IS = /^image\/(jpeg|png|webp|gif)$/;

const base64 = (bytes: Uint8Array) => {
	let binary = '';
	for (let at = 0; at < bytes.length; at += 0x8000) binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
	return btoa(binary);
};

/**
 * A picture as a `data:` address for a model. With somewhere to keep pictures, the site's own copy
 * is what is read for a picture one of the saves shows (fetched and stored first when there is none yet), so a picture is fetched from
 * its address once and still read after that address has gone. `asIs` hands over a small stored
 * copy without shrinking it.
 */
async function picture(env: EmbedEnv, url: string, index?: SourceIndex, { asIs = false, shrunk }: { asIs?: boolean; shrunk?: () => void } = {}): Promise<string> {
	try {
		return await inTurn(async () => {
			if (env.see) return await env.see(url);
			// The site's own file is never fetched from the site's own address.
			const own = await env.ownPicture?.(url);
			let kept: { type: string; data?: Uint8Array<ArrayBuffer> } | undefined = own ?? undefined;
			if (!own && index && env.STATE && index.showsPicture(url)) {
				// The bucket's own trouble is no reason not to read the picture from its address.
				kept = await keepPicture(index, env as PictureEnv, url, undefined, { large: false }).catch((error) => { if (error instanceof PictureGone) throw error; return undefined; });
			}
			// One too large to hold is kept without its bytes coming here, and is too large to read too.
			if (kept && !kept.data) throw new PictureGone('That picture is too large to look at here.');
			const copy = kept?.data ? { type: kept.type, data: kept.data } : undefined;
			if (copy && asIs && AS_IS.test(copy.type) && copy.data.length <= AS_IS_BYTES) return `data:${copy.type};base64,${base64(copy.data)}`;
			shrunk?.();
			const image = await viewImage(url, { origin: 'https://sandtable.place/', images: env.IMAGES, fetcher: copy ? async () => new Response(copy.data, { headers: { 'content-type': copy.type } }) : fetchPictureBytes });
			return `data:${image.mimeType};base64,${image.data}`;
		});
	} catch (error) {
		throw error instanceof PictureGone ? error : new PictureGone(String((error as Error)?.message ?? error));
	}
}

export { FETCH_AT_ONCE, PictureGone };

/** What the model said, as the words alone: no fence or quotes around them, and nothing at all when it found none. */
export function readWords(said: string): string {
	const words = said.replace(/^```\w*\n?|```$/g, '').trim().replace(/^["“]([\s\S]*)["”]$/, '$1').trim();
	return /^(none|(there is )?no (readable |visible )?text( (is|was|can be) (found|visible|present|read))?( in (this|the) (image|picture))?)[.!]?$/i.test(words) ? '' : words;
}

/**
 * A model stuck saying one thing over and over ("pink, gray, pink, gray, …"): cut where the same
 * few words come a fourth time running, keeping them once.
 */
export function unlooped(text: string): string {
	const looked = text.slice(0, 6000);
	// Word by word and never by one pattern over the whole text: a pattern that tries every way to split a
	// run of dashes takes longer than a round has.
	const words = [...looked.matchAll(/[\p{L}\p{N}'’&]+/gu)].slice(0, 1500).map((found) => ({ word: found[0].toLowerCase(), at: found.index, end: found.index + found[0].length }));
	for (let start = 0; start < words.length; start++) {
		for (let unit = 1; unit <= 6; unit++) {
			let same = start;
			while (same + unit < words.length && words[same].word === words[same + unit].word) same++;
			// Four times running: three more units' worth of words matching the ones before them.
			if (same - start >= unit * 3) return looked.slice(0, words[start + unit - 1].end);
		}
	}
	// One mark over and over (a rule of dashes, a row of dots) says nothing either.
	return text.replace(/([^\p{L}\p{N}\s])\1{5,}/gu, '$1$1$1');
}

/** What the model said a picture shows, as a sentence or three: no label, no loop, nothing cut off mid-sentence. */
export function readAbout(said: string): string {
	let about = unlooped(said.replace(/[>*_#]*\b(description|caption)[*_]*\s*:[*_]*\s*/gi, '').replace(/\s+/g, ' ').trim());
	const sentences = about.match(/[^.!?]+[.!?]+(?=\s|$)/g);
	// The same sentence said again is said once.
	if (sentences) about = sentences.map((sentence) => sentence.trim()).filter((sentence, at, all) => all.indexOf(sentence) === at).slice(0, 3).join(' ');
	if (about.length > 500) about = about.slice(0, 500).replace(/\s+\S*$/, '') + '…';
	return about.split(/\s+/).length < 3 ? '' : about;
}

/** What reading has cost so far, as the model counts it; kept in the index's state under `READ_USAGE`. */
export interface ReadUsage { pictures: number; input: number; output: number }
export const READ_USAGE = 'read:usage';
/** Workers AI's prices for `READ_MODEL`, dollars per million tokens. */
export const READ_PRICE = { input: 0.3, output: 1 };

const tokens = (from: unknown, ...names: string[]) => { for (const name of names) { const value = (from as Record<string, unknown> | undefined)?.[name]; if (typeof value === 'number') return value; } return 0; };

/** Where a model may put its words, nearest first: Moondream's own names, Workers AI's usual ones, and the OpenAI shape. */
const SAID_IN = ['answer', 'response', 'caption', 'output_text', 'text', 'content', 'result', 'output', 'message', 'choices', 'data'];

/** The words in whatever the model sent back, however it wrapped them; undefined when there are none. */
export function saidIn(answer: unknown, depth = 0): string | undefined {
	if (typeof answer === 'string') return answer;
	if (!answer || typeof answer !== 'object' || depth > 4) return undefined;
	if (Array.isArray(answer)) { for (const one of answer) { const said = saidIn(one, depth + 1); if (said !== undefined) return said; } return undefined; }
	for (const key of SAID_IN) {
		const said = saidIn((answer as Record<string, unknown>)[key], depth + 1);
		if (said !== undefined) return said;
	}
	return undefined;
}

/** How an answer was laid out, without what it says: its keys and their kinds, two levels down. */
export function shapeOf(answer: unknown, depth = 0): string {
	if (answer === null) return 'null';
	if (Array.isArray(answer)) return `[${answer.length ? shapeOf(answer[0], depth + 1) : ''}]`;
	if (typeof answer !== 'object') return typeof answer;
	const name = (answer as object).constructor?.name;
	if (name && name !== 'Object') return name;
	if (depth > 1) return 'object';
	return `{${Object.entries(answer as Record<string, unknown>).slice(0, 12).map(([key, value]) => `${key}: ${key === 'finish_reason' && typeof value === 'string' ? JSON.stringify(value.slice(0, 30)) : shapeOf(value, depth + 1)}`).join(', ')}}`.slice(0, 200);
}

/** Where a streamed piece's words may be, in the order streams name them. */
const PIECE_IN = ['response', 'answer', 'caption', 'chunk', 'delta', 'text', 'content', 'token', 'choices'];
const pieceIn = (piece: unknown, depth = 0): string | undefined => {
	if (typeof piece === 'string') return piece;
	if (!piece || typeof piece !== 'object' || depth > 4) return undefined;
	if (Array.isArray(piece)) return piece.map((one) => pieceIn(one, depth + 1) ?? '').join('') || undefined;
	for (const key of PIECE_IN) { const said = pieceIn((piece as Record<string, unknown>)[key], depth + 1); if (said !== undefined) return said; }
	return undefined;
};

/**
 * An answer that came as a stream, put back together: the whole body when it is one JSON answer,
 * otherwise server-sent events whose pieces are joined, with the counts from whichever event had them.
 */
export async function gathered(stream: ReadableStream<Uint8Array>): Promise<unknown> {
	const body = (await new Response(stream).text()).trim();
	try { return JSON.parse(body); } catch { /* events, then */ }
	const events = body.split(/\r?\n/).filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trim()).filter((line) => line && line !== '[DONE]');
	if (!events.length) return body;
	let answer = '', usage: unknown, metrics: unknown, whole: unknown;
	for (const event of events) {
		let piece: unknown;
		try { piece = JSON.parse(event); } catch { answer += event; continue; }
		if (piece && typeof piece === 'object') {
			const fields = piece as Record<string, unknown>;
			usage = fields.usage ?? usage;
			metrics = fields.metrics ?? metrics;
			// A last event that repeats the whole answer wins over the pieces before it.
			const full = fields.answer ?? fields.caption;
			if (typeof full === 'string' && 'finish_reason' in fields && answer) { whole = full; continue; }
		}
		answer += pieceIn(piece) ?? '';
	}
	return { answer: typeof whole === 'string' ? whole : answer, usage, metrics };
}

/** One call to the vision model about one picture; answers what it said and the tokens it counted. */
async function ask(env: EmbedEnv, input: Record<string, unknown>): Promise<{ said: string; input: number; output: number }> {
	const sent = await env.AI!.run(env.SOURCES_READ_MODEL || READ_MODEL, { ...input, stream: false } as never);
	// This model answers as a stream even when not asked to.
	const answer = (sent instanceof ReadableStream ? await gathered(sent) : sent) as { metrics?: unknown; usage?: unknown; result?: { metrics?: unknown; usage?: unknown } } | string;
	const said = saidIn(answer);
	// Not the answer itself, which may be a private picture's words: only how it was laid out, to mend the reading by.
	if (said === undefined) throw new Error(`The vision model sent no answer. It sent ${shapeOf(answer)}`);
	// However the model names its counts.
	const counts = typeof answer === 'object' && answer ? answer.usage ?? answer.metrics ?? answer.result?.usage ?? answer.result?.metrics : undefined;
	return { said, input: tokens(counts, 'input_tokens', 'prompt_tokens'), output: tokens(counts, 'output_tokens', 'completion_tokens') };
}

/**
 * Reads one picture: its words and what it shows, asked apart and at once. Asked for both in one
 * answer, the model skipped the words or ran the two together.
 */
async function read(env: EmbedEnv, data: string, index?: SourceIndex): Promise<{ words: string; about: string }> {
	const coop = env.COOP;
	const [words, about] = await Promise.all(coop ? [
		coop.see(data, READ_PROMPT, 1200),
		coop.see(data, ABOUT_PROMPT, 160)
	] : [
		ask(env, { task: 'query', image: data, question: READ_PROMPT, reasoning: false, temperature: 0, max_tokens: 1200 }),
		// The model's own captioning, kept short: a little chance in the sampling keeps it out of loops.
		ask(env, { task: 'caption', image: data, caption_length: 'normal', temperature: 0.2, max_tokens: 160 })
	]);
	if (index) {
		// None counted at all still counts the picture.
		const had = index.state<ReadUsage>(READ_USAGE) ?? { pictures: 0, input: 0, output: 0 };
		index.setState(READ_USAGE, { pictures: had.pictures + 1, input: had.input + words.input + about.input, output: had.output + words.output + about.output });
	}
	return { words: unlooped(readWords(words.said)), about: readAbout(about.said) };
}

/**
 * The words in a picture and then what it shows, read once and kept by its address (empty when the model found neither). A picture
 * that can't be fetched or read throws and nothing is kept, so it is tried again another time.
 * `fresh: false` answers only from what was kept.
 */
export async function imageWords(index: SourceIndex, env: EmbedEnv, url: string, { fresh = true, data }: { fresh?: boolean; data?: string } = {}): Promise<string | undefined> {
	const kept = index.imageText(url);
	if ((kept !== undefined && index.imageDescribed(url)) || !fresh || !env.AI) return kept;
	// The same picture at another address was read already: its reading is this one's too.
	const twin = index.imageTwin(url);
	if (twin) {
		index.setImageText(url, twin.text, twin.model ?? undefined, undefined, twin.about);
		return index.imageText(url);
	}
	// A public picture someone's copy already read: its reading is this one's too, at no cost.
	const shared = env.COMMONS && index.pictureIsPublic(url) ? pictureKey(url) ?? url : null;
	const found = shared ? await env.COMMONS!.reading(shared) : null;
	if (found) {
		index.setImageText(url, found.words, found.model, undefined, found.about);
		return index.imageText(url);
	}
	// The model fetches a public picture itself, which costs no shrinking; one it can't reach is read from the site's own copy
	// (fetched and kept first when there is none), shrunk only when it is large. inference.coop is always sent the picture.
	const direct = !data && !env.see && !env.COOP && /^https:\/\//.test(url);
	const { words, about } = direct ? await read(env, url, index).catch(async (reason) => { if (BUSY.test(String((reason as Error)?.message ?? reason))) throw reason; return read(env, await picture(env, url, index, { asIs: true }), index); }) : await read(env, data ?? (await picture(env, url, index, { asIs: true })), index);
	index.setImageText(url, words, readModel(env) + READ_MARK, undefined, about);
	if (shared) await env.COMMONS!.keepReading(shared, { words, about, model: readModel(env) + READ_MARK });
	return index.imageText(url);
}

/** Pictures read at once when a pass over them all begins: the model fetches each itself, so little of it passes through here. */
export const READ_BATCH = 10;
/** The most read at once, however well it is going. */
export const READ_BATCH_MOST = 96;
/** The model saying it has too much to do just now, not that a picture is beyond it. */
const BUSY = /\b(429|rate.?limit|too many|capacity|overloaded|temporarily|timed? ?out|try again|3040|503|504)\b/i;

/**
 * Reads the words in up to `count` pictures no one has tried yet, several at once. One that can't
 * be read is marked, so the pass doesn't come back to it. `left` says there are more.
 */
export async function readPending(index: SourceIndex, env: EmbedEnv, count: number): Promise<{ read: number; failed: number; gone: number; busy: number; left: boolean; error?: string; why?: Record<string, number> }> {
	if (!env.AI || count < 1) return { read: 0, failed: 0, gone: 0, busy: 0, left: false };
	const pictures = index.unreadPictures(Math.min(count, READ_BATCH_MOST));
	let error: string | undefined, gone = 0, busy = 0;
	// Why pictures couldn't be fetched, counted by kind: the host's name is left out, so nothing says where one was saved from.
	const why: Record<string, number> = {};
	// One address of each picture first; its other addresses then take that reading without a call.
	const bases = new Set<string>(), first: string[] = [], twins: string[] = [];
	for (const url of pictures) { const base = pictureKey(url) ?? url; (bases.has(base) ? twins : first).push(url); bases.add(base); }
	const reading = (url: string) => imageWords(index, env, url).then(() => true, (reason) => {
		// What went wrong, as the model or the fetch said it: never a picture's address or words.
		// A picture that can't be fetched is marked and passed over; only the model failing is worth stopping for.
		if (reason instanceof PictureGone) { gone++; const kind = reason.message.replace(/https?:\/\/\S+/g, '(address)').replace(/^\S+ (answered|sent) /, '(host) $1 ').slice(0, 80); why[kind] = (why[kind] ?? 0) + 1; }
		else {
			const said = `${(reason as Error)?.name ?? 'Error'}: ${String((reason as Error)?.message ?? reason).replace(/https?:\/\/\S+/g, '(address)').slice(0, 240)}`;
			error ??= said;
			// Asked too much at once: the picture is left unread for a later round, not marked.
			if (BUSY.test(said)) { busy++; return null; }
		}
		index.failImageText(url);
		return false;
	});
	const done = [...(await Promise.all(first.map(reading))), ...(await Promise.all(twins.map(reading)))];
	const read = done.filter((one) => one === true).length;
	return { read, failed: done.length - read - busy, gone, busy, left: pictures.length > 0 && index.unreadPictures(1).length > 0, ...(error ? { error } : {}), ...(gone ? { why } : {}) };
}

/** Embeds a batch of what has no vector yet. `left` says there is more to do. */
export async function embedPending(index: SourceIndex, env: EmbedEnv, wanted: { text?: boolean; images?: boolean; keys?: string[] } = {}): Promise<{ text: number; images: number; passages: number; left: boolean }> {
	if (!env.AI) return { text: 0, images: 0, passages: 0, left: false };
	const stamp = new Date().toISOString();
	// What the person has turned off is never sent (`$lib/ai-features`): text for finding similar things, pictures for reading them.
	const documents = wanted.text === false ? [] : index.unembedded('text', TEXT_ROUND, wanted.keys);
	const calls: (typeof documents)[] = [];
	for (let at = 0; at < documents.length; at += TEXT_BATCH) calls.push(documents.slice(at, at + TEXT_BATCH));
	// Each call's documents are kept as soon as it answers, so one call failing doesn't lose the others' work.
	const sent = await Promise.allSettled(calls.map(async (batch) => {
		const inputs = batch.map((document) => asDocument(document.title, [document.summary, document.highlights, document.seen, document.text].filter(Boolean).join('\n\n').slice(0, TEXT_CHARS)));
		// Public documents whose exact words were embedded before, in anyone's copy, take that vector; only the rest are sent.
		const shared = env.COMMONS ? await env.COMMONS.vectors(...embedding(env), batch.map((document, at) => (document.private ? '' : inputs[at]))) : batch.map(() => null);
		const vectors: (ArrayLike<number> | null)[] = batch.map((document, at) => (document.private ? null : shared[at]));
		const missing = batch.map((_, at) => at).filter((at) => !vectors[at]);
		if (missing.length) {
			const { vectors: made, tokens: spent } = await counted(env, { input: missing.map((at) => inputs[at]) });
			used(index, 'text', missing.length, spent);
			missing.forEach((at, i) => (vectors[at] = made[i] ?? null));
			const keep = missing.filter((at) => !batch[at].private && vectors[at]).map((at) => ({ input: inputs[at], vector: vectors[at]! }));
			if (keep.length) await env.COMMONS?.keepVectors(...embedding(env), keep);
		}
		batch.forEach((document, at) => { if (vectors[at]) index.saveVector(document.key, 'text', vectors[at]!); });
		index.embedded('text', batch.map((document) => document.key), stamp);
	}));
	const failed = sent.find((call): call is PromiseRejectedResult => call.status === 'rejected');
	if (failed) throw failed.reason;
	// Then the passages of long pages and their highlights (`passages.ts`), a few documents a round, so a paragraph is found on its own.
	const passaged = wanted.text === false ? { documents: 0, passages: 0, left: false } : await embedPassages(index, env, wanted.keys);
	const pictured = wanted.images === false || env.COOP ? [] : index.unembedded('image', IMAGE_BATCH, wanted.keys);
	let images = 0;
	// Each on its own: a picture that can't be fetched or read is marked and not tried again.
	const one = async (document: (typeof pictured)[number]) => {
		// Marked before it is tried, like a thin link's page: a picture that takes the Worker down is not tried again.
		index.embedded('image', [document.key], 'failed');
		try {
			const shareable = env.COMMONS && !document.private && index.pictureIsPublic(document.image!) ? `image:${pictureKey(document.image!) ?? document.image!}` : null;
			const [had] = shareable ? await env.COMMONS!.vectors(...embedding(env), [shareable]) : [null];
			if (had) {
				index.saveVector(document.key, 'image', had);
				index.embedded('image', [document.key], stamp);
				images++;
				await imageWords(index, env, document.image!).catch(() => undefined);
				return;
			}
			let shrunk = 0;
			const embed = async (data: string) => counted(env, { messages: [[{ role: 'user', content: [{ type: 'image_url', image_url: { url: data } }] }]] });
			// The site's own copy as it is when it is small, which costs nothing to prepare; shrunk only when the model won't take that.
			let data = await picture(env, document.image!, index, { asIs: true, shrunk: () => shrunk++ });
			const { vectors: [vector], tokens: spent } = await embed(data).catch(async (error) => {
				if (shrunk || BUSY.test(String((error as Error)?.message ?? error))) throw error;
				data = await picture(env, document.image!, index, { shrunk: () => shrunk++ });
				return embed(data);
			});
			if (!vector) throw new Error('No vector');
			used(index, 'images', 1, spent, shrunk ? 1 : 0);
			index.saveVector(document.key, 'image', vector);
			index.embedded('image', [document.key], stamp);
			if (shareable) await env.COMMONS!.keepVectors(...embedding(env), [{ input: shareable, vector }]);
			images++;
			// While the picture is in hand its words are read too, so it is found by them. A picture that can't be read still has its vector.
			await imageWords(index, env, document.image!, { data }).catch(() => undefined);
		} catch (error) {
			// A busy model is no fault of the picture: it is left to be tried in a later round, and this round asks for no more.
			// Only the model's own trouble counts: a picture whose host answered 429 or 503, or timed out, is gone, and waiting on it once held every picture behind it.
			const later = !(error instanceof PictureGone) && BUSY.test(String((error as Error)?.message ?? error));
			if (later) busy = true;
			index.embedded('image', [document.key], later ? null : 'failed');
		}
	};
	let busy = false;
	const waiting = [...pictured];
	await Promise.all(Array.from({ length: IMAGE_AT_ONCE }, async () => { for (let next = waiting.shift(); next && !busy; next = waiting.shift()) await one(next); }));
	return { text: documents.length, images, passages: passaged.passages, left: documents.length === TEXT_ROUND || pictured.length === IMAGE_BATCH || passaged.left };
}

/** Documents cut into passages and embedded in one round: at most `PASSAGES_MOST` passages each. */
export const PASSAGE_ROUND = 8;

/**
 * Embeds the passages of documents whose words have their vector but whose passages don't. Each
 * document's are kept together once all of them have vectors; public ones take vectors from the
 * shared cache where the same words were embedded before.
 */
export async function embedPassages(index: SourceIndex, env: EmbedEnv, keys?: string[]): Promise<{ documents: number; passages: number; left: boolean }> {
	const documents = index.unpassaged(PASSAGE_ROUND, keys);
	if (!documents.length) return { documents: 0, passages: 0, left: false };
	const cuts = documents.map((document) => ({ document, texts: passagesOf(document.text, document.highlights) }));
	const inputs = cuts.flatMap(({ document, texts }) => texts.map((text) => ({ document, text, input: asDocument(document.title, text) })));
	const vectors: (ArrayLike<number> | null)[] = inputs.map(() => null);
	const calls: number[][] = [];
	for (let at = 0; at < inputs.length; at += TEXT_BATCH) calls.push(inputs.slice(at, at + TEXT_BATCH).map((_, i) => at + i));
	const sent = await Promise.allSettled(calls.map(async (batch) => {
		const shared = env.COMMONS ? await env.COMMONS.vectors(...embedding(env), batch.map((at) => (inputs[at].document.private ? '' : inputs[at].input))) : batch.map(() => null);
		batch.forEach((at, i) => { if (!inputs[at].document.private && shared[i]) vectors[at] = shared[i]; });
		const missing = batch.filter((at) => !vectors[at]);
		if (!missing.length) return;
		const { vectors: made, tokens: spent } = await counted(env, { input: missing.map((at) => inputs[at].input) });
		used(index, 'text', missing.length, spent);
		missing.forEach((at, i) => (vectors[at] = made[i] ?? null));
		const keep = missing.filter((at) => !inputs[at].document.private && vectors[at]).map((at) => ({ input: inputs[at].input, vector: vectors[at]! }));
		if (keep.length) await env.COMMONS?.keepVectors(...embedding(env), keep);
	}));
	let passages = 0, offset = 0;
	for (const { document, texts } of cuts) {
		const own = vectors.slice(offset, offset + texts.length);
		offset += texts.length;
		// Kept only whole: a document with a passage whose call failed is cut up again next round.
		if (own.some((vector) => !vector)) continue;
		index.keepPassages(document.key, document.stamp, texts.map((text, at) => ({ text, vector: own[at]! })));
		passages += texts.length;
	}
	const failed = sent.find((call): call is PromiseRejectedResult => call.status === 'rejected');
	if (failed && !passages) throw failed.reason;
	return { documents: documents.length, passages, left: documents.length === PASSAGE_ROUND };
}

/** Characters of a question that are embedded: enough for a long sticky. */
export const QUERY_CHARS = 2000;

export interface SimilarOptions {
	/** True only for the signed-in owner. */
	owner: boolean;
	/** A document already here, by key or address: what is like it. */
	like?: string;
	/** Words: what is about them, whether or not it uses them. */
	query?: string;
	/** A picture's address: what looks like it. */
	image?: string;
	/** Compare against pictures only, or words only; both when absent. `passage`: passages of documents, each as its document with the passage. */
	what?: 'text' | 'image' | 'passage';
	source?: string;
	limit?: number;
}

/** Nearest documents, with privacy applied by the index when the keys are turned back into documents. */
export async function similar(index: SourceIndex, env: EmbedEnv, options: SimilarOptions): Promise<(SourceHit & { score: number })[]> {
	const limit = Math.min(Math.max(options.limit ?? 12, 1), 50);
	let vector: ArrayLike<number> | undefined, not: string | undefined;
	if (options.like) {
		const document = index.get(options.like, { owner: options.owner, limit: 1 });
		if (!document) return [];
		not = document.key;
		vector = (options.what === 'image' ? index.vectorOf(document.key, 'image') : undefined) ?? index.vectorOf(document.key, 'text') ?? index.vectorOf(document.key, 'image');
	} else if (env.AI && !env.COOP && options.image) {
		const url = options.image;
		vector = await asked(index, env, `image ${url}`, async () => (await run(env, { messages: [[{ role: 'user', content: [{ type: 'image_url', image_url: { url: await picture(env, url, index) } }] }]] }))[0]);
	} else if (env.AI && options.query?.trim()) {
		const words = asQuery(options.query.trim().slice(0, QUERY_CHARS));
		vector = await asked(index, env, `words ${words}`, async () => (await run(env, { input: [words] }))[0]);
	}
	if (!vector) return [];
	if (options.what === 'passage') return passagesNear(index, vector, { owner: options.owner, not, source: options.source, limit });
	// More than asked for, since some may be private to this reader or from another source.
	const near = index.nearest(vector, { what: options.what, not, limit: limit * 4 });
	const scores = new Map(near.map((entry) => [entry.key, entry.score]));
	return index.byKeys(near.map((entry) => entry.key), options.owner)
		.filter((hit) => !options.source || hit.source === options.source)
		.slice(0, limit)
		.map((hit) => ({ ...hit, score: Math.round((scores.get(hit.key) ?? 0) * 1000) / 1000 }));
}

/** The passages nearest a vector, each as its document with the passage's words, privacy applied as for documents. */
function passagesNear(index: SourceIndex, vector: ArrayLike<number>, options: { owner: boolean; not?: string; source?: string; limit: number }): (SourceHit & { score: number })[] {
	const near = index.nearest(vector, { what: 'passage', limit: options.limit * 3 });
	const passages = index.passagesByKeys(near.map((entry) => entry.key));
	const docs = new Map(index.byKeys([...new Set([...passages.values()].map((passage) => passage.doc))], options.owner).map((hit) => [hit.key, hit]));
	return near.flatMap((entry) => {
		const passage = passages.get(entry.key), doc = passage && docs.get(passage.doc);
		if (!passage || !doc || doc.key === options.not || (options.source && doc.source !== options.source)) return [];
		return [{ ...doc, key: entry.key, passage: { doc: doc.key, text: passage.text }, score: Math.round(entry.score * 1000) / 1000 }];
	}).slice(0, options.limit);
}

/**
 * A question's vector, made once: kept in the person's own copy by a hash of the model and what was
 * asked, so selecting the same sticky or picture again finds its likes without waiting on a model.
 */
async function asked(index: SourceIndex, env: EmbedEnv, what: string, make: () => Promise<ArrayLike<number> | undefined>): Promise<ArrayLike<number> | undefined> {
	const hash = await askedHash(`${embedding(env).join(' ')}\n${what}`);
	const had = index.askedVector(hash);
	if (had) return had;
	const made = await make();
	if (made?.length) index.keepAsked(hash, made);
	return made;
}
/** Whether a question's vector is kept already. */
export async function askedBefore(index: SourceIndex, env: EmbedEnv, words: string): Promise<boolean> {
	return !!index.askedVector(await askedHash(`${embedding(env).join(' ')}\nwords ${asQuery(words.trim().slice(0, QUERY_CHARS))}`));
}
const askedHash = async (text: string) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))].map((byte) => byte.toString(16).padStart(2, '0')).join('');

export interface AlikeOptions { owner: boolean; seeds: LikeSeed[]; limit?: number }

/**
 * What is like several things at once. Each thing is asked about in the way that suits it (a
 * picture by how it looks and by the words read in it, a saved document by its own vector,
 * anything else by its words), and the answers are put together by rank, so what is near several
 * of them comes first. The things themselves are left out.
 */
export async function alike(index: SourceIndex, env: EmbedEnv, options: AlikeOptions, onpart?: AlikePart): Promise<(SourceHit & { score: number })[]> {
	const limit = Math.min(Math.max(options.limit ?? 24, 1), 50);
	// A picture set down on a table is asked about by the address it is kept under among the person's saves (`uploads.ts`).
	const seeds = options.seeds.filter((seed) => seed.url || seed.words?.trim() || seed.picture).slice(0, LIKE_SEEDS_MAX).map((seed) => (seed.picture ? { ...seed, picture: ownAddress(seed.picture) } : seed));
	const { owner } = options;
	const ask = (asked: Omit<SimilarOptions, 'owner' | 'limit'>) => similar(index, env, { ...asked, owner, limit }).catch(() => []);
	// The things themselves are left out, a picture's own save among them.
	const own = new Set(seeds.flatMap((seed) => [...(seed.url ? [seed.url, index.get(seed.url, { owner, limit: 1 })?.key ?? ''] : []), ...(seed.picture ? [seed.picture] : [])]).filter(Boolean));
	const fuse = (lists: SourceHit[][], most = limit) => {
		const fused = new Map<string, { hit: SourceHit; score: number }>();
		for (const list of lists) {
			list.forEach((hit, rank) => {
				if (own.has(hit.key) || own.has(hit.passage?.doc ?? '') || own.has(hit.url) || (hit.openUrl && own.has(hit.openUrl))) return;
				const had = fused.get(hit.key);
				const score = 1 / (FUSE + rank);
				if (had) had.score += score;
				else fused.set(hit.key, { hit, score });
			});
		}
		return [...fused.values()].sort((a, b) => b.score - a.score).slice(0, most).map(({ hit, score }) => ({ ...hit, score: Math.round(score * 1000) / 1000 }));
	};
	/**
	 * Documents put together from every list, a document counting too for each passage of it found; then
	 * under each document the passages of it that were found, best first, so a paragraph can be taken on its own.
	 */
	const arrange = (lists: SourceHit[][]) => {
		const passageLists = lists.filter((list) => list.some((hit) => hit.passage));
		const asDocs = lists.map((list) => list.map((hit) => (hit.passage ? { ...hit, key: hit.passage.doc, passage: undefined } : hit)));
		const docs = fuse(asDocs);
		const passages = fuse(passageLists, PASSAGES_SHOWN);
		return docs.flatMap((doc) => [doc, ...passages.filter((passage) => passage.passage!.doc === doc.key).slice(0, PASSAGES_A_DOCUMENT)]);
	};
	// Each answer is passed on as it comes, put together with those before it. The last isn't: it is what is returned.
	const sofar: SourceHit[][] = [];
	let open = seeds.length;
	const part = <T extends SourceHit[]>(list: T, last = true): T => {
		if (last) open--;
		if (!list.length) return list;
		sofar.push(list);
		if (onpart && open > 0) void Promise.resolve().then(() => onpart(arrange(sofar))).catch(() => {});
		return list;
	};
	// A document's own vector, and its passages', for the same question: the passages' only when the documents have them.
	const withPassages = async (asked: Omit<SimilarOptions, 'owner' | 'limit' | 'what'>, what?: 'text') => {
		const docs = await ask({ ...asked, what });
		const passages = docs.length ? await ask({ ...asked, what: 'passage' }) : [];
		return passages.length ? [...docs, ...passages] : docs;
	};
	// While the model is asked about words it hasn't seen before, what shares those words (`search`, which needs no model)
	// is passed on at once, to look at until what is like them in meaning takes its place.
	const plain = seeds.filter((seed) => !seed.picture && ftsTerms(seed.words ?? '').length && !(seed.url && index.get(seed.url, { owner, limit: 1 })));
	const sharing = plain.map((seed) => index.search({ owner, query: seed.words, limit: 12 }).hits).filter((hits) => hits.length);
	if (onpart && sharing.length) {
		const waiting = (await Promise.all(plain.map((seed) => askedBefore(index, env, seed.words!)))).some((had) => !had);
		if (waiting) {
			const said = fuse(sharing);
			if (said.length) void Promise.resolve().then(() => onpart(said)).catch(() => {});
		}
	}
	// A list of documents and their passages, split in two so each is ranked among its own kind.
	const split = (list: SourceHit[]) => [list.filter((hit) => !hit.passage), list.filter((hit) => hit.passage)].filter((one) => one.length);
	let reads = 0;
	const lists = (await Promise.all(seeds.map(async (seed): Promise<SourceHit[][]> => {
		if (seed.picture) {
			let looks = seed.url ? await ask({ like: seed.url, what: 'image' }) : [];
			// A picture kept among the saves already has its likeness.
			if (!looks.length && index.showsPicture(seed.picture)) looks = await ask({ like: seed.picture, what: 'image' });
			if (!looks.length) looks = await ask({ image: seed.picture, what: 'image' });
			// What looks like it doesn't wait for the words in it, which may have to be read first.
			part(looks, false);
			// Only so many pictures are read for the first time in one go; the rest answer from what was kept.
			const fresh = !index.imageDescribed(seed.picture) && reads++ < READ_AT_ONCE;
			const seen = await imageWords(index, env, seed.picture, { fresh }).catch(() => undefined);
			const readsLike = seen && seen.length >= READ_WORTH ? split(await withPassages({ query: seen }, 'text')) : [];
			if (looks.length || readsLike.length) { readsLike.forEach((list, at) => part(list, at === readsLike.length - 1)); if (!readsLike.length) open--; return [looks, ...readsLike]; }
		}
		if (seed.url) {
			const near = split(await withPassages({ like: seed.url }));
			if (near.length) { near.forEach((list, at) => part(list, at === near.length - 1)); return near; }
		}
		const found = seed.words?.trim() ? split(await withPassages({ query: seed.words })) : [];
		if (!found.length) part([]);
		found.forEach((list, at) => part(list, at === found.length - 1));
		return found;
	}))).flat();
	return arrange(lists);
}

/** Passages found shown in all, and under any one document. */
const PASSAGES_SHOWN = 12;
const PASSAGES_A_DOCUMENT = 2;

/** Told what has been found so far, best first, each time more is: every time but the last, which `alike` returns. */
export type AlikePart = (hits: (SourceHit & { score: number })[]) => void | Promise<void>;

/** How much a list's order counts when lists are put together (reciprocal rank fusion): smaller favours the top of each. */
const FUSE = 10;
