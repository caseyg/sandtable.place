/**
 * One person's private copy of the sources they linked: one Durable Object each (named by their
 * user id), holding one SQLite database with the index (`index.ts`), their links and what they
 * chose to include, and the only thing that runs their sync (`sync.ts`), so two syncs never run at
 * once. Nothing is copied until they press Start; after that the Worker's cron calls `tick()`, and
 * while a first sync is under way the object wakes itself with an alarm until it is done.
 *
 * It has no `fetch` handler and no route: nothing outside the Worker's own code can reach it, and
 * the Worker reaches it only by the signed-in person's own id (`sourceBackend` in `access.ts`).
 * What it writes to the bucket goes under `people/<id>/` (`person-bucket.ts`).
 */
import { DurableObject } from 'cloudflare:workers';
import { readableMarkdown } from '../net/fetch-page';
import { alike, embedPending, EMBED_MODEL, imageWords, readPending, similar, EMBED_USAGE, READ_BATCH, READ_BATCH_MOST, READ_USAGE, type AlikeOptions, type AlikePart, type EmbedEnv, type EmbedUsage, type ReadUsage, type SimilarOptions } from './embed';
import { keepPending, type KeptPicture } from './pictures';
import { SourceIndex, type SearchOptions, type SearchResult, type SourceHit, type StoredDocument, type StoredRecord } from './index';
import { readPageText, renderedPage } from './page';
import { isTweetUrl, tweetWords } from '../../post-words';
import { recoverPending } from './recover';
import { SOURCE_PLUGINS, sourcePlugin } from './registry';
import { deletePerson, personBucket } from './person-bucket';
import { commons } from '../commons';
import { cleanScope, inScope, isSourceId, NO_FILE, settleScope, widens, linkView, NOT_CONNECTED, sourceInfo, type LinkGiven, type SourceAuth, type SourceId, type SourceLink, type SourceLinkView, type SourceCount, type SourceScope } from '../../source-links';
import { estimateFor, surveyCount, type SourceEstimate } from '../../source-estimate';
import { cleanAiChoice, COOP_EMBED_MODEL, type AiChoice } from '../../ai-features';
import { coop } from '../coop';
import type { SourceDocument, SourceSurvey } from './types';
import { stageOf, type LiveProgress, type ProgressWork } from '../../live-progress';
import { sourceBlock } from './access';
import type { PictureFailures, PictureReading } from '../../source-status';
import { addressForms, cleanItems, createArenaChannel, destinations, type NewChannel, isSendSource, RAINDROP_UNSORTED, sameAddress, sendItems, type SendDestination, type SendResult, type SendSource, type WhereKept } from './send';
import { fillThin, syncSource, syncStatus, type RawStore, type SyncReport } from './sync';
import { fromHook, READWISE_EVENTS } from './plugins/readwise';
import { sameSecret } from './hooks';
import { linkedOnTable } from './linked';
import { cleanUpload, ownPicture, uploadDocument, UPLOADS } from './uploads';
import type { BookmarkFile } from '../../bookmarks';
import { assetKey } from '../../table-assets';

export interface SourceStoreEnv extends EmbedEnv {
	STATE?: R2Bucket;
	/** `true` where the cache keeps itself in sync (production). */
	SOURCES_SYNC?: string;
	/** Cloudflare's browser, for pages our own fetch can't read (`renderedPage`). */
	CLOUDFLARE_ACCOUNT_ID?: string;
	CLOUDFLARE_API_TOKEN?: string;
	[key: string]: unknown;
}

/** Seconds until the object wakes itself while a pass is under way. */
const CONTINUE_AFTER = 12;
/** Set while a sync the owner asked for is under way. */
const MANUAL = 'sync:manual';
/** Set until the round a forced sync asked for has begun: `true` for every source now, `'live'` for those not synced in the last few seconds. */
const FORCED = 'sync:forced';
/** Seconds between passes of one source while a table is watching for new saves (live mode), unless the source says otherwise. */
const LIVE_EVERY_SECONDS = 3;
/** Steps, and milliseconds, one source may take in a live round. */
const LIVE_STEPS = 4;
const LIVE_BUDGET_MS = 8_000;
/** For this long after something new comes in live, what was saved in that time is filled in by each live round (`freshen`). */
const LIVE_FRESH_MS = 3 * 60_000;
/** As many documents as a live round fills in; more coming in at once is a pass catching up, not someone saving. */
const LIVE_FRESH_MOST = 12;
/** As long as a live round spends keeping pictures. */
const LIVE_KEEP_MS = 4_000;
/** The most saves, newest first, that Mutual matches against someone else's. */
const MUTUAL_BOOK = 1500;
/** Until when (milliseconds) live rounds fill in what was just saved. */
const FRESH_UNTIL = 'live:fresh-until';
/** How many more pictures the owner asked to have read for their words; none are read in bulk without it. */
const READ_BUDGET = 'read:budget';
/** A trial's worth of pictures; a larger ask is for them all. */
const READ_TRIAL = 20;
/** As many batches running with nothing read as stop a pass. */
const READ_DEAD = 6;
/** How many pictures were last read at once. */
const READ_AT_ONCE = 'read:at-once';
/** As long as one round spends reading pictures. */
const READ_MS = 45_000;
/** Why the last pass over the pictures stopped by itself, for the owner's settings. */
const READ_ERROR = 'read:error';
/** As long as one round spends keeping copies of pictures: less while pictures are also being read, so reading keeps its pace. */
const KEEP_MS = 40_000;
const KEEP_MS_READING = 10_000;
/** As long as one round spends looking again for pictures that couldn't be fetched. */
const RECOVER_MS = 30_000;
/** Where nothing syncs by itself (a preview), as many pictures as are kept in all: enough to try it, not a second copy of everything. */
const KEEP_TRIAL = 200;
/** Seconds between rounds of a pass that has more to fetch and isn't being asked to wait. */
const NEXT_AFTER = 1;
/** What the round under way is doing, so a round that never finished (out of memory, most likely) says where it stopped. */
const DOING = 'round:doing';
/** Seconds between rounds that only read pages and work out likeness: unhurried, so memory is given back in between. */
const ENRICH_AFTER = 4;

/** The person's links, by source. */
const LINKS = 'links';
/** The bookmarks file a person chose (Browser bookmarks), kept apart from their links: it can be large. */
const BOOKMARK_FILE = 'file:bookmarks';
/** Whose copy this is: set the first time they link something, and never changed. */
const OWNER = 'owner';
/** Set once the person has pressed Start: until then nothing is copied. */
const INDEXING = 'indexing';
/** The last survey of each source, for the estimate. */
const SURVEYS = 'surveys';
/** What was chosen to include from a source while signing in to it, kept until the sign-in comes back. */
const CHOSEN = (source: SourceId) => `chosen:${source}`;
/** Which AI features the person has on (`$lib/ai-features`). */
const AI = 'ai';
/** When Are.na's channels were last looked at for the Send to menu, and how often they may be. */
const ARENA_LOOKED = 'send:arena-looked';
const FRESH_EVERY = 5_000;
/** Addresses the person sent somewhere from a table, so they count as kept before the next sync brings them in. */
const SENT = 'sent';
/** As many sent addresses as are remembered; the sync has them long before this many more are sent. */
const SENT_MAX = 2000;
/** Between a source and a place it was sent to, in what `SENT` remembers (`arena#Reading`): a source alone has none. */
const PLACE_MARK = '#';

/** The name of the place something was sent to, as the person's places are named in what is kept. */
function sentPlace(source: SendSource, place: string, surveys: Partial<Record<SourceId, SourceSurvey>>): string | undefined {
	if (source === 'raindrop' && place === RAINDROP_UNSORTED) return 'Unsorted';
	if (source === 'readwise') return undefined;
	return surveys[source]?.places?.find((one) => one.id === place)?.name;
}
/** Which model made the vectors here: Workers AI's unless it says the cooperative one. */
const LIKENESS = 'likeness:model';

/** Names the model beside each likeness vector a document has. */
const withModels = (document: StoredRecord, models: { words: string; picture: string }): StoredRecord => ({
	...document,
	likeness: {
		...(document.likeness.words ? { words: { ...document.likeness.words, model: models.words } } : {}),
		...(document.likeness.picture ? { picture: { ...document.likeness.picture, model: models.picture } } : {})
	}
});

export class SourceStore extends DurableObject<SourceStoreEnv> {
	private readonly index: SourceIndex;
	private readonly raw: SourceStoreEnv;

	constructor(ctx: DurableObjectState, env: SourceStoreEnv) {
		super(ctx, env);
		this.index = new SourceIndex({ all: (query, ...params) => ctx.storage.sql.exec(query, ...(params as never[])).toArray() as never });
		this.index.migrate();
		this.raw = env;
		// Everything below reads `this.env`, so it sees only this person's part of the bucket.
		const owner = this.index.state<string>(OWNER);
		this.env = { ...env, STATE: owner && env.STATE ? (personBucket(env.STATE, owner) as R2Bucket) : undefined, COMMONS: commons(env.STATE), ownPicture: ownPicture(env.STATE) };
	}

	private links(): Partial<Record<SourceId, SourceLink>> { return this.index.state<Partial<Record<SourceId, SourceLink>>>(LINKS) ?? {}; }
	private context(source?: SourceId) {
		return {
			env: this.env as Record<string, unknown>, link: source ? this.links()[source] : undefined, ...(source === 'bookmarks' ? { file: this.index.state<BookmarkFile>(BOOKMARK_FILE) } : {}), fetcher: ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init)) as typeof fetch, now: () => new Date(), markdown: readableMarkdown,
			// A source whose sign-in renews itself (Raindrop) keeps the new one here.
			saveAuth: (auth: SourceAuth) => {
				const links = this.links();
				if (!source || !links[source]) return;
				links[source] = { ...links[source]!, auth };
				this.index.setState(LINKS, links);
			}
		};
	}
	private claim(owner: string): void {
		const had = this.index.state<string>(OWNER);
		if (had && had !== owner) throw new Error('This copy belongs to someone else.');
		if (!had) {
			this.index.setState(OWNER, owner);
			this.env = { ...this.raw, STATE: this.raw.STATE ? (personBucket(this.raw.STATE, owner) as R2Bucket) : undefined, COMMONS: commons(this.raw.STATE), ownPicture: ownPicture(this.raw.STATE) };
		}
	}

	/** The person's links as their page shows them: never a token. */
	linked(): SourceLinkView[] {
		return Object.values(this.links()).map(linkView);
	}

	/** Whether copying has been started, and the estimate from the last surveys. */
	overview(): { indexing: boolean; links: SourceLinkView[]; estimate: SourceEstimate; surveys: Partial<Record<SourceId, SourceSurvey>> } {
		const surveys = this.index.state<Partial<Record<SourceId, SourceSurvey>>>(SURVEYS) ?? {};
		return { indexing: this.index.state<boolean>(INDEXING) === true, links: this.linked(), surveys, estimate: estimateFor(this.links(), surveys, this.index.stats()) };
	}

	/**
	 * Links a source, or changes what is included from it. A token, once saved, is kept unless a new
	 * one is given. Something that no longer fits the person's choice is taken out of the copy now.
	 * A source linked by signing in takes its account only with the sign-in (`auth`), which only the
	 * sign-in's callback gives, so nobody can link an account by typing its name.
	 */
	async link(owner: string, given: LinkGiven): Promise<ReturnType<SourceStore['overview']>> {
		this.claim(owner);
		if (!isSourceId(given.source)) throw new Error('No such source.');
		const links = this.links();
		const had = links[given.source];
		if (sourceInfo(given.source)?.ask.kind === 'connect') {
			if (given.auth ? !given.account : given.account !== undefined || !had?.auth) throw new Error(NOT_CONNECTED);
		}
		// Browser bookmarks come as a file: linking keeps it, and a newer one replaces it.
		if (given.source === 'bookmarks' && !given.bookmarks && !had) throw new Error(NO_FILE);
		// A sign-in coming back brings no choice of its own: it takes what was chosen before leaving for it, or the default.
		const chosen = given.scope === undefined && !had ? this.index.state<unknown>(CHOSEN(given.source)) : undefined;
		const keep = given.scope === undefined && had;
		const requested = keep ? had.scope : cleanScope(given.scope ?? chosen, { fresh: !had });
		// Reaching back further than a week waits for a yes, given after seeing how much it holds: until then the
		// link keeps what it had, or the past week. Narrowing, or staying within the week, needs nothing.
		const settled = keep ? { scope: requested } : settleScope(had?.scope, requested, { confirm: given.confirm });
		const link: SourceLink = {
			source: given.source, scope: settled.scope, linked: had?.linked ?? new Date().toISOString(),
			...(given.account ?? had?.account ? { account: given.account ?? had?.account } : {}),
			...(given.urls ?? had?.urls ? { urls: given.urls ?? had?.urls } : {}),
			...(given.token ?? had?.token ? { token: given.token ?? had?.token } : {}),
			...(given.bookmarks ? { items: given.bookmarks.items.length } : had?.items ? { items: had.items } : {}),
			...(given.auth ?? had?.auth ? { auth: given.auth ?? had?.auth } : {}),
			...(had?.hook ? { hook: had.hook } : {}),
			...(settled.pending ? { pending: { scope: settled.pending } } : keep && had.pending ? { pending: had.pending } : {}),
			...(keep && had.count ? { count: had.count } : {})
		};
		// A different account, or different addresses, is a different source: what was copied from the old one goes.
		if (had && given.source !== 'bookmarks' && (had.account !== link.account || JSON.stringify(had.urls ?? []) !== JSON.stringify(link.urls ?? []) || (given.token && given.token !== had.token))) this.index.removeSource(given.source);
		if (given.bookmarks) {
			if (given.bookmarks.name) link.account = given.bookmarks.name;
			this.index.setState(BOOKMARK_FILE, given.bookmarks);
			// A newer file: the next pass lists it all, and takes away what it no longer has.
			const kept = this.index.state<Record<string, unknown>>(`sync:${given.source}`);
			if (kept) this.index.setState(`sync:${given.source}`, { ...kept, full: undefined, cursor: undefined, since: undefined });
		}
		links[given.source] = link;
		this.index.setState(LINKS, links);
		if (chosen != null) this.index.setState(CHOSEN(given.source), null);
		this.rescope(link, had);
		await this.survey(given.source).catch(() => null);
		if (this.index.state<boolean>(INDEXING)) await this.tick({ force: true });
		return this.overview();
	}

	/** How much a scope holds: asked of the service where it can say, else the survey's count as an upper bound. */
	private async countOf(source: SourceId, scope: SourceScope): Promise<SourceCount | undefined> {
		const plugin = sourcePlugin(source);
		const context = this.context(source);
		if (!plugin || !plugin.configured(context.link)) return undefined;
		const asked = await plugin.count?.(context, scope).catch(() => null);
		if (asked) return asked;
		const survey = this.index.state<Partial<Record<SourceId, SourceSurvey>>>(SURVEYS)?.[source];
		return survey && !survey.problem ? surveyCount(scope, survey) : undefined;
	}

	/** Counts a link's scope, and what it is waiting to reach, for the estimate and the question. */
	private async recount(source: SourceId): Promise<void> {
		const link = this.links()[source];
		if (!link) return;
		const count = await this.countOf(source, link.scope);
		const waiting = link.pending ? await this.countOf(source, link.pending.scope) : undefined;
		const links = this.links();
		if (!links[source]) return;
		links[source] = { ...links[source]!, ...(count ? { count } : {}), ...(links[source]!.pending ? { pending: { ...links[source]!.pending!, ...(waiting ? { count: waiting } : {}) } } : {}) };
		this.index.setState(LINKS, links);
	}

	/**
	 * Answers a choice that waits (`pending`): yes copies what it reaches, no keeps what is copied now.
	 */
	async confirm(owner: string, source: SourceId, accept: boolean): Promise<ReturnType<SourceStore['overview']>> {
		this.claim(owner);
		const links = this.links();
		const had = links[source];
		if (!had?.pending) return this.overview();
		const { pending, ...rest } = had;
		const link: SourceLink = accept ? { ...rest, scope: pending.scope, ...(pending.count ? { count: pending.count } : {}) } : rest;
		links[source] = link;
		this.index.setState(LINKS, links);
		if (accept) {
			this.rescope(link, had);
			if (this.index.state<boolean>(INDEXING)) await this.tick({ force: true });
		}
		return this.overview();
	}

	/**
	 * Keeps what to include from a source the person is about to sign in to (how far back, mostly),
	 * so the link made when the sign-in comes back starts from it.
	 */
	async choose(owner: string, source: SourceId, scope: unknown): Promise<void> {
		this.claim(owner);
		if (!isSourceId(source)) throw new Error('No such source.');
		this.index.setState(CHOSEN(source), cleanScope(scope, { fresh: true }));
	}

	/**
	 * Gives Readwise a webhook address to push what is new to, or (`token` null) takes it away. The route that
	 * calls this has made the token and kept its hash beside the person's id (`hooks.ts`); the token itself
	 * is kept here, in the person's own copy, so their page can show the address again.
	 */
	async setHook(owner: string, token: string | null): Promise<ReturnType<SourceStore['overview']>> {
		this.claim(owner);
		const links = this.links();
		const link = links.readwise;
		if (!link) throw new Error('Link Readwise first.');
		if (token) link.hook = { token, made: new Date().toISOString() };
		else delete link.hook;
		this.index.setState(LINKS, links);
		return this.overview();
	}

	/** Keeps the secret Readwise shows once its webhook is made (every delivery must then carry it), or forgets it. */
	async setHookSecret(owner: string, secret: string | null): Promise<ReturnType<SourceStore['overview']>> {
		this.claim(owner);
		const links = this.links();
		const hook = links.readwise?.hook;
		if (!hook) throw new Error('Make a webhook address first.');
		if (secret) hook.secret = secret;
		else delete hook.secret;
		this.index.setState(LINKS, links);
		return this.overview();
	}

	/**
	 * A delivery from Readwise's webhook. The address alone found this copy; it is checked again here against the
	 * address kept with the link, and against Readwise's secret when one was kept. A new Reader document goes
	 * straight into the copy, so a table watching for new saves has it at once; then a sync round fills in its
	 * whole text and fetches whatever the event only named (a highlight's book). Answers an HTTP status.
	 */
	async hooked(token: string, payload: unknown): Promise<{ status: number; added?: number }> {
		const links = this.links();
		const link = links.readwise;
		const hook = link?.hook;
		if (!link || !hook || !(await sameSecret(hook.token, token))) return { status: 404 };
		const body = payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : {};
		if (hook.secret && !(typeof body.secret === 'string' && (await sameSecret(hook.secret, body.secret)))) return { status: 401 };
		const event = typeof body.event_type === 'string' && body.event_type in READWISE_EVENTS ? body.event_type : undefined;
		hook.last = { at: new Date().toISOString(), ...(event ? { event } : {}) };
		hook.count = (hook.count ?? 0) + 1;
		this.index.setState(LINKS, links);
		// Only counts and the event's name: what was saved is the person's private reading.
		console.log(JSON.stringify({ event: 'source_hook', source: 'readwise', type: event ?? 'test' }));
		if (!event || !link.token || this.index.state<boolean>(INDEXING) !== true) return { status: 200 };
		const brought = fromHook(body, link.scope, readableMarkdown);
		// Something already copied keeps its whole text: the sync brings the change with it.
		const fresh = brought.documents.filter(({ document }) => !this.index.stored(`readwise:${document.id}`));
		const counts = fresh.length ? this.index.upsert(fresh.map(({ document }) => document)) : { added: 0 };
		if (brought.highlights?.length) this.index.upsertHighlights(brought.highlights, 'readwise');
		await this.tick({ live: true });
		return { status: 200, added: counts.added };
	}

	/**
	 * A picture the person set down on one of their tables (`uploads.ts`): kept among their saves, so
	 * the drawer lists it and search finds it. With reading pictures on, its words are read now; with
	 * finding similar on, its likeness is worked out now. Nothing is sent to a model they turned off.
	 * Answers the save's key, or null when the file isn't one the site keeps.
	 */
	async keepUpload(owner: string, given: unknown): Promise<string | null> {
		this.claim(owner);
		const upload = cleanUpload(given);
		if (!upload || !(await this.raw.STATE?.head(assetKey(upload.name)))) return null;
		const key = `${UPLOADS}:${upload.name}`;
		const had = this.index.stored(key);
		const document = uploadDocument(upload, had && { created: had.created, places: had.places, title: had.title });
		this.index.upsert([document]);
		const ai = this.ai();
		if (!this.env.AI || (!ai.pictures && !ai.similar)) return key;
		const work = this.work();
		const began = Date.now();
		// Read first: the words found are part of what its likeness is worked out from.
		const read = ai.pictures ? await imageWords(this.index, work, document.image!).then(() => true, () => false) : false;
		const cooperative = !!(work as EmbedEnv).COOP;
		const embedded = await embedPending(this.index, work, { text: !!ai.similar, images: !!ai.pictures && !cooperative, keys: [key] }).catch(() => ({ text: 0, images: 0 }));
		// Counts only: never a file's name, a table's or what was read.
		console.log(JSON.stringify({ event: 'source_upload', read, embedded: embedded.text, images: embedded.images, ms: Date.now() - began }));
		return key;
	}

	/** A save an app made for the person (`$lib/server/pile/app-saves`): kept, and its likeness worked out at once. */
	async keepAppSave(owner: string, document: SourceDocument): Promise<string> {
		this.claim(owner);
		if (document.source !== 'apps' || !document.private) throw new Error('Only private app saves.');
		this.index.upsert([document]);
		const key = `${document.source}:${document.id}`;
		await embedPending(this.index, this.work(), { text: true, keys: [key] }).catch(() => null);
		return key;
	}

	/** Takes one app save away. */
	async forgetAppSave(owner: string, id: string): Promise<boolean> {
		this.claim(owner);
		return this.index.remove('apps', [id]).length > 0;
	}

	/**
	 * Sandpile's sample saves, for the shared sandbox key only (`$lib/server/pile/sandbox`): put in
	 * once per version, with their likeness worked out so search by meaning and "similar" work.
	 */
	async seedSandbox(version: string, documents: SourceDocument[]): Promise<number> {
		if (this.index.state<string>('sandbox:version') === version) return 0;
		this.index.upsert(documents);
		this.index.setState('sandbox:version', version);
		await embedPending(this.index, this.work(), { text: true }).catch(() => null);
		return documents.length;
	}

	/** Takes out of the copy what no longer fits a link's choice, and has what it now reaches further for fetched. */
	private rescope(link: SourceLink, had?: SourceLink): void {
		const scope = { ...link.scope, places: link.source === 'arena' || link.source === 'raindrop' || link.source === 'websites' || link.source === 'readwise' ? undefined : link.scope.places };
		const out = this.index.briefs(link.source).filter((brief) => !inScope(scope, brief)).map((brief) => brief.id);
		// Raindrop's private bookmarks are kept only while the person allows them.
		if (link.source === 'raindrop' && !link.scope.private) out.push(...this.index.privateIds(link.source));
		if (out.length) this.index.remove(link.source, out);
		// Choosing fewer places, or allowing private bookmarks: a whole pass is needed to know what is in the rest, so the next one lists everything.
		const kept = this.index.state<Record<string, unknown>>(`sync:${link.source}`);
		if (kept && (link.scope.places?.length || (link.scope.private && !had?.scope.private))) this.index.setState(`sync:${link.source}`, { ...kept, full: undefined, cursor: undefined });
		// Going further back (a week to a year, say): the next pass lists everything again, not only what changed since the last.
		const now = this.index.state<Record<string, unknown>>(`sync:${link.source}`);
		if (now && had && widens(had.scope, link.scope)) this.index.setState(`sync:${link.source}`, { ...now, full: undefined, cursor: undefined, since: undefined, finished: undefined });
	}

	/** Unlinks a source: its link, token and everything copied from it go now. */
	async unlink(owner: string, source: SourceId): Promise<ReturnType<SourceStore['overview']>> {
		this.claim(owner);
		const links = this.links();
		delete links[source];
		this.index.setState(LINKS, links);
		if (source === 'bookmarks') this.index.setState(BOOKMARK_FILE, null);
		const surveys = this.index.state<Record<string, unknown>>(SURVEYS) ?? {};
		delete surveys[source];
		this.index.setState(SURVEYS, surveys);
		this.index.removeSource(source);
		if (this.env.STATE) {
			const bucket = this.env.STATE as unknown as Pick<R2Bucket, 'list' | 'delete'>;
			let cursor: string | undefined;
			do {
				const listed = await bucket.list({ prefix: `private/sources/${source}/`, cursor });
				if (listed.objects.length) await bucket.delete(listed.objects.map((object) => object.key));
				cursor = listed.truncated ? listed.cursor : undefined;
			} while (cursor);
		}
		return this.overview();
	}

	/** Looks at a linked source without copying it: how much there is, and what can be chosen. */
	async survey(source: SourceId): Promise<SourceSurvey | null> {
		const plugin = sourcePlugin(source);
		const context = this.context(source);
		if (!plugin?.survey || !plugin.configured(context.link)) return null;
		const found = await plugin.survey(context);
		const surveys = this.index.state<Record<string, SourceSurvey>>(SURVEYS) ?? {};
		surveys[source] = found;
		this.index.setState(SURVEYS, surveys);
		await this.recount(source).catch(() => undefined);
		return found;
	}

	/** Starts copying and indexing: the person agreed to the estimate. */
	async start(owner: string): Promise<ReturnType<SourceStore['overview']>> {
		this.claim(owner);
		this.index.setState(INDEXING, true);
		// Words in pictures are read along with everything else, unless a source said not to.
		if (this.ai().pictures && Object.values(this.links()).some((link) => link.scope.pictures !== false)) this.index.setState(READ_BUDGET, 1_000_000);
		await this.tick({ force: true });
		return this.overview();
	}

	/** Stops copying. What is kept stays until it is deleted. */
	async pause(owner: string): Promise<ReturnType<SourceStore['overview']>> {
		this.claim(owner);
		this.index.setState(INDEXING, false);
		this.index.setState(READ_BUDGET, 0);
		this.index.setState(MANUAL, false);
		await this.ctx.storage.deleteAlarm();
		return this.overview();
	}

	/** Where the person can send things from a table: what they linked, with the places last surveyed. */
	async destinations(options: { fresh?: boolean } = {}): Promise<SendDestination[]> {
		const links = this.links();
		const surveys = this.index.state<Partial<Record<SourceId, SourceSurvey>>>(SURVEYS) ?? {};
		// A source never surveyed is looked at once, so its places can be offered.
		for (const source of ['arena', 'raindrop'] as const) if (links[source]?.auth?.token && !surveys[source]) await this.survey(source).catch(() => null);
		// Asked as the Send to menu opens: Are.na's channels again, so one made a moment ago is there. Not more than every few seconds.
		const lastLooked = this.index.state<number>(ARENA_LOOKED) ?? 0;
		if (options.fresh && links.arena?.auth?.token && surveys.arena && Date.now() - lastLooked > FRESH_EVERY) {
			this.index.setState(ARENA_LOOKED, Date.now());
			await this.survey('arena').catch(() => null);
		}
		return destinations(links, this.index.state<Partial<Record<SourceId, SourceSurvey>>>(SURVEYS) ?? {});
	}

	/** Makes an Are.na channel to send to, with the person's own sign-in, and offers it from now on. */
	async newChannel(owner: string, title: unknown): Promise<NewChannel> {
		this.claim(owner);
		const token = this.links().arena?.auth?.token;
		if (!token) return { error: 'Connect Are.na from your account page first.' };
		const made = await createArenaChannel(((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init)) as typeof fetch, token, title);
		if (made.place) {
			const surveys = this.index.state<Partial<Record<SourceId, SourceSurvey>>>(SURVEYS) ?? {};
			const arena = surveys.arena ?? { items: 0, pictures: 0, places: [] };
			surveys.arena = { ...arena, places: [{ ...made.place, count: 0 }, ...(arena.places ?? []).filter((place) => place.id !== made.place!.id)] };
			this.index.setState(SURVEYS, surveys);
		}
		return made;
	}

	/** Sends things from a table to one of the person's places, with their own sign-in. */
	async send(owner: string, given: { source: unknown; place: unknown; items: unknown }): Promise<SendResult> {
		this.claim(owner);
		const source = given.source;
		const empty: SendResult = { sent: 0, skipped: 0, failed: 0, urls: [] };
		if (!isSendSource(source) || typeof given.place !== 'string') return { ...empty, error: 'No such place.' };
		const link = this.links()[source];
		if (!link || (source === 'readwise' ? !link.token : !link.auth?.token)) return { ...empty, error: 'Link it from your account page first.' };
		const items = cleanItems(given.items);
		if (!items.length) return { ...empty, error: 'Nothing selected can be sent.' };
		const context = this.context(source);
		const result = await sendItems({ env: this.raw as never, link, fetcher: context.fetcher, now: () => Date.now(), saveAuth: context.saveAuth }, source, given.place, items);
		if (result.urls.length) {
			const sent = this.index.state<Record<string, string[]>>(SENT) ?? {};
			const where = sentPlace(source, given.place, this.index.state<Partial<Record<SourceId, SourceSurvey>>>(SURVEYS) ?? {});
			for (const url of result.urls) {
				const key = sameAddress(url);
				sent[key] = [...new Set([...(sent[key] ?? []), source, ...(where ? [`${source}${PLACE_MARK}${where}`] : [])])];
			}
			const keys = Object.keys(sent);
			for (const key of keys.slice(0, Math.max(0, keys.length - SENT_MAX))) delete sent[key];
			this.index.setState(SENT, sent);
		}
		return result;
	}

	/** The person's saves by address, newest first, for Mutual (`$lib/server/mutual`): never told to anyone but the server. */
	addressBook(limit = MUTUAL_BOOK): { key: string; url: string; openUrl?: string }[] {
		return this.index.addressBook(Math.min(Math.max(Math.floor(limit) || 0, 0), MUTUAL_BOOK));
	}

	/** Which of these addresses the person keeps in a public save: what Mutual may tell someone on a call with them. */
	publiclyKept(addresses: string[]): string[] {
		return this.index.publiclyAt((Array.isArray(addresses) ? addresses : []).filter((one) => typeof one === 'string' && one.length <= 2000).slice(0, 5000));
	}

	/** Saves by their keys, as the owner sees them, in the order asked. */
	hitsFor(keys: string[]): SourceHit[] {
		return this.index.byKeys((Array.isArray(keys) ? keys : []).filter((key) => typeof key === 'string').slice(0, 200), true);
	}

	/** Which of these addresses are kept in any of the person's places, or were sent to one: each with the sources it is in. */
	whereAre(urls: string[]): Record<string, string[]> {
		const asked = urls.filter((url) => typeof url === 'string' && url.length <= 2000).slice(0, 500);
		const formsOf = new Map(asked.map((url) => [url, addressForms(url)]));
		const found = new Map<string, Set<string>>();
		for (const row of this.index.whereAre([...formsOf.values()].flat())) found.set(row.address, (found.get(row.address) ?? new Set()).add(row.source));
		const sent = this.index.state<Record<string, string[]>>(SENT) ?? {};
		const out: Record<string, string[]> = {};
		for (const [url, forms] of formsOf) {
			const sources = new Set([...forms.flatMap((form) => [...(found.get(form) ?? [])]), ...(sent[sameAddress(url)] ?? []).filter((one) => !one.includes(PLACE_MARK))]);
			if (sources.size) out[url] = [...sources];
		}
		return out;
	}

	/**
	 * Where one address is kept: each source it is in, the places (channels, collections) it is in
	 * there, and where to open it there. Counts what was sent from a table before the next sync brings it in.
	 */
	whereIs(url: string): WhereKept[] {
		if (typeof url !== 'string' || url.length > 2000) return [];
		const kept = new Map<string, WhereKept>();
		const at = (source: string) => kept.get(source) ?? kept.set(source, { source, places: [] }).get(source)!;
		for (const row of this.index.whereAre(addressForms(url))) {
			const here = at(row.source);
			here.places = [...new Set([...here.places, ...row.places])];
			if (!here.open && row.open) here.open = row.open;
		}
		for (const one of this.index.state<Record<string, string[]>>(SENT)?.[sameAddress(url)] ?? []) {
			const mark = one.indexOf(PLACE_MARK);
			const here = at(mark < 0 ? one : one.slice(0, mark));
			if (mark >= 0 && !here.places.includes(one.slice(mark + 1))) here.places.push(one.slice(mark + 1));
		}
		return [...kept.values()];
	}

	/**
	 * Which of the pages on a table (`others`) the page at `url` links to, and which link to it, from
	 * the links kept with their text. Its page is read now if it is a thin link not read yet, while the copy is on.
	 */
	async linkedPages(url: string, others: string[]): Promise<{ to: string[]; from: string[] }> {
		const reading = this.index.state<boolean>(INDEXING) === true;
		return linkedOnTable(this.index, url, others, reading ? (address, isPublic) => this.pageText(address, isPublic) : undefined);
	}

	/** A page of everything kept, for the person's download: one source's, or all; with each likeness vector's numbers, or not. */
	exportPage(after: number, options: { source?: string; numbers?: boolean } = {}) {
		const page = this.index.exportPage(after, 50, options);
		const models = this.likenessModels();
		return { ...page, documents: page.documents.map((document) => withModels(document, models)) };
	}
	/** A page of what is kept, to look through, with what is kept for each in brief. */
	browse(options: { source?: string; query?: string; limit?: number; offset?: number }) { return this.index.browse(options); }
	/** One document whole, as kept, with the models its likeness was worked out with. */
	stored(key: string) {
		const document = this.index.stored(key);
		return document ? withModels(document, this.likenessModels()) : null;
	}
	/** The models likeness is worked out with here: words with the cooperative's model when it is chosen; pictures always on Workers AI. */
	private likenessModels() { return { words: this.ai().cooperative ? COOP_EMBED_MODEL : EMBED_MODEL, picture: EMBED_MODEL }; }
	/** The kept picture files, by hash, for the download. */
	keptHashes(): string[] { return this.index.keptHashes(); }

	/**
	 * Deletes everything: the index, the links and tokens, every raw record and kept picture under
	 * the person's prefix. The object is left empty, as if it had never been made.
	 */
	async deleteEverything(owner: string): Promise<{ objects: number }> {
		const had = this.index.state<string>(OWNER);
		if (had && had !== owner) throw new Error('This copy belongs to someone else.');
		await this.ctx.storage.deleteAlarm();
		const objects = this.raw.STATE ? await deletePerson(this.raw.STATE, owner) : 0;
		await this.ctx.storage.deleteAll();
		this.index.forgetMemory();
		return { objects };
	}

	search(options: SearchOptions): SearchResult { return this.index.search(options); }
	get(wanted: string, options: { owner: boolean; source?: string; from?: number; limit?: number }): StoredDocument | null { return this.index.get(wanted, options); }
	places(options: { owner: boolean; source?: string; publicOnly?: boolean }) { return this.index.places(options); }
	status() {
		// A sync just asked for hasn't begun its first step yet: say so, so the settings page keeps watching.
		const asked = this.index.state<boolean>(FORCED) === true;
		return syncStatus(this.index, SOURCE_PLUGINS, this.links()).map((entry) => (asked && entry.configured ? { ...entry, syncing: true } : entry));
	}

	/** Documents like one already here, like some words, or like a picture, nearest first. */
	async similar(options: SimilarOptions): Promise<(SourceHit & { score: number })[]> {
		const ai = this.ai();
		if (!ai.similar || (options.image && !ai.pictures)) return [];
		return similar(this.index, this.work(), options);
	}
	/** Documents like several things at once (blocks, words, pictures), what is near more of them first. Pictures are looked at only with reading pictures on. */
	async alike(options: AlikeOptions, onpart?: AlikePart): Promise<(SourceHit & { score: number })[]> {
		const ai = this.ai();
		if (!ai.similar) return [];
		const seeds = ai.pictures ? options.seeds : options.seeds.map(({ picture: _picture, ...seed }) => seed);
		// How long finding likes takes, to see where the wait is: counts and times only, never what was asked.
		const began = Date.now();
		let first: number | undefined;
		const told: AlikePart | undefined = onpart && ((hits) => { first ??= Date.now() - began; return onpart(hits); });
		const found = await alike(this.index, this.work(), { ...options, seeds }, told);
		console.log(JSON.stringify({ event: 'alike', ms: Date.now() - began, first, seeds: seeds.length, words: options.seeds.filter((seed) => !seed.url && !seed.picture).length, pictures: seeds.length - seeds.filter((seed) => !('picture' in seed) || !seed.picture).length, vectors: this.index.heldVectors(), passages: this.index.heldPassages(), shown: found.filter((hit) => hit.passage).length, found: found.length }));
		return found;
	}

	/**
	 * What the AI work here runs with: inference.coop where the person chose cooperative and its key is
	 * set, else Workers AI. Vectors from one can't be compared with the other's, so when that changes
	 * they are all forgotten and made again.
	 */
	private work(): SourceStoreEnv {
		const cooperative = this.ai().cooperative ? coop(this.raw as { INFERENCE_COOP_API_KEY?: string }) : undefined;
		const env = cooperative ? { ...this.env, COOP: cooperative } : this.env;
		const space = cooperative ? COOP_EMBED_MODEL : 'workers-ai';
		if ((this.index.state<string>(LIKENESS) ?? 'workers-ai') !== space) {
			this.index.forgetLikeness();
			this.index.setState(LIKENESS, space);
		}
		return env;
	}

	/** Which AI features the person has on, as their account says (`setAi`). Everything is off until they choose. */
	private ai(): AiChoice { return cleanAiChoice(this.index.state<AiChoice>(AI) ?? {}); }
	/** Keeps the person's AI choice here, where their copy is worked on. Turning something off stops it from the next round. */
	async setAi(owner: string, choice: AiChoice): Promise<AiChoice> {
		this.claim(owner);
		const clean = cleanAiChoice(choice);
		this.index.setState(AI, clean);
		if (!clean.pictures) this.index.setState(READ_BUDGET, 0);
		return clean;
	}

	/**
	 * Has the words read in up to `count` more stored pictures (0 stops). Like syncing, the reading
	 * itself is done in the alarm, a few batches a round, until the count is used up or none are left.
	 */
	async readPictures(count: number): Promise<PictureReading> {
		if (!this.ai().pictures) count = 0;
		// Asked for them all: the ones that couldn't be read before are tried once more with the rest.
		if (count > READ_TRIAL) { count += this.index.pictureCounts().failed; this.index.forgetFailedPictures(); }
		this.index.setState(READ_BUDGET, Math.max(0, Math.floor(count)));
		if (count > 0) this.index.setState(READ_ERROR, '');
		if (count > 0) await this.ctx.storage.setAlarm(Date.now() + 100);
		return this.pictures();
	}

	/** How far reading the words in pictures has got, what it has cost in tokens, and the latest read. */
	pictures(): PictureReading {
		const vectors = this.index.vectorCounts(), spent = this.index.state<EmbedUsage>(EMBED_USAGE);
		return { ...this.index.pictureCounts(), kept: this.index.keptCounts(), likeness: { text: { ...vectors.text, counted: spent?.text.count ?? 0, tokens: spent?.text.tokens ?? 0 }, images: { ...vectors.images, counted: spent?.images.count ?? 0, tokens: spent?.images.tokens ?? 0, shrunk: spent?.images.shrunk ?? 0 } }, asked: this.index.state<number>(READ_BUDGET) ?? 0, usage: this.index.state<ReadUsage>(READ_USAGE) ?? { pictures: 0, input: 0, output: 0 }, recent: this.index.recentImageText(20), ...(this.index.state<string>(READ_ERROR) ? { error: this.index.state<string>(READ_ERROR) } : {}) };
	}

	/** The file kept for the picture at an address (its key in the bucket is `pictureFile(hash)`), for the owner's own pages. */
	keptPicture(url: string): KeptPicture | null { return this.index.keptPicture(url) ?? null; }

	/** The pictures that couldn't be fetched, counted by why, source, year and host, for the owner's settings. */
	pictureFailures(): PictureFailures { return this.index.pictureFailures(); }

	/**
	 * Asks for syncing to carry on. The work itself is done in the object's alarm, never in this
	 * call: a caller that goes away (a request that has answered, a cron run that has ended) takes
	 * its call's work with it, which once left a first copy stuck after one page.
	 * `force` starts a pass even when one finished a moment ago. `live` is a table watching for new
	 * saves: a round soon, in which each source that wasn't synced in the last few seconds is.
	 */
	async tick(options: { force?: boolean; live?: boolean } = {}): Promise<SyncReport[]> {
		// Only production syncs by itself (`SOURCES_SYNC`). Anywhere else, such as a branch preview, a sync runs
		// when the owner asks for one, and then carries on until that pass is done: every copy of the
		// site syncing on its own would spend the services' rate limits many times over.
		if (options.force) { this.index.setState(MANUAL, true); this.index.setState(FORCED, true); }
		else if (options.live && this.index.state<boolean>(INDEXING) === true && this.index.state<boolean | 'live'>(FORCED) !== true) {
			// Watching is asking, on a preview too: one round, of syncing only. A forced round already asked for stays forced.
			this.index.setState(FORCED, 'live');
		}
		if (this.index.state<boolean>(INDEXING) !== true) return [];
		if (this.env.SOURCES_SYNC !== 'true' && !this.index.state<boolean>(MANUAL) && !options.live) return [];
		const due = await this.ctx.storage.getAlarm();
		// A round already coming within a second does for a live one.
		if (options.force || due === null || (options.live && due > Date.now() + 1000)) await this.ctx.storage.setAlarm(Date.now() + 100);
		return [];
	}

	/** What can be done to a document here: keep its picture, and work out likeness for what the person turned on. */
	private progressWork(): ProgressWork {
		const ai = this.ai();
		const keeps = !!this.env.STATE && (this.env.SOURCES_SYNC === 'true' || this.index.keptCounts().kept < KEEP_TRIAL);
		// With cooperative AI, pictures are found by their words, not by how they look (`embedPending`).
		const cooperative = !!ai.cooperative && !!(this.raw as { INFERENCE_COOP_API_KEY?: string }).INFERENCE_COOP_API_KEY;
		return { keeps, words: !!this.env.AI && !!ai.similar, pictures: !!this.env.AI && !!ai.pictures && !cooperative };
	}

	/**
	 * Fills in what was saved in the last few minutes, in the order a block on a table shows it
	 * (`$lib/live-progress`): its picture kept, its page read, then likeness for its words and picture.
	 * Bounded by those few documents, so a live round stays a matter of seconds.
	 */
	private async freshen(): Promise<void> {
		const keys = this.index.savedSince(new Date(Date.now() - LIVE_FRESH_MS).toISOString(), LIVE_FRESH_MOST);
		if (!keys.length) return;
		const work = this.progressWork();
		const began = Date.now();
		this.index.setState(DOING, 'freshen');
		const kept = work.keeps ? await keepPending(this.index, this.env, { ms: LIVE_KEEP_MS, keys }).catch(() => ({ kept: 0, failed: 0 })) : { kept: 0, failed: 0 };
		const filled = await fillThin(this.index, (url, isPublic) => this.pageText(url, isPublic), LIVE_FRESH_MOST, keys).catch(() => ({ read: 0, filled: 0 }));
		const embedded = work.words || work.pictures ? await embedPending(this.index, this.work(), { text: work.words, images: work.pictures, keys }).catch(() => ({ text: 0, images: 0 })) : { text: 0, images: 0 };
		// Counts only, as for every round.
		if (kept.kept || kept.failed || filled.read || embedded.text || embedded.images) console.log(JSON.stringify({ event: 'source_freshen', kept: kept.kept, failed: kept.failed, pages: filled.read, embedded: embedded.text, images: embedded.images, ms: Date.now() - began }));
	}

	/** Where each of these documents stands, with its block as it reads now: for the things live mode set down on a table. */
	async progress(keys: string[]): Promise<LiveProgress[]> {
		const work = this.progressWork();
		const facts = new Map(this.index.progressFacts(keys).map((row) => [row.key, row]));
		const hits = new Map(this.index.byKeys([...facts.keys()], true).map((hit) => [hit.key, hit]));
		return [...facts.values()].flatMap((row) => {
			const hit = hits.get(row.key);
			return hit ? [{ key: row.key, stage: stageOf(row, work), block: sourceBlock(hit) }] : [];
		});
	}

	/** A thin link's page: from the shared cache when it is public and someone's copy read it lately, else fetched (and shared, if public). */
	private async pageText(url: string, isPublic: boolean) {
		const shared = isPublic ? this.env.COMMONS : undefined;
		const had = await shared?.page(url);
		// A post on X read before its words were looked for kept only the page's frame: read it again.
		if (had && !(isTweetUrl(url) && !tweetWords(had.text))) return had;
		const page = await readPageText(url, undefined, renderedPage(this.env));
		if (page?.text && shared) await shared.keepPage(url, page);
		return page;
	}

	private async round(force: boolean | 'live'): Promise<SyncReport[]> {
		const raw = this.env.STATE as RawStore | undefined;
		const live = force === 'live';
		const one = async (plugin: (typeof SOURCE_PLUGINS)[number]): Promise<SyncReport | null> => {
			const context = this.context(plugin.id as SourceId);
			if (!plugin.configured(context.link)) return null;
			if (!live) this.index.setState(DOING, `sync:${plugin.id}`);
			// A live round takes a source's pass to its end where it can (Are.na lists what changed, then reads that
			// channel: two steps), so a save is in the copy one round after it is made, not two or three.
			const steps = live ? { budgetMs: LIVE_BUDGET_MS, maxSteps: LIVE_STEPS } : { budgetMs: 12_000, maxSteps: 1 };
			// One source's trouble is its own: the others still get their turn.
			const report = await syncSource(plugin, { index: this.index, context, raw, everyMinutes: live ? (plugin.liveEverySeconds ?? LIVE_EVERY_SECONDS) / 60 : force ? 0 : 10, ...steps }).catch((error): SyncReport => {
				console.error(JSON.stringify({ event: 'source_sync_failed', source: plugin.id, error: (error as Error)?.name, message: String((error as Error)?.message ?? '').slice(0, 160) }));
				return { source: plugin.id, steps: 0, added: 0, changed: 0, removed: 0, done: false, failed: true };
			});
			// Counts only: a title or an address in a log would be Casey's private reading.
			if (!report.skipped) console.log(JSON.stringify({ event: 'source_sync', ...(live ? { live: true } : {}), ...report }));
			return report;
		};
		// A live round asks every source at once, so a save waits on one service and not on all of them in turn.
		if (live) this.index.setState(DOING, 'sync:live');
		const reports: SyncReport[] = [];
		if (live) reports.push(...(await Promise.all(SOURCE_PLUGINS.map(one))).filter((report) => report !== null));
		else for (const plugin of SOURCE_PLUGINS) { const report = await one(plugin); if (report) reports.push(report); }
		const fetching = reports.some((report) => !report.done && !report.failed && !report.busy);
		// A table watching for new saves asks every few seconds: its round syncs, and fills in only what was
		// saved in the last few minutes (`freshen`), so what live mode sets down is finished in seconds. The rest
		// of the copy's pages, likeness and pictures wait for the cron or a sync someone asked for. Only a pass
		// that has more pages to fetch carries on, as any pass does.
		if (live && !this.index.state<boolean>(MANUAL)) {
			const arrived = reports.reduce((sum, report) => sum + report.added + report.changed, 0);
			// A first pass bringing in hundreds is no save made just now: it is left to the rounds that follow.
			if (arrived > 0 && arrived <= LIVE_FRESH_MOST) this.index.setState(FRESH_UNTIL, Date.now() + LIVE_FRESH_MS);
			if ((this.index.state<number>(FRESH_UNTIL) ?? 0) > Date.now()) await this.freshen().catch((error) => console.error(JSON.stringify({ event: 'source_freshen_failed', message: String((error as Error)?.message ?? error).slice(0, 160) })));
			if (fetching && this.env.SOURCES_SYNC === 'true') await this.ctx.storage.setAlarm(Date.now() + NEXT_AFTER * 1000);
			return reports;
		}
		// Pages and likeness wait until every source has what it can fetch for now: the copy itself comes first, and
		// the two kinds of work never share the Worker's memory in one round.
		this.index.setState(DOING, 'pages');
		const filled = fetching ? { read: 0, filled: 0 } : await fillThin(this.index, (url, isPublic) => this.pageText(url, isPublic)).catch(() => ({ read: 0, filled: 0 }));
		this.index.setState(DOING, 'likeness');
		const ai = this.ai();
		const embedded = fetching ? { text: 0, images: 0, passages: 0, left: true } : await embedPending(this.index, this.work(), { text: !!ai.similar, images: !!ai.pictures }).catch(() => ({ text: 0, images: 0, passages: 0, left: false }));
		if (filled.read || embedded.text || embedded.images || embedded.passages) console.log(JSON.stringify({ event: 'source_enrich', pages: filled.read, filled: filled.filled, embedded: embedded.text, images: embedded.images, passages: embedded.passages }));
		const reading = fetching || !ai.pictures ? false : await this.readRound();
		const keeping = fetching ? false : await this.keepRound(reading);
		// Looking again for pictures that couldn't be fetched waits until nothing else is being read or kept.
		const recovering = fetching || reading || keeping ? false : await this.recoverRound();
		// Carry on at once while any source has more to fetch and isn't waiting on its service; otherwise when the shortest wait is over.
		const enriching = filled.read > 0 || embedded.left || reading || keeping || recovering;
		const waits = reports.filter((report) => !report.done).map((report) => report.busy ?? (report.failed ? 60 : 0)).filter((seconds) => seconds > 0);
		if (fetching) await this.ctx.storage.setAlarm(Date.now() + NEXT_AFTER * 1000);
		else if (enriching) await this.ctx.storage.setAlarm(Date.now() + ENRICH_AFTER * 1000);
		else if (waits.length) await this.ctx.storage.setAlarm(Date.now() + Math.max(Math.min(...waits), CONTINUE_AFTER) * 1000);
		else this.index.setState(MANUAL, false);
		return reports;
	}

	/**
	 * Keeps copies of pictures that have none yet, for a part of the round. Unasked: a copy costs a fetch and a
	 * little storage, and nothing is resized. Answers whether there are more.
	 */
	private async keepRound(reading: boolean): Promise<boolean> {
		const most = this.env.SOURCES_SYNC === 'true' ? Infinity : KEEP_TRIAL - this.index.keptCounts().kept;
		if (!this.env.STATE || most < 1) return false;
		this.index.setState(DOING, 'keeping');
		const began = Date.now();
		const kept = await keepPending(this.index, this.env, { ms: reading ? KEEP_MS_READING : KEEP_MS, most }).catch((error) => ({ kept: 0, failed: 0, bytes: 0, left: false, error: String((error as Error)?.message ?? error).slice(0, 160) }));
		// Counts only: never an address.
		if (kept.kept || kept.failed || kept.error) console.log(JSON.stringify({ event: 'source_pictures_kept', ...kept, ms: Date.now() - began }));
		return kept.left && kept.kept + kept.failed > 0 && kept.kept < most;
	}

	/** Looks again for pictures that couldn't be fetched, for a part of the round; only where the cache keeps itself (production). Answers whether there are more. */
	private async recoverRound(): Promise<boolean> {
		if (!this.env.STATE || this.env.SOURCES_SYNC !== 'true') return false;
		this.index.setState(DOING, 'recovering');
		const began = Date.now();
		const found = await recoverPending(this.index, this.env, { ms: RECOVER_MS }).catch((error) => ({ sought: 0, back: 0, moved: 0, left: false, error: String((error as Error)?.message ?? error).slice(0, 160) }));
		// Counts only: never an address.
		if (found.sought || found.error) console.log(JSON.stringify({ event: 'source_pictures_recovered', ...found, ms: Date.now() - began }));
		return found.left && found.sought > 0;
	}

	/** How many pictures are read at once just now; kept under `READ_AT_ONCE`, so a new build carries on where the last left off. */
	private atOnce = 0;
	/** Batches running in which the model read nothing. */
	private dead = 0;

	/** Reads pictures for as long as a round allows, out of what the owner asked for. Answers whether there is more to do. */
	private async readRound(): Promise<boolean> {
		let budget = this.index.state<number>(READ_BUDGET) ?? 0;
		if (budget <= 0) return false;
		this.atOnce ||= Math.min(READ_BATCH_MOST, Math.max(2, this.index.state<number>(READ_AT_ONCE) ?? READ_BATCH));
		this.index.setState(DOING, 'pictures');
		const began = Date.now();
		let read = 0, failed = 0, gone = 0, busy = 0, answered = false, probe = 1, error: string | undefined;
		const why: Record<string, number> = {};
		while (budget > 0 && Date.now() - began < READ_MS) {
			// One picture first: if the model isn't answering, that is found out on one and not on ten at once.
			const batch = Math.min(budget, answered ? this.atOnce : probe);
			const result: Awaited<ReturnType<typeof readPending>> = await readPending(this.index, this.work(), batch).catch((error) => ({ read: 0, failed: 1, gone: 0, busy: 0, left: false, error: String((error as Error)?.message ?? error).slice(0, 240) }));
			read += result.read;
			answered ||= result.read > 0;
			// Pictures that are gone say nothing about the model: the next try takes twice as many, so a run of them
			// (those marked before, tried again) is passed quickly and not one at a time.
			if (!answered) probe = result.failed > result.gone || result.busy ? 1 : Math.min(this.atOnce, probe * 2);
			failed += result.failed;
			gone += result.gone;
			busy += result.busy;
			error ??= result.error;
			for (const [kind, count] of Object.entries(result.why ?? {})) why[kind] = (why[kind] ?? 0) + count;
			// As many at once as the model takes without saying it has too much to do: a few more after each batch
			// that went through, half as many after one that didn't.
			if (result.busy) this.atOnce = Math.max(2, Math.floor(this.atOnce / 2));
			else if (answered && batch === this.atOnce && result.read) this.atOnce = Math.min(READ_BATCH_MOST, this.atOnce + 8);
			// Those left for later are still to be read.
			budget = result.left ? budget - batch + result.busy : 0;
			// A stop asked for meanwhile wins over the count kept here.
			if ((this.index.state<number>(READ_BUDGET) ?? 0) <= 0) budget = 0;
			this.index.setState(READ_BUDGET, budget);
			// Only told to wait: the round ends here and the next one tries again.
			if (!result.read && !result.failed && result.busy) break;
			if (result.read) this.dead = 0;
			// Nothing came back, and not because the pictures were gone. One picture the model won't take ("Invalid input")
			// is that picture's trouble: it stays marked and the pass goes on, one picture at a time until one is read.
			// Several running is the model not answering, and the pass stops rather than mark every picture.
			else if (result.failed > result.gone) { this.dead++; answered = false; }
			if (this.dead >= READ_DEAD) {
				this.dead = 0;
				this.index.setState(READ_BUDGET, 0);
				this.index.setState(READ_ERROR, result.error ?? 'The model didn’t answer.');
				console.error(JSON.stringify({ event: 'source_pictures_failed', message: result.error }));
				budget = 0;
			}
		}
		this.index.setState(READ_AT_ONCE, this.atOnce);
		// Counts, and the first trouble as the model or the fetch said it: never an address or a picture's words.
		if (read || failed || busy) console.log(JSON.stringify({ event: 'source_pictures_read', read, failed, gone, busy, left: budget, atOnce: this.atOnce, ms: Date.now() - began, ...(error ? { error: error.slice(0, 160) } : {}), ...(gone ? { why } : {}) }));
		return budget > 0;
	}

	/** A round of syncing: each source a few steps, then a few thin links' pages, then a batch of embeddings. Alarms never overlap, so neither do rounds. */
	async alarm(): Promise<void> {
		if (this.index.state<boolean>(INDEXING) !== true) return;
		const asked = this.index.state<boolean | 'live'>(FORCED);
		if (this.env.SOURCES_SYNC !== 'true' && !this.index.state<boolean>(MANUAL) && asked !== 'live') {
			// Where nothing syncs by itself (a preview), pictures asked for are still read, and nothing else is set off.
			const more = await this.readRound().catch(() => false);
			this.index.setState(DOING, '');
			if (more) await this.ctx.storage.setAlarm(Date.now() + NEXT_AFTER * 1000);
			return;
		}
		const force = asked === true ? true : asked === 'live' ? 'live' : false;
		if (force) this.index.setState(FORCED, false);
		const died = this.index.state<string>(DOING);
		if (died) console.error(JSON.stringify({ event: 'source_round_died', during: died }));
		try {
			await this.round(force);
			this.index.setState(DOING, '');
		} catch (error) {
			// Never the words of a document: the kind of error, and its opening.
			console.error(JSON.stringify({ event: 'source_round_failed', error: (error as Error)?.name, message: String((error as Error)?.message ?? '').slice(0, 160) }));
			await this.ctx.storage.setAlarm(Date.now() + 60_000);
		}
	}
}
