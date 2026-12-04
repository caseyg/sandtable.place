/**
 * Readwise: the one source that reads private data, with the access token the person pasted.
 * Every document in the Reader locations they chose (inbox, later, shortlist, archive) with its
 * whole text and metadata, the highlights made in them, and what they highlighted elsewhere
 * (Kindle and the like, from the Readwise export), narrowed by their tags and dates. Reader's feed
 * is left out: it is what they subscribe to, not what they saved.
 *
 * A pass walks a list of sub-passes, a page a step. Reader's list answers "changed after" for
 * each, so after the first pass a sync is a handful of requests. Reader does not say what was
 * deleted, so a document deleted there stays here.
 */
import { inScope, type SourceCount, type SourceScope } from '../../../source-links';
import { flat, getJson, host, iso, linksIn, plainText, webUrl } from './http';
import type { LooseHighlight, SourceDocument, SourcePlugin, SourceRecord, SourceSurvey, SyncStep } from '../types';

const API = 'https://readwise.io/api';
/** Reader's shelves by the API's names, and the names its interface uses. */
const SHELVES: [string, string][] = [['new', 'Inbox'], ['later', 'Later'], ['shortlist', 'Shortlist'], ['archive', 'Archive']];
/** After the shelves: highlights made in Reader, then the export of everything highlighted elsewhere. */
const PASSES = [...SHELVES.map(([location]) => `shelf:${location}`), 'highlights', 'export'];
/**
 * Documents a page. Each carries its whole HTML, and the Worker's memory (128 MB, much of it taken by the
 * site's own code) is shared with whatever else the page needs, so pages are kept small.
 */
const PAGE = 20;
/** After a step that never finished: fewer at a time, and their words taken without building each page's document. */
const CAUTIOUS_PAGE = 5;
/** HTML longer than this is never parsed whole: a document that size can take more memory than the Worker has. */
const PARSE_LIMIT = 150_000;

interface Cursor { pass: number; page?: string; seen?: number }
/** The pass of everything changed since the last one, on every shelf at once (see `sync`). */
const CHANGES = -1;
const HIGHLIGHTS = PASSES.indexOf('highlights');
const EXPORT = PASSES.indexOf('export');
const LABELS = [...SHELVES.map(([, name]) => name), 'Highlights', 'Highlights from elsewhere'];
/** What each pass is called in a person's choice of places: a Reader location, or `highlights` for both highlight passes. */
const PASS_PLACE = [...SHELVES.map(([location]) => location), 'highlights', 'highlights'];
export const READWISE_PLACES = [...SHELVES.map(([id, name]) => ({ id, name })), { id: 'highlights', name: 'Highlights' }];

export interface ReaderRecord {
	id: string; url?: string; source_url?: string | null; title?: string | null; author?: string | null; source?: string | null; category?: string; location?: string | null;
	tags?: Record<string, { name?: string } | null> | null; site_name?: string | null; word_count?: number | null; reading_time?: string | null; created_at?: string; updated_at?: string;
	published_date?: string | number | null; summary?: string | null; image_url?: string | null; content?: string | null; html_content?: string | null; notes?: string | null;
	parent_id?: string | null; reading_progress?: number | null; saved_at?: string; last_moved_at?: string | null; first_opened_at?: string | null; last_opened_at?: string | null;
}

interface ExportHighlight { id: number; is_deleted?: boolean; text?: string; note?: string | null; highlighted_at?: string | null; created_at?: string | null; tags?: { name?: string }[] | null }
interface ExportBook {
	user_book_id: number; is_deleted?: boolean; title?: string | null; readable_title?: string | null; author?: string | null; source?: string | null; cover_image_url?: string | null;
	unique_url?: string | null; summary?: string | null; book_tags?: { name?: string }[] | null; category?: string | null; document_note?: string | null; readwise_url?: string | null;
	source_url?: string | null; asin?: string | null; highlights?: ExportHighlight[] | null;
}

const tagNames = (tags: ReaderRecord['tags']) => Object.entries(tags ?? {}).map(([key, tag]) => tag?.name || key).filter(Boolean);

/** A Reader document in the shared shape. `markdown` turns its HTML into the text that is kept. */
export function readerDocument(record: ReaderRecord, markdown: (html: string, base: string) => string): SourceDocument {
	const open = record.url || `https://read.readwise.io/read/${record.id}`;
	const url = webUrl(record.source_url) ?? open;
	const shelf = SHELVES.find(([location]) => location === record.location)?.[1];
	const text = record.html_content ? markdown(record.html_content, url) : flat(record.content);
	const published = typeof record.published_date === 'number' ? new Date(record.published_date).toISOString().slice(0, 10) : flat(record.published_date) || undefined;
	return {
		source: 'readwise', id: record.id, kind: flat(record.category) || 'article', title: flat(record.title) || host(url) || 'Untitled', url, ...(open !== url ? { openUrl: open } : {}),
		...(text ? { text, links: linksIn(text) } : {}), ...(flat(record.summary) ? { summary: flat(record.summary) } : {}), ...(flat(record.author) ? { author: flat(record.author) } : {}),
		site: flat(record.site_name) || host(url), ...(webUrl(record.image_url) ? { image: webUrl(record.image_url) } : {}), tags: tagNames(record.tags), places: shelf ? [shelf] : [],
		created: iso(record.saved_at ?? record.created_at), updated: iso(record.updated_at), ...(published ? { published } : {}), private: true,
		...(flat(record.notes) ? { note: flat(record.notes) } : {}), ref: `readwise:document:${record.id}`,
		extra: {
			...(typeof record.word_count === 'number' ? { words: record.word_count } : {}), ...(typeof record.reading_progress === 'number' ? { progress: Math.round(record.reading_progress * 100) / 100 } : {}),
			...(flat(record.reading_time) ? { readingTime: flat(record.reading_time) } : {}), ...(flat(record.source) ? { savedWith: flat(record.source) } : {}),
			...(iso(record.last_opened_at) ? { opened: iso(record.last_opened_at)! } : {})
		}
	};
}

const bookId = (id: number) => `book:${id}`;

/** Something highlighted outside Reader (a Kindle book, a podcast), from the export. Its highlights travel separately, since the export sends only the changed ones. */
export function exportDocument(book: ExportBook): SourceDocument {
	const open = webUrl(book.readwise_url) ?? `https://readwise.io/bookreview/${book.user_book_id}`;
	const url = webUrl(book.source_url) ?? webUrl(book.unique_url) ?? open;
	const made = (book.highlights ?? []).map((highlight) => iso(highlight.highlighted_at ?? highlight.created_at)).filter((time): time is string => !!time).sort();
	return {
		source: 'readwise', id: bookId(book.user_book_id), kind: flat(book.category).replace(/s$/, '') || 'book', title: flat(book.readable_title) || flat(book.title) || 'Untitled', url,
		...(open !== url ? { openUrl: open } : {}), ...(flat(book.summary) ? { summary: flat(book.summary) } : {}), ...(flat(book.author) ? { author: flat(book.author).replace(/^By\s+/i, '') } : {}),
		...(webUrl(book.cover_image_url) ? { image: webUrl(book.cover_image_url) } : {}), tags: (book.book_tags ?? []).map((tag) => flat(tag.name)).filter(Boolean), places: ['Highlights'],
		...(made.length ? { created: made[0], updated: made[made.length - 1] } : {}), private: true, ...(flat(book.document_note) ? { note: flat(book.document_note) } : {}),
		ref: `readwise:book:${book.user_book_id}`, extra: { ...(flat(book.source) ? { savedWith: flat(book.source) } : {}), ...(flat(book.asin) ? { asin: flat(book.asin) } : {}) }
	};
}

/**
 * Whether Readwise takes a token, asked before it is saved: true or false when Readwise answers, null when it
 * can't be reached (then the token is saved, and the survey says later whether it works).
 */
export async function readwiseTakes(token: string, fetcher: typeof fetch = fetch): Promise<boolean | null> {
	try {
		const response = await fetcher(`${API}/v2/auth/`, { headers: { authorization: `Token ${token}` }, signal: AbortSignal.timeout(6000) });
		if (response.status === 204 || response.ok) return true;
		if (response.status === 401 || response.status === 403) return false;
		return null;
	} catch {
		return null;
	}
}

export const readwise: SourcePlugin = {
	id: 'readwise',
	name: 'Readwise and Reader',
	icon: '📖',
	configured: (link) => !!link?.token,
	async survey(context): Promise<SourceSurvey> {
		const headers = { authorization: `Token ${context.link?.token ?? ''}` };
		try {
			const counts = await Promise.all(SHELVES.map(async ([location]) => (await getJson<{ count?: number }>(context, 'Readwise', `${API}/v3/list/?location=${location}&limit=1`, headers)).count ?? 0));
			const books = (await getJson<{ count?: number }>(context, 'Readwise', `${API}/v2/books/?page_size=1`, headers)).count ?? 0;
			const tags = await getJson<{ results?: { name?: string; key?: string }[] }>(context, 'Readwise', `${API}/v3/tags/`, headers).catch(() => ({ results: [] }));
			const items = counts.reduce((sum, count) => sum + count, 0) + books;
			return {
				items, pictures: Math.round(items * 0.6), places: [...SHELVES.map(([id, name], i) => ({ id, name, count: counts[i] })), { id: 'highlights', name: 'Highlights', count: books }],
				tags: (tags.results ?? []).map((tag) => ({ name: flat(tag.name ?? tag.key) })).filter((tag) => tag.name)
			};
		} catch (error) {
			return { items: 0, pictures: 0, problem: String(error).includes('401') ? 'Readwise didn’t accept that token.' : 'Readwise couldn’t be reached.' };
		}
	},
	async count(context, scope): Promise<SourceCount | null> {
		if (!scope.from) return null;
		const headers = { authorization: `Token ${context.link?.token ?? ''}` };
		const wanted = (place: string) => !scope.places?.length || scope.places.includes(place);
		// Changed since the start: everything saved since, and a little that was only changed since, so an upper bound.
		const shelves = await Promise.all(SHELVES.filter(([location]) => wanted(location)).map(async ([location]) =>
			(await getJson<{ count?: number }>(context, 'Readwise', `${API}/v3/list/?location=${location}&limit=1&updatedAfter=${encodeURIComponent(scope.from!)}`, headers)).count ?? 0));
		const books = wanted('highlights') ? (await getJson<{ count?: number }>(context, 'Readwise', `${API}/v2/books/?page_size=1&updated__gt=${encodeURIComponent(scope.from)}`, headers)).count ?? 0 : 0;
		const items = shelves.reduce((sum, one) => sum + one, 0) + books;
		return { items, pictures: Math.round(items * 0.6), approximate: true };
	},
	async sync(context, state): Promise<SyncStep> {
		const headers = { authorization: `Token ${context.link?.token ?? ''}` };
		const scope = context.link?.scope ?? {};
		const wanted = (pass: number) => !scope.places?.length || scope.places.includes(PASS_PLACE[pass]);
		const first = PASSES.findIndex((_, pass) => wanted(pass));
		if (first < 0) return { documents: [], done: true };
		const fits = (document: SourceDocument) => inScope({ ...scope, places: undefined }, document);
		// After the first pass, what changed in Reader comes in one list across every shelf (with its highlights), then
		// the export: two requests when nothing is new, where the shelves one by one take six. Reader allows 20 lists a
		// minute, so this is what lets live mode ask every few seconds.
		const cursor = (state.cursor as Cursor | undefined) ?? (state.since ? { pass: CHANGES } : { pass: first });
		if (cursor.pass === CHANGES) {
			const params = new URLSearchParams({ limit: String(!state.cautious ? PAGE : (state.tries ?? 1) > 1 ? 1 : CAUTIOUS_PAGE), withHtmlContent: 'true', updatedAfter: state.since ?? '' });
			if (cursor.page) params.set('pageCursor', cursor.page);
			const data = await getJson<{ results?: ReaderRecord[]; nextPageCursor?: string | null }>(context, 'Readwise', `${API}/v3/list/?${params}`, headers);
			const records = data.results ?? [];
			const shelf = (record: ReaderRecord) => SHELVES.findIndex(([location]) => location === record.location);
			const documents = records
				.filter((record) => !record.parent_id && shelf(record) >= 0 && wanted(shelf(record)))
				.map((record) => ({ document: readerDocument(record, (html, base) => (state.cautious || html.length > PARSE_LIMIT ? plainText(html) : context.markdown(html, base))), raw: record }))
				.filter(({ document }) => fits(document));
			const highlights = !wanted(HIGHLIGHTS) ? [] : records.filter((record) => record.parent_id && record.category === 'highlight' && flat(record.content)).map((record): LooseHighlight => ({
				id: record.id, parent: record.parent_id!, text: String(record.content).trim(), ...(flat(record.notes) ? { note: flat(record.notes) } : {}),
				created: iso(record.created_at), tags: tagNames(record.tags), raw: record
			}));
			const seen = (cursor.seen ?? 0) + records.length;
			const progress = { label: 'Changes', part: 0, parts: 2, done: seen };
			if (data.nextPageCursor) return { documents, highlights, cursor: { pass: CHANGES, page: data.nextPageCursor, seen }, done: false, progress };
			return wanted(EXPORT) ? { documents, highlights, cursor: { pass: EXPORT }, done: false, progress } : { documents, highlights, done: true };
		}
		const pass = PASSES[cursor.pass];
		const following = PASSES.findIndex((_, i) => i > cursor.pass && wanted(i));
		const next = (page: string | null | undefined, got = 0, total?: number | null): Pick<SyncStep, 'cursor' | 'done' | 'progress'> => {
			const seen = (cursor.seen ?? 0) + got;
			const progress = { label: LABELS[cursor.pass], part: cursor.pass, parts: PASSES.length, done: seen, ...(typeof total === 'number' ? { total: Math.max(total, seen) } : {}) };
			return page ? { cursor: { pass: cursor.pass, page, seen }, done: false, progress } : following >= 0 ? { cursor: { pass: following }, done: false, progress: { ...progress, total: seen } } : { done: true };
		};
		// Nothing saved before the chosen start fits, and nothing saved since it can have been changed before it: so ask for no more.
		const after = [state.since, scope.from].filter((one): one is string => !!one).sort().at(-1);

		if (pass === 'export') {
			const params = new URLSearchParams();
			if (after) params.set('updatedAfter', after);
			if (cursor.page) params.set('pageCursor', cursor.page);
			const data = await getJson<{ count?: number | null; results?: ExportBook[]; nextPageCursor?: string | number | null }>(context, 'Readwise', `${API}/v2/export/?${params}`, headers);
			// Whatever was highlighted in Reader is already here as a Reader document with its highlights.
			const books = (data.results ?? []).filter((book) => book.source !== 'reader');
			const documents: SourceRecord[] = [], highlights: LooseHighlight[] = [], removed: string[] = [], removedHighlights: string[] = [];
			for (const book of books) {
				if (book.is_deleted) { removed.push(bookId(book.user_book_id)); continue; }
				const document = exportDocument(book);
				if (!fits(document)) continue;
				documents.push({ document, raw: book });
				for (const highlight of book.highlights ?? []) {
					if (highlight.is_deleted || !flat(highlight.text)) { removedHighlights.push(`v2:${highlight.id}`); continue; }
					highlights.push({
						id: `v2:${highlight.id}`, parent: bookId(book.user_book_id), text: String(highlight.text).trim(), ...(flat(highlight.note) ? { note: flat(highlight.note) } : {}),
						created: iso(highlight.highlighted_at ?? highlight.created_at), tags: (highlight.tags ?? []).map((tag) => flat(tag.name)).filter(Boolean)
					});
				}
			}
			return { documents, highlights, removed, removedHighlights, ...next(data.nextPageCursor ? String(data.nextPageCursor) : null, (data.results ?? []).length, data.count) };
		}

		const params = new URLSearchParams({ limit: String(!state.cautious ? PAGE : (state.tries ?? 1) > 1 ? 1 : CAUTIOUS_PAGE) });
		if (pass === 'highlights') params.set('category', 'highlight');
		else { params.set('location', pass.slice('shelf:'.length)); params.set('withHtmlContent', 'true'); }
		if (after) params.set('updatedAfter', after);
		if (cursor.page) params.set('pageCursor', cursor.page);
		const data = await getJson<{ count?: number | null; results?: ReaderRecord[]; nextPageCursor?: string | null }>(context, 'Readwise', `${API}/v3/list/?${params}`, headers);
		const records = data.results ?? [];
		if (pass === 'highlights') {
			const highlights = records.filter((record) => record.parent_id && flat(record.content)).map((record): LooseHighlight => ({
				id: record.id, parent: record.parent_id!, text: String(record.content).trim(), ...(flat(record.notes) ? { note: flat(record.notes) } : {}),
				created: iso(record.created_at), tags: tagNames(record.tags), raw: record
			}));
			return { documents: [], highlights, ...next(data.nextPageCursor, records.length, data.count) };
		}
		const documents = records.filter((record) => !record.parent_id).map((record) => ({ document: readerDocument(record, (html, base) => (state.cautious || html.length > PARSE_LIMIT ? plainText(html) : context.markdown(html, base))), raw: record })).filter(({ document }) => fits(document));
		return { documents, ...next(data.nextPageCursor, records.length, data.count) };
	}
};

export { READWISE_EVENTS } from '../../../readwise-hook';

/**
 * What one webhook delivery brings, narrowed by the person's choice exactly as a sync would be. A Reader event
 * carries the document as Reader's list gives it (without its HTML; the sync that follows fills that in), or a
 * highlight made in Reader. A Readwise highlight names only the book it was made in, by an id Reader's highlights
 * don't share, so it brings nothing here: the sync it sets off fetches it, with its book.
 */
export function fromHook(payload: unknown, scope: SourceScope, markdown: (html: string, base: string) => string): Pick<SyncStep, 'documents' | 'highlights'> {
	const none = { documents: [], highlights: [] };
	if (!payload || typeof payload !== 'object') return none;
	const record = payload as ReaderRecord & { event_type?: unknown };
	const event = typeof record.event_type === 'string' ? record.event_type : '';
	if (!event.startsWith('reader.') || typeof record.id !== 'string' || !record.id) return none;
	const wanted = (place: string) => !scope.places?.length || scope.places.includes(place);
	if (record.parent_id) {
		if (record.category !== 'highlight' || !flat(record.content) || !wanted('highlights')) return none;
		return { documents: [], highlights: [{ id: record.id, parent: record.parent_id, text: String(record.content).trim(), ...(flat(record.notes) ? { note: flat(record.notes) } : {}), created: iso(record.created_at), tags: tagNames(record.tags) }] };
	}
	// The feed, and anything without a shelf (deleted), is left out, as the sync leaves it.
	if (!SHELVES.some(([location]) => location === record.location) || !wanted(String(record.location))) return none;
	const { secret: _secret, event_type: _event, ...raw } = record as ReaderRecord & { secret?: unknown; event_type?: unknown };
	const document = readerDocument(raw, markdown);
	return inScope({ ...scope, places: undefined }, document) ? { documents: [{ document, raw }], highlights: [] } : none;
}
