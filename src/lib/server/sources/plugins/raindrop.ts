/**
 * Raindrop: the bookmarks in a person's public collections. They link it by signing in to Raindrop
 * (`connect.ts`), so it is their own account, and it is read with that sign-in from Raindrop's API.
 * Signing in could reach private collections; they are never read: only collections Raindrop marks
 * `public` are listed, and only their bookmarks are asked for. Highlights are left alone.
 *
 * Raindrop's sign-ins run out after two weeks; one close to running out is renewed first and the new
 * one kept (`saveAuth`).
 */
import { inScope, type SourceAuth, type SourceCount } from '../../../source-links';
import { refreshRaindrop } from '../connect';
import { getJson as getAny, host, iso, wantsFull, webUrl } from './http';
import type { SourceDocument, SourcePlugin, SourceRecord, SourceSurvey, SyncContext, SyncStep } from '../types';

const API = 'https://api.raindrop.io/rest/v1';
const PAGE = 50;
const RENEW_BEFORE = 86_400_000;

export interface Collection { _id: number; title?: string; public?: boolean; count?: number; lastUpdate?: string; parent?: { $id?: number } }
export interface Raindrop {
	_id: number;
	link: string;
	title?: string;
	excerpt?: string;
	note?: string;
	tags?: string[];
	cover?: string;
	type?: string;
	created?: string;
	lastUpdate?: string;
	collection?: { $id?: number };
}
interface Cursor { at: number; page: number; full: boolean; ids: string[]; chosen?: { id: number; title: string; private?: boolean }[]; after?: number }
/** Raindrop's Unsorted: every bookmark not put in a collection. Always private, so read only when the person asks for private ones. */
const UNSORTED: Collection = { _id: -1, title: 'Unsorted', public: false };
/** A collection changed this long before the last pass began is still read again: clocks differ a little. */
const CHANGED_MARGIN = 5 * 60_000;

const shiftDay = (iso: string, days: number) => new Date(Date.parse(iso) + days * 86_400_000).toISOString().slice(0, 10);
const dayBefore = (iso: string) => shiftDay(iso, -1);
const dayAfter = (iso: string) => shiftDay(iso, 1);

/** A sign-in good for a while yet: renewed and kept when it is close to running out. */
async function auth(context: SyncContext): Promise<SourceAuth> {
	const had = context.link?.auth;
	if (!had?.token) throw new Error('Raindrop: 401');
	if (!had.expires || had.expires - context.now().getTime() > RENEW_BEFORE) return had;
	const renewed = await refreshRaindrop(context.env as never, had, context.fetcher);
	context.saveAuth?.(renewed);
	if (context.link) context.link.auth = renewed;
	return renewed;
}

async function getJson<T>(context: SyncContext, url: string): Promise<T> {
	const { token } = await auth(context);
	return getAny<T>(context, 'Raindrop', url, { authorization: `Bearer ${token}` });
}

/** The person's collections that anyone can see, nested ones too. */
export async function publicCollections(context: SyncContext): Promise<Collection[]> {
	return readCollections(context, false);
}

/**
 * The collections to read: the public ones, or, when the person has asked for private ones too
 * (`scope.private`), every collection and Unsorted.
 */
export async function readCollections(context: SyncContext, withPrivate = context.link?.scope?.private === true): Promise<Collection[]> {
	const [roots, children] = await Promise.all([
		getJson<{ items?: Collection[] }>(context, `${API}/collections`),
		getJson<{ items?: Collection[] }>(context, `${API}/collections/childrens`)
	]);
	const all = [...(roots.items ?? []), ...(children.items ?? [])].filter((collection) => Number.isInteger(collection._id) && collection._id > 0 && (withPrivate || collection.public === true));
	return withPrivate ? [UNSORTED, ...all] : all;
}

export function raindropDocument(item: Raindrop, place: string, isPrivate = false): SourceDocument {
	const cover = webUrl(item.cover);
	return {
		source: 'raindrop', id: String(item._id), kind: item.type || 'link', title: item.title?.trim() || item.link, url: item.link,
		openUrl: `https://app.raindrop.io/my/${item.collection?.$id ?? 0}/item/${item._id}`,
		...(item.excerpt?.trim() ? { summary: item.excerpt.trim() } : {}), ...(item.note?.trim() ? { note: item.note.trim() } : {}),
		site: host(item.link), ...(cover ? { image: cover } : {}), tags: item.tags ?? [], places: [place],
		created: iso(item.created), updated: iso(item.lastUpdate ?? item.created), private: isPrivate, ref: `raindrop:${item._id}`
	};
}

export const raindrop: SourcePlugin = {
	id: 'raindrop',
	name: 'Raindrop',
	icon: '💧',
	configured: (link) => !!link?.account && !!link.auth?.token,
	async count(context, scope): Promise<SourceCount | null> {
		if (!scope.from && !scope.to) return null;
		const collections = (await readCollections(context, scope.private === true)).filter((collection) => !scope.places?.length || scope.places.includes(String(collection._id)));
		if (collections.length > 60) return null;
		// Raindrop's search counts by date: `created:>2025-12-01` for after, `created:<` for before.
		const search = [scope.from ? `created:>${dayBefore(scope.from)}` : '', scope.to ? `created:<${dayAfter(scope.to)}` : ''].filter(Boolean).join(' ');
		const counts = await Promise.all(collections.map(async (collection) => (await getJson<{ count?: number }>(context, `${API}/raindrops/${collection._id}?perpage=1&page=0&search=${encodeURIComponent(search)}`)).count ?? 0));
		const items = counts.reduce((sum, one) => sum + one, 0);
		return { items, pictures: Math.round(items * 0.8), approximate: !!scope.tags?.length };
	},
	async survey(context): Promise<SourceSurvey> {
		if (!context.link?.auth?.token) return { items: 0, pictures: 0, problem: 'Connect Raindrop first.' };
		try {
			const collections = await readCollections(context);
			if (!collections.length) return { items: 0, pictures: 0, places: [], problem: 'None of your Raindrop collections are public yet. Make one public in Raindrop, or let Sandtable read private ones too.' };
			const items = collections.reduce((sum, collection) => sum + (collection.count ?? 0), 0);
			return { items, pictures: Math.round(items * 0.8), approximate: true, places: collections.map((collection) => ({ id: String(collection._id), name: collection.title?.trim() || `Collection ${collection._id}`, count: collection.count })) };
		} catch (error) {
			return { items: 0, pictures: 0, problem: String(error).includes('401') || String((error as Error)?.message).includes('connecting') ? 'Raindrop needs connecting again.' : 'Raindrop couldn’t be reached.' };
		}
	},
	async sync(context, state): Promise<SyncStep> {
		const scope = context.link?.scope ?? {};
		let cursor = state.cursor as Cursor | undefined;
		if (!cursor?.chosen) {
			// The collections are listed once a pass. Between whole passes only those changed since the last one are read
			// again (a new bookmark changes its collection), and in each only the bookmarks made since: one or two requests
			// when nothing is new, so live mode can ask often. Unsorted says nothing of when it changed, so its newest page is read.
			const full = cursor ? cursor.full : wantsFull(state, context.now());
			const after = full ? 0 : Math.max(Date.parse(state.since ?? '') - CHANGED_MARGIN || 0, 0);
			const chosen = (await readCollections(context))
				.filter((collection) => !scope.places?.length || scope.places.includes(String(collection._id)))
				.filter((collection) => !after || !collection.lastUpdate || Date.parse(collection.lastUpdate) >= after)
				.map((collection) => ({ id: collection._id, title: collection.title?.trim() || `Collection ${collection._id}`, ...(collection.public === true ? {} : { private: true }) }));
			cursor = { at: cursor?.at ?? 0, page: cursor?.page ?? 0, full, ids: cursor?.ids ?? [], chosen, ...(after ? { after } : {}) };
		}
		const chosen = cursor.chosen!;
		const collection = chosen[cursor.at];
		// Only a whole pass can say a bookmark has gone.
		if (!collection) return { documents: [], done: true, ...(cursor.full ? { complete: true } : {}) };
		const { title } = collection;
		const { items = [] } = await getJson<{ items?: Raindrop[] }>(context, `${API}/raindrops/${collection.id}?perpage=${PAGE}&page=${cursor.page}&sort=-created`);
		// Only what is in this collection itself: Raindrop is asked for one collection, and each answer is checked.
		const own = items.filter((item) => (item.collection?.$id ?? collection.id) === collection.id && webUrl(item.link));
		const fresh = cursor.after ? own.filter((item) => !(Date.parse(item.created ?? '') < cursor!.after!)) : own;
		const documents: SourceRecord[] = fresh.map((item) => ({ document: raindropDocument(item, title, !!collection.private), raw: item, keepPlaces: true })).filter(({ document }) => inScope({ ...scope, places: undefined }, document));
		const ids = [...cursor.ids, ...documents.map((record) => record.document.id)];
		const progress = { label: title, part: 0, parts: 1, done: cursor.at, total: chosen.length };
		// Newest first: between whole passes, a page reaching back before the last pass is the last one needed;
		// and once a page reaches back past the chosen start, the rest of the collection is older still.
		const older = cursor.after ? own.some((item) => Date.parse(item.created ?? '') < cursor!.after!) : false;
		const oldest = items.at(-1)?.created;
		const pastFrom = !!scope.from && !!oldest && Date.parse(oldest) < Date.parse(scope.from);
		if (items.length === PAGE && !older && !pastFrom) return { documents, cursor: { ...cursor, page: cursor.page + 1, ids }, done: false, progress };
		// Which bookmarks a collection holds is known only from reading all of it; a new one is still put in its collection (`raindropDocument`).
		const places = cursor.after ? [] : [{ place: title, ids }];
		return cursor.at + 1 < chosen.length
			? { documents, places, cursor: { ...cursor, at: cursor.at + 1, page: 0, ids: [] }, done: false, progress: { ...progress, done: cursor.at + 1 } }
			: { documents, places, done: true, ...(cursor.full ? { complete: true } : {}) };
	}
};
