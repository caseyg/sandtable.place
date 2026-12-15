/**
 * The one way the rest of the site reads a person's copy. Each person has their own `SourceStore`,
 * reached only by their user id, and only after a session check has said who is asking.
 *
 * Rules, which `tests/sources-privacy.test.ts` holds to:
 * - `sourceBackend(env, viewer.id)` is called with the signed-in person's own id, never an id
 *   taken from a request, a table or another person. The one exception is a webhook delivery
 *   (`/api/sources/readwise/hook/[token]`), whose secret address is looked up to its owner's id in
 *   D1 (`hooks.ts`); the copy checks the address again, and a delivery can only add what Readwise sent.
 * - Nothing here is served to a browser except by `/api/sources`, which answers only the person
 *   whose copy it is.
 * - What a table shows of a copied document is copied into the table (`sourceBlock`): the title,
 *   an excerpt, the address and the picture. Nothing on a table points back into anyone's copy, so
 *   sharing a table shares exactly what is on it.
 */
import type { Block } from '../../tables';
import { passageUrl } from '../../table-pieces';
import { alike, readPending, similar, READ_USAGE, type AlikeOptions, type AlikePart, type EmbedEnv, type ReadUsage, type SimilarOptions } from './embed';
import type { SourceDocument } from './types';
import type { SearchOptions, SearchResult, SourceHit, SourceIndex, StoredBrief, StoredDocument, StoredRecord } from './index';
import type { KeptPicture } from './pictures';
import { SOURCE_PLUGINS, sourcePlugin } from './registry';
import { syncStatus, type SyncReport } from './sync';
import type { PictureFailures, PictureReading, SourceStatus } from '../../source-status';
import type { LinkGiven, SourceId, SourceLinkView } from '../../source-links';
import type { SourceEstimate } from '../../source-estimate';
import type { SourceSurvey } from './types';
import type { AiChoice } from '../../ai-features';
import type { LiveProgress } from '../../live-progress';
import { UPLOADS } from './uploads';
import type { NewChannel, SendDestination, SendResult, WhereKept } from './send';

/** What holds the index: the `SourceStore` Durable Object in the Worker, a local database in tests and replays. */
export interface SourceBackend {
	search(options: SearchOptions): Promise<SearchResult> | SearchResult;
	get(wanted: string, options: { owner: boolean; source?: string; from?: number; limit?: number }): Promise<StoredDocument | null> | StoredDocument | null;
	places(options: { owner: boolean; source?: string; publicOnly?: boolean }): Promise<{ source: string; place: string; count: number }[]> | { source: string; place: string; count: number }[];
	similar(options: SimilarOptions): Promise<(SourceHit & { score?: number })[]>;
	alike(options: AlikeOptions, onpart?: AlikePart): Promise<(SourceHit & { score?: number })[]>;
	status(): Promise<SourceStatus[]> | SourceStatus[];
	/** How far reading the words in pictures has got. */
	pictures(): Promise<PictureReading> | PictureReading;
	/** The file kept for the picture at an address, for the owner alone. */
	keptPicture?(url: string): Promise<KeptPicture | null> | KeptPicture | null;
	/** The pictures that couldn't be fetched, counted by why, source, year and host: for the owner alone. */
	pictureFailures?(): Promise<PictureFailures> | PictureFailures;
	/** Has up to `count` more stored pictures read (0 stops). */
	readPictures(count: number): Promise<PictureReading>;
	tick(options?: { force?: boolean; live?: boolean }): Promise<SyncReport[]>;
	overview?(): Promise<SourceOverview> | SourceOverview;
	link?(owner: string, given: LinkGiven): Promise<SourceOverview>;
	unlink?(owner: string, source: SourceId): Promise<SourceOverview>;
	survey?(source: SourceId): Promise<SourceSurvey | null>;
	/** Answers a choice reaching back further than a week: yes copies it, no keeps what is copied now. */
	confirm?(owner: string, source: SourceId, accept: boolean): Promise<SourceOverview>;
	/** Keeps what to include from a source about to be signed in to, for the link its sign-in makes. */
	choose?(owner: string, source: SourceId, scope: unknown): Promise<void>;
	start?(owner: string): Promise<SourceOverview>;
	pause?(owner: string): Promise<SourceOverview>;
	exportPage?(after: number, options?: { source?: string; numbers?: boolean }): Promise<{ next: number | null; documents: StoredRecord[] }> | { next: number | null; documents: StoredRecord[] };
	/** A page of what is kept, to look through, for the owner alone. */
	browse?(options: { source?: string; query?: string; limit?: number; offset?: number }): Promise<{ total: number; items: (SourceHit & StoredBrief)[] }> | { total: number; items: (SourceHit & StoredBrief)[] };
	/** One document whole, as kept, for the owner alone. */
	stored?(key: string): Promise<StoredRecord | null> | StoredRecord | null;
	keptHashes?(): Promise<string[]> | string[];
	deleteEverything?(owner: string): Promise<{ objects: number }>;
	/** Keeps a save an app made for the person (`$lib/server/pile/app-saves`), its words made searchable by meaning at once; answers its key. */
	keepAppSave?(owner: string, document: SourceDocument): Promise<string>;
	/** Takes one app save away, by its id at source `apps`. Answers whether there was one. */
	forgetAppSave?(owner: string, id: string): Promise<boolean>;
	/** Puts Sandpile's sample saves in this store, once per version (`$lib/server/pile/sandbox`). */
	seedSandbox?(version: string, documents: SourceDocument[]): Promise<number>;
	/** Where the person can send things from a table (`send.ts`). */
	destinations?(options?: { fresh?: boolean }): Promise<SendDestination[]>;
	/** Makes an Are.na channel to send to. */
	newChannel?(owner: string, title: unknown): Promise<NewChannel>;
	/** Sends things from a table to one of the person's places, with their own sign-in. */
	send?(owner: string, given: { source: unknown; place: unknown; items: unknown }): Promise<SendResult>;
	/** Which of these addresses are kept in any of the person's places: each found one with its sources. */
	whereAre?(urls: string[]): Promise<Record<string, string[]>> | Record<string, string[]>;
	/** Gives Readwise a webhook address (a token made by `hooks.ts`), or takes it away (null). */
	setHook?(owner: string, token: string | null): Promise<SourceOverview>;
	/** Keeps the secret Readwise shows for its webhook, or forgets it (null). */
	setHookSecret?(owner: string, secret: string | null): Promise<SourceOverview>;
	/** A delivery from Readwise's webhook: answers the HTTP status to send back. */
	hooked?(token: string, payload: unknown): Promise<{ status: number; added?: number }>;
	whereIs?(url: string): Promise<WhereKept[]> | WhereKept[];
	/** Which of the pages on a table one page links to, and which link to it (`linked.ts`). */
	linkedPages?(url: string, others: string[]): Promise<{ to: string[]; from: string[] }>;
	/** Keeps the person's AI choice beside their copy, so what is off is never sent (`$lib/ai-features`). */
	setAi?(owner: string, choice: AiChoice): Promise<AiChoice>;
	/** Keeps a picture the person set down on one of their tables among their saves (`uploads.ts`); answers its key. */
	keepUpload?(owner: string, given: unknown): Promise<string | null>;
	/** The person's saves by address, newest first: for Mutual, on the server alone. */
	addressBook?(limit?: number): Promise<{ key: string; url: string; openUrl?: string }[]> | { key: string; url: string; openUrl?: string }[];
	/** Which of these addresses the person keeps in a public save. */
	publiclyKept?(addresses: string[]): Promise<string[]> | string[];
	/** Saves by their keys, as the owner sees them. */
	hitsFor?(keys: string[]): Promise<SourceHit[]> | SourceHit[];
	/** Where each of these documents stands, with its block as it reads now (`$lib/live-progress`), for the owner alone. */
	progress?(keys: string[]): Promise<LiveProgress[]>;
}

export interface SourceOverview { indexing: boolean; links: SourceLinkView[]; estimate: SourceEstimate; surveys: Partial<Record<SourceId, SourceSurvey>> }

export type { SourceStatus } from '../../source-status';

export interface SourcesEnv { SOURCES?: { idFromName(name: string): unknown; get(id: never): unknown } }

/** The cache as one reader sees it. */
export interface Sources {
	readonly owner: boolean;
	search(options: Omit<SearchOptions, 'owner'>): Promise<SearchResult>;
	get(wanted: string, options?: { source?: string; from?: number; limit?: number }): Promise<StoredDocument | null>;
	places(source?: string): Promise<{ source: string; place: string; count: number }[]>;
	similar(options: Omit<SimilarOptions, 'owner'>): Promise<(SourceHit & { score?: number })[]>;
	/** What is like several things at once: blocks, words, pictures. */
	alike(options: Omit<AlikeOptions, 'owner'>, onpart?: AlikePart): Promise<(SourceHit & { score?: number })[]>;
}

/**
 * One person's Durable Object, or null where there is none (the dev server). `owner` must be the
 * signed-in person's own id, from a session check.
 */
export function sourceBackend(env: SourcesEnv | undefined, owner: string | null | undefined): SourceBackend | null {
	const namespace = env?.SOURCES;
	return namespace && owner ? (namespace.get(namespace.idFromName(`person:${owner}`) as never) as SourceBackend) : null;
}

const picturesOf = (index: SourceIndex): PictureReading => ({ ...index.pictureCounts(), kept: index.keptCounts(), asked: 0, usage: index.state<ReadUsage>(READ_USAGE) ?? { pictures: 0, input: 0, output: 0 }, recent: index.recentImageText(20) });

/** A database in this process as a backend: for tests and the chat replay. */
export function localBackend(index: SourceIndex, env: EmbedEnv & Record<string, unknown> = {}): SourceBackend {
	return {
		search: (options) => index.search(options), get: (wanted, options) => index.get(wanted, options), places: (options) => index.places(options),
		similar: (options) => similar(index, env, options), alike: (options, onpart) => alike(index, env, options, onpart), status: () => syncStatus(index, SOURCE_PLUGINS, {}), tick: async () => [],
		pictures: () => picturesOf(index), keptPicture: (url) => index.keptPicture(url) ?? null, pictureFailures: () => index.pictureFailures(),
		addressBook: (limit = 1500) => index.addressBook(limit), publiclyKept: (addresses) => index.publiclyAt(addresses), hitsFor: (keys) => index.byKeys(keys, true),
		readPictures: async (count) => { await readPending(index, env, count); return picturesOf(index); },
		keepAppSave: async (_owner, document) => { index.upsert([document]); return `${document.source}:${document.id}`; },
		forgetAppSave: async (_owner, id) => index.remove('apps', [id]).length > 0
	};
}

/** Binds the reader. `owner` must already have been established by the caller (a session check, or an owner-only chat run). */
export function sourcesFor(backend: SourceBackend | null, reader: { owner: boolean }): Sources | null {
	if (!backend) return null;
	const owner = reader.owner === true;
	return {
		owner,
		search: async (options) => backend.search({ ...options, owner }),
		get: async (wanted, options = {}) => backend.get(wanted, { ...options, owner }),
		places: async (source) => backend.places({ owner, source }),
		similar: async (options) => backend.similar({ ...options, owner }),
		alike: async (options, onpart) => backend.alike({ ...options, owner }, onpart)
	};
}

/** As long as a quote taken from a page's pieces may be (`table-pieces.ts`). */
const PASSAGE_EXCERPT = 600;
const clip = (value: string, max: number) => (value.length <= max ? value : `${value.slice(0, max - 1).trimEnd()}…`);

/**
 * What goes on a table for a cached document: a copy of the few things a card shows. The block
 * holds no key into the cache and none of the document's text beyond the excerpt, so publishing
 * the table publishes exactly this. A private document's card says so.
 */
export function sourceBlock(hit: SourceHit): Block {
	// A picture set down on a table: shown as the picture it is, named for where it was set down.
	if (hit.source === UPLOADS) {
		const meta = ['Uploaded', hit.places?.[0], hit.date].filter(Boolean).join(' · ');
		const excerpt = hit.excerpt ? clip(hit.excerpt, 300) : undefined;
		return { kind: 'image', url: hit.url, title: hit.title, meta, ...(excerpt ? { excerpt } : {}), image: hit.image ?? hit.url, icon: '🖼️' };
	}
	const plugin = sourcePlugin(hit.source);
	// A passage found on its own: set out as a quote from its page, which opens at those words, and is clipped from it when it can be.
	if (hit.passage) {
		const page = hit.source === 'arena' ? hit.openUrl ?? hit.url : hit.url;
		return { kind: 'quote', url: passageUrl(page, hit.passage.text), title: hit.title, meta: [plugin?.name ?? hit.source, hit.site].filter(Boolean).join(' · '), excerpt: clip(hit.passage.text, PASSAGE_EXCERPT) };
	}
	const excerpt = hit.excerpt ? clip(hit.excerpt, 300) : undefined;
	const meta = [plugin?.name ?? hit.source, hit.site, hit.date].filter(Boolean).join(' · ');
	return {
		kind: hit.source === 'arena' ? 'arena' : hit.source === 'raindrop' ? 'raindrop' : 'link',
		url: hit.source === 'arena' ? hit.openUrl ?? hit.url : hit.url, title: hit.title, meta, ...(excerpt ? { excerpt } : {}), ...(hit.image ? { image: hit.image } : {}),
		icon: plugin?.icon ?? '🔗', ...(hit.ref ? { ref: hit.ref } : {})
	};
}
