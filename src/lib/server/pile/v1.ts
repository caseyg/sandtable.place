/**
 * Sandpile's public API, version 1: the shapes it answers and the reads behind them. Routes under
 * `src/routes/v1/` only check the token (`authorize`) and hand the request here, so the same code
 * answers the HTTP API, the MCP server (`mcp.ts`) and the tests, against any `SourceBackend`.
 *
 * Conventions, after Stripe's:
 * - Every object says what it is (`object`) and has a prefixed id (`itm_`, `col_`, `conn_`, `hl_`).
 * - Lists are `{ object: 'list', data, has_more, next_cursor, total }`; pass `cursor` for the next page.
 * - Errors are `{ error: { type, code, message, param? } }` with a matching HTTP status.
 *
 * Privacy: what a token may read is its `TokenGrant`. Public saves always; private ones only from
 * the sources its owner consented to. Every read goes through `visible`, and places (collections)
 * are counted per source so a private folder's name never shows without consent.
 */
import type { SourceBackend } from '../sources/access';
import type { SourceHit, StoredDocument } from '../sources/index';
import type { SourceStatus } from '../../source-status';
import { sourceInfo } from '../../source-links';
import type { TokenGrant } from './tokens';

export const API_VERSION = '2026-12-15';

// ——— Errors

export class ApiError extends Error {
	constructor(public readonly status: number, public readonly type: 'invalid_request_error' | 'authentication_error' | 'permission_error' | 'not_found_error' | 'api_error', public readonly code: string, message: string, public readonly param?: string) {
		super(message);
	}
	body() { return { error: { type: this.type, code: this.code, message: this.message, ...(this.param ? { param: this.param } : {}) } }; }
}

export const API_HEADERS = {
	'cache-control': 'private, no-store',
	'x-robots-tag': 'noindex, nofollow',
	'sandpile-version': API_VERSION,
	'access-control-allow-origin': '*',
	'access-control-allow-headers': 'Authorization, Content-Type',
	'access-control-allow-methods': 'GET, POST, DELETE, OPTIONS',
	'access-control-expose-headers': 'WWW-Authenticate, Sandpile-Version, Content-Disposition'
};

export const apiJson = (body: unknown, status = 200) => Response.json(body, { status, headers: API_HEADERS });
export const apiError = (error: unknown) => {
	if (error instanceof ApiError) return apiJson(error.body(), error.status);
	console.error(JSON.stringify({ event: 'api_failed', message: String((error as Error)?.message ?? error).slice(0, 160) }));
	return apiJson(new ApiError(500, 'api_error', 'internal', 'Something went wrong on our side. Try again.').body(), 500);
};

// ——— Ids

const encoder = new TextEncoder();
const toBase64Url = (text: string) => btoa(String.fromCharCode(...encoder.encode(text))).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
const fromBase64Url = (text: string): string | null => {
	try {
		const binary = atob(text.replaceAll('-', '+').replaceAll('_', '/'));
		return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(binary, (char) => char.charCodeAt(0)));
	} catch { return null; }
};

/** An item's id: its key here (`raindrop:123`), so it stays the same across syncs. */
export const itemId = (key: string) => `itm_${toBase64Url(key)}`;
export function itemKey(id: string): string | null {
	if (!/^itm_[A-Za-z0-9_-]{4,800}$/.test(id)) return null;
	const key = fromBase64Url(id.slice(4));
	return key && /^[a-z]{2,20}:.+/.test(key) ? key : null;
}
const collectionId = (source: string, place: string) => `col_${toBase64Url(`${source}\u0000${place}`)}`;
const connectionId = (source: string) => `conn_${source}`;

// ——— Shapes

export interface ApiItem {
	id: string; object: 'item'; source: string; source_id: string; kind: string; title: string; url: string; open_url: string | null;
	site: string | null; author: string | null; image: string | null; saved_at: string | null; tags: string[]; collections: string[];
	private: boolean; highlight_count: number; text_length: number; excerpt: string | null;
}
export interface ApiHighlight { id: string; object: 'highlight'; text: string; note: string | null; created: string | null; tags: string[] }
export interface ApiItemFull extends ApiItem {
	summary: string | null; published: string | null; updated: string | null; links: string[];
	text: string; text_from: 'source' | 'page' | null; text_offset: number; text_next_offset: number | null;
	highlights: ApiHighlight[];
}
export interface ApiCollection { id: string; object: 'collection'; source: string; name: string; item_count: number }
export interface ApiConnection {
	id: string; object: 'connection'; source: string; name: string; status: 'active' | 'needs_sign_in' | 'not_linked';
	syncing: boolean; item_count: number; private_item_count: number; highlight_count: number; newest_saved_at: string | null; last_synced_at: string | null;
}
export interface ApiList<T> { object: 'list'; data: T[]; has_more: boolean; next_cursor: string | null; total: number | null }

export function item(hit: SourceHit): ApiItem {
	return {
		id: itemId(hit.key), object: 'item', source: hit.source, source_id: hit.id, kind: hit.kind, title: hit.title, url: hit.url, open_url: hit.openUrl ?? null,
		site: hit.site ?? null, author: hit.author ?? null, image: hit.image ?? null, saved_at: hit.saved ?? hit.date ?? null, tags: hit.tags, collections: hit.places,
		private: hit.private, highlight_count: hit.highlights, text_length: hit.length, excerpt: hit.excerpt ?? null
	};
}

export function itemFull(document: StoredDocument): ApiItemFull {
	const next = document.from + document.text.length;
	return {
		...item(document), summary: document.summary ?? null, published: document.published ?? null, updated: document.updated ?? null, links: document.links,
		text: document.text, text_from: document.textFrom ?? null, text_offset: document.from, text_next_offset: next < document.length ? next : null,
		highlights: document.allHighlights.map((highlight) => ({
			id: `hl_${toBase64Url(`${document.key}\u0000${highlight.id}`)}`, object: 'highlight', text: highlight.text, note: highlight.note ?? null, created: highlight.created ?? null, tags: highlight.tags ?? []
		}))
	};
}

// ——— Privacy

/** Whether a token may see this save. */
export const visible = (grant: TokenGrant, hit: Pick<SourceHit, 'private' | 'source'> & { id?: string }) =>
	hit.private
		? grant.privateSources.includes(hit.source) || (hit.source === 'apps' && !!grant.appTag && !!hit.id?.startsWith(`${grant.appTag}~`))
		: !grant.publicSources || grant.publicSources.includes(hit.source);
/** Whether a token may see anything at all from this source. */
const opens = (grant: TokenGrant, source: string) => grant.privateSources.includes(source) || !grant.publicSources || grant.publicSources.includes(source);
const publicOpen = (grant: TokenGrant, source: string) => !grant.publicSources || grant.publicSources.includes(source);
/**
 * The store is asked as the owner (the token is theirs, so tags and collections show), with private
 * saves narrowed in SQL to the consented sources (`privateFrom`). Reads that can't narrow in SQL
 * (one item, likeness) are filtered with `visible` as well.
 */
const AS_OWNER = true;

// ——— Parameters

const SOURCE = /^[a-z]{2,20}$/;
const DATE = /^\d{4}-\d{2}-\d{2}(T[\d:.]+Z?)?$/;

function text(params: URLSearchParams, name: string, max = 200): string | undefined {
	const value = params.get(name)?.trim();
	if (!value) return undefined;
	if (value.length > max) throw new ApiError(400, 'invalid_request_error', 'parameter_invalid', `\`${name}\` is longer than ${max} characters.`, name);
	return value;
}
function limitOf(params: URLSearchParams, fallback = 20, most = 100): number {
	const given = params.get('limit');
	if (given === null) return fallback;
	const limit = Number(given);
	if (!Number.isInteger(limit) || limit < 1 || limit > most) throw new ApiError(400, 'invalid_request_error', 'parameter_invalid', `\`limit\` must be a whole number from 1 to ${most}.`, 'limit');
	return limit;
}
function offsetOf(params: URLSearchParams): number {
	const cursor = params.get('cursor');
	if (!cursor) return 0;
	const offset = Number(fromBase64Url(cursor)?.replace(/^o:/, ''));
	if (!Number.isInteger(offset) || offset < 0) throw new ApiError(400, 'invalid_request_error', 'parameter_invalid', '`cursor` isn’t one this API gave out.', 'cursor');
	return offset;
}
const cursorAt = (offset: number) => toBase64Url(`o:${offset}`);
function sourceOf(params: URLSearchParams): string | undefined {
	const source = text(params, 'source', 20);
	if (source && !SOURCE.test(source)) throw new ApiError(400, 'invalid_request_error', 'parameter_invalid', '`source` should be a source id such as `arena` or `raindrop`.', 'source');
	return source;
}
function dateOf(params: URLSearchParams, name: string): string | undefined {
	const value = text(params, name, 30);
	if (value && !DATE.test(value)) throw new ApiError(400, 'invalid_request_error', 'parameter_invalid', `\`${name}\` should be a date, like 2026-12-01.`, name);
	return value;
}

// ——— Reads

/** `GET /v1/items`: saves, newest first, or best match first with `q`. */
export async function listItems(backend: SourceBackend, grant: TokenGrant, params: URLSearchParams): Promise<ApiList<ApiItem>> {
	const limit = limitOf(params), offset = offsetOf(params);
	const highlighted = params.get('has_highlights');
	const result = await backend.search({
		owner: AS_OWNER, privateFrom: grant.privateSources, publicFrom: grant.publicSources ?? undefined, ownApp: grant.appTag ?? undefined, query: text(params, 'q'), source: sourceOf(params), kind: text(params, 'kind', 40), place: text(params, 'collection'), tag: text(params, 'tag', 100),
		since: dateOf(params, 'saved_after'), until: dateOf(params, 'saved_before'), highlighted: highlighted === 'true' ? true : undefined, limit, offset
	});
	const data = result.hits.filter((hit) => visible(grant, hit)).map(item);
	const more = offset + result.hits.length < result.total;
	return { object: 'list', data, has_more: more, next_cursor: more ? cursorAt(offset + result.hits.length) : null, total: result.total };
}

/** `GET /v1/items/:id`: one save whole, its text `text_limit` characters at a time from `text_offset`. */
export async function retrieveItem(backend: SourceBackend, grant: TokenGrant, id: string, params = new URLSearchParams()): Promise<ApiItemFull> {
	const key = itemKey(id);
	const missing = new ApiError(404, 'not_found_error', 'resource_missing', `No item ${id.slice(0, 80)}.`, 'id');
	if (!key) throw missing;
	const from = Number(params.get('text_offset') ?? 0), limit = Number(params.get('text_limit') ?? 20000);
	if (!Number.isInteger(from) || from < 0) throw new ApiError(400, 'invalid_request_error', 'parameter_invalid', '`text_offset` must be 0 or more.', 'text_offset');
	if (!Number.isInteger(limit) || limit < 1 || limit > 100000) throw new ApiError(400, 'invalid_request_error', 'parameter_invalid', '`text_limit` must be from 1 to 100000.', 'text_limit');
	const document = await backend.get(key, { owner: AS_OWNER, from, limit });
	if (!document || document.key !== key || !visible(grant, document)) throw missing;
	return itemFull(document);
}

/** `GET /v1/search`: by words (`mode=words`, the default) or by meaning (`mode=meaning`, needs likeness turned on). */
export async function search(backend: SourceBackend, grant: TokenGrant, params: URLSearchParams): Promise<ApiList<ApiItem & { score?: number }>> {
	const query = text(params, 'q');
	if (!query) throw new ApiError(400, 'invalid_request_error', 'parameter_missing', '`q` is required: the words to search for.', 'q');
	const mode = params.get('mode') ?? 'words';
	if (mode === 'words') return listItems(backend, grant, params);
	if (mode !== 'meaning') throw new ApiError(400, 'invalid_request_error', 'parameter_invalid', '`mode` is `words` or `meaning`.', 'mode');
	const hits = await backend.similar({ owner: AS_OWNER, query, source: sourceOf(params), limit: limitOf(params, 12, 50) });
	return { object: 'list', data: hits.filter((hit) => visible(grant, hit)).map((hit) => ({ ...item(hit), ...(hit.score !== undefined ? { score: hit.score } : {}) })), has_more: false, next_cursor: null, total: null };
}

/** `GET /v1/items/:id/similar`: saves like this one. */
export async function similarTo(backend: SourceBackend, grant: TokenGrant, id: string, params: URLSearchParams): Promise<ApiList<ApiItem & { score?: number }>> {
	const found = await retrieveItem(backend, grant, id, new URLSearchParams({ text_limit: '1' }));
	const key = itemKey(found.id)!;
	const hits = await backend.similar({ owner: AS_OWNER, like: key, source: sourceOf(params), limit: limitOf(params, 12, 50) });
	return { object: 'list', data: hits.filter((hit) => hit.key !== key && visible(grant, hit)).map((hit) => ({ ...item(hit), ...(hit.score !== undefined ? { score: hit.score } : {}) })), has_more: false, next_cursor: null, total: null };
}

/** `GET /v1/collections`: channels, collections, shelves and folders, with how many saves this token can see in each. */
export async function listCollections(backend: SourceBackend, grant: TokenGrant, params: URLSearchParams): Promise<ApiList<ApiCollection>> {
	const source = sourceOf(params);
	const places = [...(await backend.places({ owner: false, publicOnly: true, source }))].filter((place) => publicOpen(grant, place.source));
	for (const allowed of grant.privateSources) {
		if (source && source !== allowed) continue;
		// Counted again as the owner, for this source alone: its private places replace its public counts.
		const own = await backend.places({ owner: true, source: allowed });
		for (let i = places.length - 1; i >= 0; i--) if (places[i].source === allowed) places.splice(i, 1);
		places.push(...own);
	}
	places.sort((a, b) => b.count - a.count || a.place.localeCompare(b.place));
	const data = places.map((place): ApiCollection => ({ id: collectionId(place.source, place.place), object: 'collection', source: place.source, name: place.place, item_count: place.count }));
	return { object: 'list', data, has_more: false, next_cursor: null, total: data.length };
}

/** `GET /v1/connections`: what is linked, whether it's working, and how much each holds. */
export async function listConnections(backend: SourceBackend, grant: TokenGrant): Promise<ApiList<ApiConnection>> {
	const statuses: SourceStatus[] = await backend.status();
	const data = statuses.filter((status) => (status.linked || status.documents > 0) && opens(grant, status.source)).map((status): ApiConnection => ({
		id: connectionId(status.source), object: 'connection', source: status.source, name: sourceInfo(status.source)?.name ?? status.name,
		status: !status.linked ? 'not_linked' : status.configured ? 'active' : 'needs_sign_in', syncing: status.syncing,
		// Counts of private saves are themselves a little private: shown only with consent for that source.
		item_count: (publicOpen(grant, status.source) ? status.documents - status.private : 0) + (grant.privateSources.includes(status.source) ? status.private : 0),
		private_item_count: grant.privateSources.includes(status.source) ? status.private : 0,
		highlight_count: status.private === 0 || grant.privateSources.includes(status.source) ? status.highlights : 0, newest_saved_at: status.newest ?? null, last_synced_at: status.synced ?? null
	}));
	return { object: 'list', data, has_more: false, next_cursor: null, total: data.length };
}
