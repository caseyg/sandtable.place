/**
 * The site's own copy of what Casey keeps elsewhere, as one SQLite database with full-text search
 * (FTS5). It runs inside the `SourceStore` Durable Object (`store.ts`); tests and the chat replay
 * give it `bun:sqlite` instead, so the SQL here is the SQL that runs.
 *
 * Privacy is decided here, once: every read takes `owner`, and without it only documents whose
 * plugin marked them public come back. Callers must pass `owner: true` only for the signed-in
 * owner (`ownerSources` in `access.ts`).
 */
import type { ProgressFacts } from '../../live-progress';
import { isBareTweetTitle, isTweetUrl, tweetAuthor, tweetWords } from '../../post-words';
import { documentKey, type LooseHighlight, type SourceDocument, type SourceHighlight, type SyncState } from './types';
import { VectorMemory } from './vector-memory';
import { PASSAGE_CHARS, PASSAGES_FROM } from './passages';

/** What a vector is of: a document's words, its picture, or one passage of its words. */
export type VectorKind = 'text' | 'image' | 'passage';

/** The little of a SQLite connection this needs. */
export interface Sql {
	all<T = Record<string, unknown>>(query: string, ...params: unknown[]): T[];
}

/** The longest text kept for one document: SQLite in a Durable Object takes 2 MB a row. */
export const TEXT_LIMIT = 900_000;
/** The most words kept from one picture. */
export const IMAGE_TEXT_LIMIT = 8000;
/** Ends the model's name on a reading made the current way (words and description asked for apart); any other is read again. */
export const READ_MARK = '#3';
/** As much of a picture's description as is kept. */
const IMAGE_ABOUT_LIMIT = 600;

/**
 * What two addresses of one picture share: the address without its query, and without the size a
 * site adds to a resized copy's name (WordPress's `-1080x675` and `-scaled`, `@2x`). Only where
 * the path names a picture file; else there is nothing to match copies by.
 */
/** Why a picture couldn't be fetched, as a kind: the host's name taken out, so the same trouble on two hosts counts together. */
export function failureKind(why: string): string {
	const said = why.replace(/https?:\/\/\S+/g, '(address)').replace(/\.$/, '');
	const answered = /answered (\d{3})/.exec(said);
	if (answered) return `Answered ${answered[1]}`;
	const sent = / sent (.+) rather than a picture/.exec(said);
	if (sent) return /html/.test(sent[1]) ? 'A web page, not a picture' : `Sent ${sent[1]}`;
	return said.slice(0, 60) || 'Unknown';
}

export function pictureKey(url: string): string | undefined {
	const cut = url.search(/[?#]/), base = cut < 0 ? url : url.slice(0, cut);
	const file = /^(.*?)((?:-\d{2,5}x\d{2,5}|-scaled|@[23]x)*)\.(jpe?g|png|gif|webp|avif|bmp|tiff?)$/i.exec(base);
	return file ? `${file[1]}.${file[3].toLowerCase().replace('jpeg', 'jpg')}` : undefined;
}
/** Words of its own a link needs before its page is worth reading for more. */
const THIN = 80;
/** Set once posts on X have been put back among the pages to read (`migrate`). */
const TWEETS_REREAD = 'reread:tweets:1';
/** A link with few words of its own whose page hasn't been read yet (`?` is `THIN`). */
const THIN_WHERE = "filled_at IS NULL AND words < ? AND kind NOT IN ('channel', 'image', 'text', 'book', 'highlight') AND url LIKE 'http%'";
/** Keys as a JSON list for `json_each`, or null for no filter. */
const keysJson = (keys?: string[]) => (keys ? JSON.stringify(keys) : null);

export interface SearchOptions {
	/** True only for the signed-in owner; otherwise private documents are left out. */
	owner: boolean;
	/**
	 * With `owner`: private documents only from these sources (a Sandpile token's consent). Absent,
	 * the owner sees every private document.
	 */
	privateFrom?: string[];
	/** With `owner` and `privateFrom`: public documents only from these sources. Absent, from every source. */
	publicFrom?: string[];
	/** With `privateFrom`: an app's own saves too (source `apps`, ids starting with this tag). */
	ownApp?: string;
	query?: string;
	/** One source, or several. */
	source?: string | string[];
	kind?: string;
	/** A channel, collection or shelf, by its title. */
	place?: string;
	tag?: string;
	/** ISO dates bounding when it was saved. */
	since?: string;
	until?: string;
	/** Only documents Casey highlighted. */
	highlighted?: boolean;
	limit?: number;
	offset?: number;
}

/** A document as a search answers it: enough to show and to decide whether to read it. */
export interface SourceHit {
	key: string;
	source: string;
	id: string;
	kind: string;
	title: string;
	url: string;
	openUrl?: string;
	/** YYYY-MM-DD it was saved. */
	date?: string;
	/** ISO time it was saved, for lists in order of time. */
	saved?: string;
	site?: string;
	author?: string;
	/** The words around the match, or the summary when browsing. */
	excerpt?: string;
	/** One passage of the document, found on its own by likeness (`passages.ts`): its key is then the passage's. */
	passage?: { doc: string; text: string };
	image?: string;
	tags: string[];
	places: string[];
	private: boolean;
	ref?: string;
	highlights: number;
	/** Characters of text kept, so a reader knows whether there is more than the excerpt. */
	length: number;
}

export interface SearchResult {
	hits: SourceHit[];
	/** How many match in all. */
	total: number;
	/** Whether every word was required (`all`) or the search fell back to any of them (`any`). */
	matched?: 'all' | 'any';
}

export interface StoredDocument extends SourceHit {
	summary?: string;
	updated?: string;
	published?: string;
	extra: Record<string, string | number | boolean>;
	links: string[];
	/** The part of the text asked for. */
	text: string;
	from: number;
	/** Where the text came from: the service itself, or the page it links to. */
	textFrom?: 'source' | 'page';
	allHighlights: SourceHighlight[];
}

/** A likeness vector as kept: when it was made, how many numbers it has, and the first few (or all of them, for a download). */
export interface StoredLikeness { made: boolean; model?: string; failed?: boolean; at?: string; dimensions: number; first?: number[]; numbers?: number[] }

/** Everything kept for one document (`SourceIndex.record`). */
export interface StoredRecord {
	key: string; source: string; id: string; kind: string; title: string; url: string; openUrl?: string; summary?: string; author?: string; site?: string; image?: string;
	tags: string[]; places: string[]; created?: string; updated?: string; published?: string; private: boolean; ref?: string; extra: Record<string, unknown>; links: string[];
	/** The whole text kept, and where it came from: the service itself, or the page it links to. */
	text: string; textFrom?: 'source' | 'page'; characters: number; words: number;
	highlights: SourceHighlight[];
	/** What was read in its picture. */
	picture?: { words: string; about: string; model: string | null; at: string };
	/** The site's own copy of its picture, or why there is none. */
	pictureFile?: { kept: true; hash: string; type: string; bytes: number; at: string } | { kept: false; why?: string; at: string };
	likeness: { words?: StoredLikeness; picture?: StoredLikeness };
	indexed: { words: boolean; picture: boolean };
	/** When the sync last saw it, and when the page it links to was read. */
	copied: string; pageRead?: string;
}

/** What is kept for a document, in brief, for a list of them. */
export interface StoredBrief { textFrom?: 'source' | 'page'; likeness: boolean; pictureLikeness: boolean; pictureKept: boolean; pictureRead: boolean }

export interface SourceStats { source: string; documents: number; private: number; highlights: number; withText: number; embedded: number; newest?: string; synced?: string }

interface Row {
	rowid: number; key: string; source: string; id: string; kind: string; title: string; url: string; open_url: string | null; summary: string | null;
	author: string | null; site: string | null; image: string | null; tags: string; places: string; created: string | null; updated: string | null;
	published: string | null; private: number; ref: string | null; extra: string; links: string; own_highlights: string; length: number; text_from: string | null;
	highlight_count: number; snip?: string | null;
}

const fold = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
/** Whether a snippet is only the title again (a search that matched the title is shown its own title back). */
const sameWords = (title: string, snip: string) => { const words = fold(snip); return !words || fold(title).includes(words); };
const json = <T>(value: string | null | undefined, fallback: T): T => { try { return value ? (JSON.parse(value) as T) : fallback; } catch { return fallback; } };
const words = (text: string) => (text.match(/\S+/g) ?? []).length;

/** The words of a query as FTS5 terms, each quoted so nothing a person types is read as syntax. */
export function ftsTerms(query: string): string[] {
	return [...new Set((query.toLowerCase().normalize('NFKC').match(/[\p{L}\p{N}]+/gu) ?? []).filter((word) => word.length > 1 || /\p{N}/u.test(word)))].slice(0, 12).map((word) => `"${word}"`);
}

/** Memory for passages' vectors, beside the documents' own 40 MB: about 250,000 passages at `PASSAGE_DIMS`. */
const PASSAGE_BYTES = 32_000_000;
/** Numbers of a passage's vector compared in memory. */
const PASSAGE_DIMS = 128;
/** Questions whose vectors are kept (`asked`): a few hundred kilobytes at most. */
const ASKED_KEPT = 400;
/** Vectors compared at a time in `nearest`: a few megabytes. */
const VECTOR_PAGE = 4000;
/** A stored vector as numbers. Copied, since a blob needn't start where four-byte numbers can. */
const floats = (blob: ArrayBuffer | Uint8Array) => { const bytes = blob instanceof Uint8Array ? blob : new Uint8Array(blob); return new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)); };

export class SourceIndex {
	constructor(private readonly sql: Sql) {}

	/** Every vector in memory (`vector-memory.ts`), read in full the first time something near is asked for. */
	private readonly memory = new VectorMemory();
	/** Passages' vectors, apart: there are many more of them, so they are compared at a shorter length, and only they go to the database when there are too many. */
	private readonly passageMemory = new VectorMemory(PASSAGE_BYTES, PASSAGE_DIMS);
	private remembered = false;
	private memoryOf(what: string): VectorMemory { return what === 'passage' ? this.passageMemory : this.memory; }
	/** Forgets what is held in memory, to be read again: for when the database was emptied from outside. */
	forgetMemory(): void { this.memory.clear(); this.passageMemory.clear(); this.remembered = false; }
	/** How many vectors are held in memory; -1 when there are too many to hold. */
	heldVectors(): number { return this.memory.tooMany ? -1 : this.memory.count; }
	/** How many passages' vectors are held in memory; -1 when there are too many to hold. */
	heldPassages(): number { return this.passageMemory.tooMany ? -1 : this.passageMemory.count; }

	/** Creates the tables. Safe to call on every start. */
	migrate(): void {
		this.sql.all(`CREATE TABLE IF NOT EXISTS docs (
			rowid INTEGER PRIMARY KEY, key TEXT NOT NULL UNIQUE, source TEXT NOT NULL, id TEXT NOT NULL, kind TEXT NOT NULL, title TEXT NOT NULL, url TEXT NOT NULL,
			open_url TEXT, summary TEXT, author TEXT, site TEXT, image TEXT, tags TEXT NOT NULL DEFAULT '[]', places TEXT NOT NULL DEFAULT '[]',
			created TEXT, updated TEXT, published TEXT, private INTEGER NOT NULL DEFAULT 1, ref TEXT, extra TEXT NOT NULL DEFAULT '{}', links TEXT NOT NULL DEFAULT '[]',
			own_highlights TEXT NOT NULL DEFAULT '[]', length INTEGER NOT NULL DEFAULT 0, words INTEGER NOT NULL DEFAULT 0, text_from TEXT, filled_at TEXT,
			embedded TEXT, image_embedded TEXT, hash TEXT, highlight_count INTEGER NOT NULL DEFAULT 0, synced_at TEXT NOT NULL)`);
		this.sql.all('CREATE INDEX IF NOT EXISTS docs_source_created ON docs (source, created DESC)');
		this.sql.all('CREATE INDEX IF NOT EXISTS docs_url ON docs (url)');
		this.sql.all('CREATE TABLE IF NOT EXISTS highlights (key TEXT PRIMARY KEY, source TEXT NOT NULL, id TEXT NOT NULL, parent TEXT NOT NULL, text TEXT NOT NULL, note TEXT, created TEXT, tags TEXT NOT NULL DEFAULT \'[]\')');
		this.sql.all('CREATE INDEX IF NOT EXISTS highlights_parent ON highlights (source, parent)');
		this.sql.all("CREATE VIRTUAL TABLE IF NOT EXISTS docs_fts USING fts5(title, body, highlights, meta, tokenize = 'porter unicode61 remove_diacritics 2')");
		this.sql.all('CREATE TABLE IF NOT EXISTS state (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
		// One vector for a document's words and one for its picture, as little-endian 32-bit floats of unit length.
		this.sql.all('CREATE TABLE IF NOT EXISTS vectors (key TEXT NOT NULL, what TEXT NOT NULL, v BLOB NOT NULL, PRIMARY KEY (key, what))');
		// The vectors of what was asked about (a sticky's words, a picture set down), by a hash of the model and what was asked: asked again, no model is needed.
		this.sql.all('CREATE TABLE IF NOT EXISTS asked (hash TEXT PRIMARY KEY, v BLOB NOT NULL, at INTEGER NOT NULL)');
		// The passages of long pages and the highlights in them (`passages.ts`), each found on its own: its vector is kept as `what` 'passage' under the passage's key.
		this.sql.all('CREATE TABLE IF NOT EXISTS passages (key TEXT PRIMARY KEY, doc TEXT NOT NULL, n INTEGER NOT NULL, text TEXT NOT NULL)');
		this.sql.all('CREATE INDEX IF NOT EXISTS passages_doc ON passages (doc, n)');
		// When the passages were embedded: the stamp of the words' own vector they go with, so words that change are cut up again.
		if (!this.sql.all<{ name: string }>('PRAGMA table_info(docs)').some((column) => column.name === 'passaged')) this.sql.all('ALTER TABLE docs ADD COLUMN passaged TEXT');
		// The words read out of a picture, by the picture's address: read once, kept, and searched with the documents that show it.
		this.sql.all('CREATE TABLE IF NOT EXISTS image_text (url TEXT PRIMARY KEY, text TEXT NOT NULL, model TEXT, at TEXT NOT NULL)');
		// What a picture shows, in a sentence or two. NULL marks a picture read before descriptions were asked for, which is read again.
		if (!this.sql.all<{ name: string }>('PRAGMA table_info(image_text)').some((column) => column.name === 'about')) this.sql.all('ALTER TABLE image_text ADD COLUMN about TEXT');
		// What a picture's address shares with its resized copies (`pictureKey`), so one reading serves them all.
		if (!this.sql.all<{ name: string }>('PRAGMA table_info(image_text)').some((column) => column.name === 'same')) this.sql.all('ALTER TABLE image_text ADD COLUMN same TEXT');
		this.sql.all('CREATE INDEX IF NOT EXISTS image_text_same ON image_text (same)');
		// The site's own copy of each picture (`pictures.ts`): the address it was saved from, and the file kept for it, named by its contents.
		this.sql.all('CREATE TABLE IF NOT EXISTS pictures (url TEXT PRIMARY KEY, hash TEXT, type TEXT, bytes INTEGER, at TEXT NOT NULL, tries INTEGER NOT NULL DEFAULT 0, why TEXT)');
		this.sql.all('CREATE INDEX IF NOT EXISTS pictures_hash ON pictures (hash)');
		// A picture that couldn't be fetched is looked for once more (`recover.ts`): when that was, and the address found in its place.
		const pictureColumns = this.sql.all<{ name: string }>('PRAGMA table_info(pictures)').map((column) => column.name);
		if (!pictureColumns.includes('sought')) this.sql.all('ALTER TABLE pictures ADD COLUMN sought TEXT');
		if (!pictureColumns.includes('instead')) this.sql.all('ALTER TABLE pictures ADD COLUMN instead TEXT');
		this.sql.all('CREATE INDEX IF NOT EXISTS docs_image ON docs (image)');
		// Posts on X whose pages were read before their words were looked for (`page.ts`) are read once more.
		if (!this.state<boolean>(TWEETS_REREAD)) {
			this.sql.all(`UPDATE docs SET filled_at = NULL, words = 0 WHERE (text_from IS NULL OR text_from = 'page') AND (url LIKE '%twitter.com/%/status%' OR url LIKE '%x.com/%/status%')`);
			this.setState(TWEETS_REREAD, true);
		}
	}

	// ------------------------------------------------------------ writing

	/** Every highlight of one document: those it carries itself, then those that arrived on their own, oldest first. */
	private highlightsOf(source: string, id: string, own: SourceHighlight[]): SourceHighlight[] {
		const loose = this.sql.all<{ id: string; text: string; note: string | null; created: string | null; tags: string }>('SELECT id, text, note, created, tags FROM highlights WHERE source = ? AND parent = ? ORDER BY created, key', source, id)
			.map((row) => ({ id: row.id, text: row.text, ...(row.note ? { note: row.note } : {}), ...(row.created ? { created: row.created } : {}), tags: json<string[]>(row.tags, []) }));
		const seen = new Set(own.map((highlight) => highlight.id));
		return [...own, ...loose.filter((highlight) => !seen.has(highlight.id))];
	}

	private highlightText(highlights: SourceHighlight[]): string {
		return highlights.map((highlight) => (highlight.note ? `${highlight.text}\n(${highlight.note})` : highlight.text)).join('\n\n');
	}

	/**
	 * Adds or replaces documents. A document that comes without text keeps the text already held
	 * (a page read to fill in a thin link isn't thrown away by the next sync).
	 */
	upsert(documents: (SourceDocument & { keepPlaces?: boolean })[], now = new Date().toISOString()): { added: number; changed: number } {
		let added = 0, changed = 0;
		for (const given of documents) {
			const key = documentKey(given.source, given.id);
			const kept = given.keepPlaces ? this.sql.all<{ places: string }>('SELECT places FROM docs WHERE key = ?', key)[0] : undefined;
			const document = kept ? { ...given, places: json<string[]>(kept.places, []) } : given;
			const text = (document.text ?? '').slice(0, TEXT_LIMIT);
			const own = document.highlights ?? [];
			const highlights = this.highlightsOf(document.source, document.id, own);
			const hash = `${document.title}\n${document.summary ?? ''}\n${text.length}:${text.slice(0, 2000)}`;
			const existing = this.sql.all<{ rowid: number; hash: string | null; text_from: string | null; image: string | null }>('SELECT rowid, hash, text_from, image FROM docs WHERE key = ?', key)[0];
			// A picture found on the page stays when the source itself has none.
			// A picture found again at another address (`movePicture`) stays there, whatever the source still names.
			const image = (document.image ? this.movedPicture(document.image) ?? document.image : undefined) ?? (existing?.text_from === 'page' ? existing.image : null) ?? null;
			// The words in its picture, when they have been read, are searched with the rest.
			const meta = [document.author, document.site, document.summary, document.note, document.tags.join(' '), document.places.join(' '), document.url, image ? this.imageText(image) : ''].filter(Boolean).join('\n');
			const fields = [
				document.kind, document.title, document.url, document.openUrl ?? null, document.summary ?? null, document.author ?? null, document.site ?? null, image,
				JSON.stringify(document.tags), JSON.stringify(document.places), document.created ?? null, document.updated ?? null, document.published ?? null, document.private ? 1 : 0,
				document.ref ?? null, JSON.stringify({ ...document.extra, ...(document.note ? { note: document.note } : {}) }), JSON.stringify(document.links ?? []), JSON.stringify(own), highlights.length, now
			];
			const columns = 'kind = ?, title = ?, url = ?, open_url = ?, summary = ?, author = ?, site = ?, image = ?, tags = ?, places = ?, created = ?, updated = ?, published = ?, private = ?, ref = ?, extra = ?, links = ?, own_highlights = ?, highlight_count = ?, synced_at = ?';
			if (existing) {
				this.sql.all(`UPDATE docs SET ${columns} WHERE rowid = ?`, ...fields, existing.rowid);
				// Text from the source replaces what is held; a source with none leaves a page's text alone.
				if (text || existing.text_from !== 'page') {
					if (hash !== existing.hash) { changed++; this.sql.all('UPDATE docs SET hash = ?, embedded = NULL WHERE rowid = ?', hash, existing.rowid); }
					this.sql.all('UPDATE docs SET length = ?, words = ?, text_from = ? WHERE rowid = ?', text.length, words(text), text ? 'source' : null, existing.rowid);
					this.sql.all('UPDATE docs_fts SET title = ?, body = ?, highlights = ?, meta = ? WHERE rowid = ?', document.title, text, this.highlightText(highlights), meta, existing.rowid);
				} else {
					this.sql.all('UPDATE docs_fts SET title = ?, highlights = ?, meta = ? WHERE rowid = ?', document.title, this.highlightText(highlights), meta, existing.rowid);
				}
				if (image !== existing.image) this.sql.all('UPDATE docs SET image_embedded = NULL WHERE rowid = ?', existing.rowid);
			} else {
				added++;
				const [{ rowid }] = this.sql.all<{ rowid: number }>(
					`INSERT INTO docs (key, source, id, kind, title, url, open_url, summary, author, site, image, tags, places, created, updated, published, private, ref, extra, links, own_highlights, highlight_count, synced_at, length, words, text_from, hash)
					 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING rowid`,
					key, document.source, document.id, ...fields, text.length, words(text), text ? 'source' : null, hash
				);
				this.sql.all('INSERT INTO docs_fts (rowid, title, body, highlights, meta) VALUES (?, ?, ?, ?, ?)', rowid, document.title, text, this.highlightText(highlights), meta);
			}
		}
		return { added, changed };
	}

	/** Highlights that came apart from their documents. One whose document isn't here yet waits for it. */
	upsertHighlights(highlights: LooseHighlight[], source: string): void {
		const parents = new Set<string>();
		for (const highlight of highlights) {
			if (!highlight.text.trim()) continue;
			this.sql.all('INSERT OR REPLACE INTO highlights (key, source, id, parent, text, note, created, tags) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
				documentKey(source, highlight.id), source, highlight.id, highlight.parent, highlight.text, highlight.note ?? null, highlight.created ?? null, JSON.stringify(highlight.tags ?? []));
			parents.add(highlight.parent);
		}
		for (const parent of parents) this.reindexHighlights(source, parent);
	}

	private reindexHighlights(source: string, id: string): void {
		const row = this.sql.all<{ rowid: number; own_highlights: string }>('SELECT rowid, own_highlights FROM docs WHERE key = ?', documentKey(source, id))[0];
		if (!row) return;
		const highlights = this.highlightsOf(source, id, json<SourceHighlight[]>(row.own_highlights, []));
		this.sql.all('UPDATE docs SET highlight_count = ?, embedded = NULL WHERE rowid = ?', highlights.length, row.rowid);
		this.sql.all('UPDATE docs_fts SET highlights = ? WHERE rowid = ?', this.highlightText(highlights), row.rowid);
	}

	/** Takes documents (and their highlights) out, by id at one source. Returns the keys that were there. */
	remove(source: string, ids: string[]): string[] {
		const gone: string[] = [];
		for (const id of ids) {
			const row = this.sql.all<{ rowid: number }>('SELECT rowid FROM docs WHERE key = ?', documentKey(source, id))[0];
			this.sql.all('DELETE FROM highlights WHERE source = ? AND (parent = ? OR id = ?)', source, id, id);
			if (!row) continue;
			this.sql.all('DELETE FROM docs_fts WHERE rowid = ?', row.rowid);
			this.sql.all('DELETE FROM docs WHERE rowid = ?', row.rowid);
			this.sql.all('DELETE FROM vectors WHERE key = ?', documentKey(source, id));
			this.memory.remove(documentKey(source, id));
			this.dropPassages(documentKey(source, id));
			gone.push(documentKey(source, id));
		}
		return gone;
	}

	removeHighlights(source: string, ids: string[]): void {
		const parents = new Set<string>();
		for (const id of ids) {
			const row = this.sql.all<{ parent: string }>('SELECT parent FROM highlights WHERE key = ?', documentKey(source, id))[0];
			if (!row) continue;
			this.sql.all('DELETE FROM highlights WHERE key = ?', documentKey(source, id));
			parents.add(row.parent);
		}
		for (const parent of parents) this.reindexHighlights(source, parent);
	}

	/** Makes `ids` the documents of one place: they gain it, and any other document of the source loses it. */
	setPlace(source: string, place: string, ids: string[]): void {
		const wanted = new Set(ids.map((id) => documentKey(source, id)));
		const holding = this.sql.all<{ rowid: number; key: string; places: string }>('SELECT d.rowid, d.key, d.places FROM docs d, json_each(d.places) WHERE d.source = ? AND json_each.value = ?', source, place);
		for (const row of holding) {
			if (wanted.has(row.key)) { wanted.delete(row.key); continue; }
			this.writePlaces(row.rowid, json<string[]>(row.places, []).filter((one) => one !== place));
		}
		for (const key of wanted) {
			const row = this.sql.all<{ rowid: number; places: string }>('SELECT rowid, places FROM docs WHERE key = ?', key)[0];
			if (row) this.writePlaces(row.rowid, [...json<string[]>(row.places, []), place]);
		}
	}

	private writePlaces(rowid: number, places: string[]): void {
		this.sql.all('UPDATE docs SET places = ? WHERE rowid = ?', JSON.stringify(places), rowid);
		const row = this.sql.all<{ author: string | null; site: string | null; summary: string | null; tags: string; url: string; extra: string }>('SELECT author, site, summary, tags, url, extra FROM docs WHERE rowid = ?', rowid)[0];
		const meta = [row.author, row.site, row.summary, json<{ note?: string }>(row.extra, {}).note, json<string[]>(row.tags, []).join(' '), places.join(' '), row.url].filter(Boolean).join('\n');
		this.sql.all('UPDATE docs_fts SET meta = ? WHERE rowid = ?', meta, rowid);
	}

	/** Takes out everything from one source: unlinking it. Returns how many documents went. */
	removeSource(source: string): number {
		const ids = this.sql.all<{ id: string }>('SELECT id FROM docs WHERE source = ?', source).map((row) => row.id);
		this.sql.all('DELETE FROM highlights WHERE source = ?', source);
		this.sql.all(`DELETE FROM state WHERE key = ?`, `sync:${source}`);
		return this.remove(source, ids).length;
	}

	/** What a source holds, in brief: for taking out what no longer fits a person's choice. */
	/** The ids of a source's private documents. */
	privateIds(source: string): string[] {
		return this.sql.all<{ id: string }>('SELECT id FROM docs WHERE source = ? AND private = 1', source).map((row) => row.id);
	}

	briefs(source: string): { id: string; created?: string; tags: string[]; places: string[] }[] {
		return this.sql.all<{ id: string; created: string | null; tags: string; places: string }>('SELECT id, created, tags, places FROM docs WHERE source = ?', source)
			.map((row) => ({ id: row.id, ...(row.created ? { created: row.created } : {}), tags: json<string[]>(row.tags, []), places: json<string[]>(row.places, []) }));
	}

	/**
	 * One document whole, as it is kept: every field, its whole text, its highlights, the picture's
	 * words and description, whether the picture has a file kept here, and its likeness vectors
	 * (described, or with `numbers` the numbers themselves). For the person's own download and the
	 * page where they look through what is kept.
	 */
	private record(row: Row & { embedded: string | null; image_embedded: string | null; synced_at: string; filled_at: string | null; words: number }, numbers: boolean): StoredRecord {
		const [{ body }] = this.sql.all<{ body: string }>('SELECT body FROM docs_fts WHERE rowid = ?', row.rowid);
		const read = row.image ? this.sql.all<{ text: string; about: string | null; model: string | null; at: string }>('SELECT text, about, model, at FROM image_text WHERE url = ?', row.image)[0] : undefined;
		const file = row.image ? this.sql.all<{ hash: string | null; type: string | null; bytes: number | null; at: string; why: string | null }>('SELECT hash, type, bytes, at, why FROM pictures WHERE url = ?', row.image)[0] : undefined;
		const vector = (what: 'text' | 'image', made: string | null): StoredLikeness | undefined => {
			if (!made) return undefined;
			if (made === 'failed') return { made: false, failed: true, dimensions: 0 };
			const values = this.vectorOf(row.key, what);
			if (!values) return { made: false, dimensions: 0 };
			return { made: true, at: made, dimensions: values.length, ...(numbers ? { numbers: Array.from(values, (value) => Math.round(value * 1e6) / 1e6) } : { first: Array.from(values.slice(0, 6), (value) => Math.round(value * 1e4) / 1e4) }) };
		};
		const words = vector('text', row.embedded), look = vector('image', row.image_embedded);
		return {
			key: row.key, source: row.source, id: row.id, kind: row.kind, title: row.title, url: row.url, ...(row.open_url ? { openUrl: row.open_url } : {}), ...(row.summary ? { summary: row.summary } : {}),
			...(row.author ? { author: row.author } : {}), ...(row.site ? { site: row.site } : {}), ...(row.image ? { image: row.image } : {}),
			tags: json<string[]>(row.tags, []), places: json<string[]>(row.places, []), ...(row.created ? { created: row.created } : {}), ...(row.updated ? { updated: row.updated } : {}),
			...(row.published ? { published: row.published } : {}), private: !!row.private, ...(row.ref ? { ref: row.ref } : {}), extra: json(row.extra, {}), links: json<string[]>(row.links, []), text: body,
			...(row.text_from ? { textFrom: row.text_from as 'source' | 'page' } : {}), characters: row.length, words: row.words,
			highlights: this.highlightsOf(row.source, row.id, json<SourceHighlight[]>(row.own_highlights, [])),
			...(read && read.model !== 'failed' ? { picture: { words: read.text, about: read.about ?? '', model: read.model, at: read.at } } : {}),
			...(file ? { pictureFile: file.hash ? { kept: true, hash: file.hash, type: file.type ?? '', bytes: file.bytes ?? 0, at: file.at } : { kept: false, ...(file.why ? { why: file.why } : {}), at: file.at } } : {}),
			likeness: { ...(words ? { words } : {}), ...(look ? { picture: look } : {}) },
			indexed: { words: !!row.embedded && row.embedded !== 'failed', picture: !!row.image_embedded && row.image_embedded !== 'failed' },
			copied: row.synced_at, ...(row.filled_at ? { pageRead: row.filled_at } : {})
		};
	}

	/**
	 * Everything kept, a page at a time in the order it was first stored, for the person's own
	 * download: each document whole (`record`). `source` keeps to one source; `numbers` includes
	 * each likeness vector's numbers.
	 */
	exportPage(after: number, limit = 50, options: { source?: string; numbers?: boolean } = {}): { next: number | null; documents: StoredRecord[] } {
		const rows = this.sql.all<Row & { embedded: string | null; image_embedded: string | null; synced_at: string; filled_at: string | null; words: number }>(
			'SELECT rowid, * FROM docs WHERE rowid > ? AND (? IS NULL OR source = ?) ORDER BY rowid LIMIT ?', after, options.source ?? null, options.source ?? null, limit
		);
		return { next: rows.length === limit ? rows[rows.length - 1].rowid : null, documents: rows.map((row) => this.record(row, options.numbers === true)) };
	}

	/** One document whole by its key, for its owner's page about it (`record`). */
	stored(key: string): StoredRecord | null {
		const row = this.sql.all<Row & { embedded: string | null; image_embedded: string | null; synced_at: string; filled_at: string | null; words: number }>('SELECT rowid, * FROM docs WHERE key = ?', key)[0];
		return row ? this.record(row, false) : null;
	}

	/**
	 * A page of documents to look through, newest first (or best matches, with words), each with
	 * what is kept for it in brief: where its text came from, whether its picture has a file here
	 * and has been read, and whether it has likeness.
	 */
	browse(options: { source?: string; query?: string; limit?: number; offset?: number }): { total: number; items: (SourceHit & StoredBrief)[] } {
		const result = this.search({ owner: true, source: options.source, query: options.query, limit: options.limit ?? 40, offset: options.offset });
		const keys = result.hits.map((hit) => hit.key);
		if (!keys.length) return { total: result.total, items: [] };
		const facts = new Map(this.sql.all<{ key: string; text_from: string | null; embedded: string | null; image_embedded: string | null; kept: string | null; read: number }>(
			`SELECT d.key, d.text_from, d.embedded, d.image_embedded, p.hash AS kept, (t.url IS NOT NULL AND t.model IS NOT 'failed') AS read
			 FROM docs d LEFT JOIN pictures p ON p.url = d.image LEFT JOIN image_text t ON t.url = d.image WHERE d.key IN (SELECT value FROM json_each(?))`, JSON.stringify(keys)
		).map((row) => [row.key, row]));
		return {
			total: result.total,
			items: result.hits.map((hit) => {
				const row = facts.get(hit.key);
				return {
					...hit, ...(row?.text_from ? { textFrom: row.text_from as 'source' | 'page' } : {}), likeness: !!row?.embedded && row.embedded !== 'failed',
					pictureLikeness: !!row?.image_embedded && row.image_embedded !== 'failed', pictureKept: !!row?.kept, pictureRead: !!row?.read
				};
			})
		};
	}

	/** The keys of what was saved since a time (by when it was saved at its source), newest first: what live mode fills in first. */
	savedSince(since: string, limit: number): string[] {
		return this.sql.all<{ key: string }>('SELECT key FROM docs WHERE created >= ? ORDER BY created DESC LIMIT ?', since, limit).map((row) => row.key);
	}

	/**
	 * How far each of these documents has got (`$lib/live-progress`): whether its source is still making
	 * it, whether its picture has a file here or was tried, whether its page is still to be read, and
	 * whether its words and its picture have likeness. Documents not here are left out.
	 */
	progressFacts(keys: string[]): (ProgressFacts & { key: string })[] {
		if (!keys.length) return [];
		return this.sql.all<{ key: string; extra: string; image: string | null; tried: number; kept: number; unread: number; embedded: string | null; image_embedded: string | null }>(
			`SELECT d.key, d.extra, d.image, (p.url IS NOT NULL) AS tried, (p.hash IS NOT NULL) AS kept, (d.filled_at IS NULL AND d.words < ? AND d.kind NOT IN ('channel', 'image', 'text', 'book', 'highlight') AND d.url LIKE 'http%') AS unread, d.embedded, d.image_embedded
			 FROM docs d LEFT JOIN pictures p ON p.url = d.image WHERE d.key IN (SELECT value FROM json_each(?))`, THIN, JSON.stringify(keys.slice(0, 100))
		).map((row) => ({
			key: row.key, making: json<Record<string, unknown>>(row.extra, {}).making === true, picture: !!row.image && /^https?:/.test(row.image), pictureTried: !!row.tried, pictureKept: !!row.kept,
			unread: !!row.unread, wordsEmbedded: row.embedded !== null, pictureEmbedded: row.image_embedded !== null
		}));
	}

	/** Every picture file kept, by its hash: for the download and for deleting it all. */
	keptHashes(): string[] {
		return this.sql.all<{ hash: string }>('SELECT DISTINCT hash FROM pictures WHERE hash IS NOT NULL').map((row) => row.hash);
	}

	/** After a pass that listed everything: what the source no longer holds. */
	removeUnseen(source: string, before: string): string[] {
		const ids = this.sql.all<{ id: string }>('SELECT id FROM docs WHERE source = ? AND synced_at < ?', source, before).map((row) => row.id);
		return this.remove(source, ids);
	}

	/** Keeps the text of the page a thin link leads to. */
	fill(key: string, page: { text: string; links?: string[]; image?: string } | null, now = new Date().toISOString()): void {
		const row = this.sql.all<{ rowid: number; image: string | null }>('SELECT rowid, image FROM docs WHERE key = ?', key)[0];
		if (!row) return;
		const text = (page?.text ?? '').slice(0, TEXT_LIMIT);
		if (!text) { this.sql.all('UPDATE docs SET filled_at = ? WHERE rowid = ?', now, row.rowid); return; }
		this.sql.all('UPDATE docs SET filled_at = ?, length = ?, words = ?, text_from = ?, embedded = NULL WHERE rowid = ?', now, text.length, words(text), 'page', row.rowid);
		if (page?.links?.length) this.sql.all('UPDATE docs SET links = ? WHERE rowid = ?', JSON.stringify(page.links.slice(0, 300)), row.rowid);
		if (page?.image && !row.image) this.sql.all('UPDATE docs SET image = ?, image_embedded = NULL WHERE rowid = ?', page.image, row.rowid);
		this.sql.all('UPDATE docs_fts SET body = ? WHERE rowid = ?', text, row.rowid);
	}

	/** Links with few words of their own whose page hasn't been read yet, newest first. With `keys`, only among those. */
	thin(limit: number, keys?: string[]): { key: string; url: string; private: boolean }[] {
		return this.sql.all<{ key: string; url: string; private: number }>(
			`SELECT key, url, private FROM docs WHERE ${THIN_WHERE} AND (? IS NULL OR key IN (SELECT value FROM json_each(?))) ORDER BY created DESC LIMIT ?`, THIN, keysJson(keys), keysJson(keys), limit
		).map((row) => ({ ...row, private: !!row.private }));
	}

	// ------------------------------------------------------------ words in pictures

	/**
	 * What was read out of a picture, its words and then what it shows: `undefined` when it hasn't
	 * been read, empty when the model found nothing to say.
	 */
	imageText(url: string): string | undefined {
		const row = this.sql.all<{ text: string; about: string | null }>("SELECT text, about FROM image_text WHERE url = ? AND model IS NOT 'failed'", url)[0];
		return row && [row.text, row.about].filter(Boolean).join('\n');
	}

	/** Whether a picture has been read since descriptions were asked for too. */
	imageDescribed(url: string): boolean {
		return this.sql.all("SELECT 1 AS one FROM image_text WHERE url = ? AND model LIKE '%' || ?", url, READ_MARK).length > 0;
	}

	/** The same picture at another address (`pictureKey`), already read. */
	imageTwin(url: string): { text: string; about: string; model: string | null } | undefined {
		const key = pictureKey(url);
		if (!key) return undefined;
		return this.sql.all<{ text: string; about: string; model: string | null }>("SELECT text, about, model FROM image_text WHERE same = ? AND url != ? AND model LIKE '%' || ? LIMIT 1", key, url, READ_MARK)[0];
	}

	/** Marks a picture that couldn't be read, so a pass over them all doesn't try it again. Asking about it on a table still does. */
	failImageText(url: string, now = new Date().toISOString()): void {
		this.sql.all("INSERT OR IGNORE INTO image_text (url, text, model, at) VALUES (?, '', 'failed', ?)", url, now);
	}

	/** Lets the pictures that couldn't be read be tried again: for when it was the model that failed, not they. */
	forgetFailedPictures(): void {
		this.sql.all("DELETE FROM image_text WHERE model = 'failed'");
	}

	/** Pictures no one has tried to read yet, or read only for their words, newest first. */
	unreadPictures(limit: number): string[] {
		return this.sql.all<{ image: string }>(
			`SELECT d.image, MAX(d.created) AS newest FROM docs d LEFT JOIN image_text t ON t.url = d.image
			 WHERE d.image IS NOT NULL AND d.image != '' AND (t.url IS NULL OR (t.model IS NOT 'failed' AND (t.model IS NULL OR t.model NOT LIKE '%' || ?))) GROUP BY d.image ORDER BY newest DESC LIMIT ?`, READ_MARK, limit
		).map((row) => row.image);
	}

	/** How far reading has got: pictures in all, those read, those with words, those that couldn't be read. */
	pictureCounts(): { total: number; read: number; withWords: number; described: number; failed: number } {
		const [{ total }] = this.sql.all<{ total: number }>("SELECT COUNT(DISTINCT image) AS total FROM docs WHERE image IS NOT NULL AND image != ''");
		const [row] = this.sql.all<{ read: number | null; words: number | null; described: number | null; failed: number | null }>(
			`SELECT SUM(t.model LIKE '%' || ?1) AS read, SUM(t.model LIKE '%' || ?1 AND t.text != '') AS words, SUM(t.model LIKE '%' || ?1 AND t.about != '') AS described, SUM(t.model IS 'failed') AS failed
			 FROM image_text t WHERE t.url IN (SELECT image FROM docs)`, READ_MARK
		);
		return { total, read: row?.read ?? 0, withWords: row?.words ?? 0, described: row?.described ?? 0, failed: row?.failed ?? 0 };
	}

	/** The pictures read most lately, with what was read in them, for the owner to judge the reading by. */
	recentImageText(limit: number): { url: string; text: string; about: string; at: string; failed: boolean; copies: number; kept: boolean }[] {
		// One line a picture: its resized copies share a reading and are only counted.
		return this.sql.all<{ url: string; text: string; about: string | null; at: string; model: string | null; copies: number; kept: number }>('SELECT url, substr(text, 1, 600) AS text, substr(about, 1, 400) AS about, MAX(at) AS at, model, COUNT(*) AS copies, EXISTS (SELECT 1 FROM pictures p WHERE p.url = image_text.url AND p.hash IS NOT NULL) AS kept FROM image_text GROUP BY COALESCE(same, url) ORDER BY MAX(at) DESC, MAX(rowid) DESC LIMIT ?', limit)
			.map(({ model, about, kept, ...row }) => ({ ...row, about: about ?? '', failed: model === 'failed', kept: !!kept }));
	}

	/**
	 * Keeps the words read out of a picture, so it is read once. Documents that show the picture are
	 * found by those words from now on, and their likeness is worked out again with them.
	 */
	setImageText(url: string, text: string, model?: string, now = new Date().toISOString(), about = ''): void {
		const read = text.trim().slice(0, IMAGE_TEXT_LIMIT), shows = about.trim().slice(0, IMAGE_ABOUT_LIMIT);
		const before = this.imageText(url);
		this.sql.all('INSERT OR REPLACE INTO image_text (url, text, about, model, at, same) VALUES (?, ?, ?, ?, ?, ?)', url, read, shows, model === 'failed' ? null : model ?? null, now, pictureKey(url) ?? null);
		const words = [read, shows].filter(Boolean).join('\n');
		if (!words || before === words) return;
		for (const { rowid } of this.sql.all<{ rowid: number }>('SELECT rowid FROM docs WHERE image = ?', url)) {
			const [{ meta }] = this.sql.all<{ meta: string }>('SELECT meta FROM docs_fts WHERE rowid = ?', rowid);
			const kept = before && meta.endsWith(before) ? meta.slice(0, -before.length).trimEnd() : meta;
			this.sql.all('UPDATE docs_fts SET meta = ? WHERE rowid = ?', [kept, words].filter(Boolean).join('\n'), rowid);
			this.sql.all('UPDATE docs SET embedded = NULL WHERE rowid = ?', rowid);
		}
	}

	// ------------------------------------------------------------ kept pictures

	/** The file kept for the picture at an address, if one is. */
	keptPicture(url: string): { hash: string; type: string; bytes: number; at: string } | undefined {
		return this.sql.all<{ hash: string; type: string; bytes: number; at: string }>('SELECT hash, type, bytes, at FROM pictures WHERE url = ? AND hash IS NOT NULL', url)[0];
	}

	/** Whether any save shows the picture at this address: only those are kept. */
	/** Whether every document here that shows this picture is public: only then may its reading or vector be shared. */
	pictureIsPublic(url: string): boolean {
		const [row] = this.sql.all<{ shown: number; hidden: number }>('SELECT count(*) AS shown, sum(private) AS hidden FROM docs WHERE image = ?', url);
		return !!row && row.shown > 0 && !row.hidden;
	}

	showsPicture(url: string): boolean {
		return this.sql.all('SELECT 1 AS one FROM docs WHERE image = ? LIMIT 1', url).length > 0;
	}

	/** Whether a file with these contents is kept already, from whatever address. */
	pictureStored(hash: string): boolean {
		return this.sql.all('SELECT 1 AS one FROM pictures WHERE hash = ? LIMIT 1', hash).length > 0;
	}

	/** Every address a kept file was saved from, and through them (`docs.image`) the saves that show it. */
	pictureAddresses(hash: string): string[] {
		return this.sql.all<{ url: string }>('SELECT url FROM pictures WHERE hash = ? ORDER BY at', hash).map((row) => row.url);
	}

	setKeptPicture(url: string, kept: { hash: string; type: string; bytes: number; at: string }): void {
		this.sql.all('INSERT INTO pictures (url, hash, type, bytes, at, tries, why) VALUES (?1, ?2, ?3, ?4, ?5, 0, NULL) ON CONFLICT (url) DO UPDATE SET hash = ?2, type = ?3, bytes = ?4, at = ?5, tries = 0, why = NULL', url, kept.hash, kept.type, kept.bytes, kept.at);
	}

	/** Records a picture that couldn't be fetched; one kept before stays kept. */
	failKeptPicture(url: string, why: string, now = new Date().toISOString()): void {
		this.sql.all('INSERT INTO pictures (url, at, tries, why) VALUES (?1, ?2, 1, ?3) ON CONFLICT (url) DO UPDATE SET at = ?2, tries = tries + 1, why = ?3 WHERE hash IS NULL', url, now, why.slice(0, 120));
	}

	/** Pictures with no file kept yet, newest saves first: never tried, or last tried before `again` and not yet three times. With `keys`, only those documents' pictures. */
	unkeptPictures(limit: number, again: string, keys?: string[]): string[] {
		return this.sql.all<{ image: string }>(
			`SELECT d.image, MAX(d.created) AS newest FROM docs d LEFT JOIN pictures p ON p.url = d.image
			 WHERE d.image LIKE 'http%' AND (p.url IS NULL OR (p.hash IS NULL AND p.tries < 3 AND p.at < ?)) AND (? IS NULL OR d.key IN (SELECT value FROM json_each(?))) GROUP BY d.image ORDER BY newest DESC LIMIT ?`,
			again, keysJson(keys), keysJson(keys), limit
		).map((row) => row.image);
	}

	/** How far keeping has got: addresses with a file, the files' size counted once each, and addresses that couldn't be fetched. */
	keptCounts(): { kept: number; bytes: number; failed: number } {
		const [row] = this.sql.all<{ kept: number | null; failed: number | null }>('SELECT SUM(hash IS NOT NULL) AS kept, SUM(hash IS NULL) AS failed FROM pictures WHERE url IN (SELECT image FROM docs)');
		const [{ bytes }] = this.sql.all<{ bytes: number | null }>('SELECT SUM(bytes) AS bytes FROM (SELECT MAX(bytes) AS bytes FROM pictures WHERE hash IS NOT NULL GROUP BY hash)');
		return { kept: row?.kept ?? 0, bytes: bytes ?? 0, failed: row?.failed ?? 0 };
	}

	// ------------------------------------------------------------ pictures looked for again

	/** The address a picture was found at after its own stopped answering. */
	movedPicture(url: string): string | undefined {
		return this.sql.all<{ instead: string }>('SELECT instead FROM pictures WHERE url = ? AND instead IS NOT NULL', url)[0]?.instead;
	}

	/** Pictures that couldn't be fetched and haven't been looked for again, newest saves first, each with why and a page that shows it. */
	lostPictures(limit: number): { url: string; why: string; page: string }[] {
		return this.sql.all<{ url: string; why: string | null; page: string | null }>(
			`SELECT p.url, p.why, MAX(d.url) AS page, MAX(d.created) AS newest FROM pictures p JOIN docs d ON d.image = p.url
			 WHERE p.hash IS NULL AND p.sought IS NULL AND COALESCE(p.why, '') != 'Being kept.' GROUP BY p.url ORDER BY newest DESC LIMIT ?`, limit
		).map((row) => ({ url: row.url, why: row.why ?? '', page: row.page ?? '' }));
	}

	/** Whether the picture at an address is known not to be fetchable. */
	lostPicture(url: string): boolean {
		return this.sql.all('SELECT 1 AS one FROM pictures WHERE url = ? AND hash IS NULL', url).length > 0;
	}

	/** Records that a picture was looked for again, so it is only once. */
	soughtPicture(url: string, now = new Date().toISOString()): void {
		this.sql.all('UPDATE pictures SET sought = ? WHERE url = ?', now, url);
	}

	/** A picture answered after all: the saves that show it have it embedded and read again. */
	backPicture(url: string): void {
		this.sql.all("UPDATE docs SET image_embedded = NULL WHERE image = ? AND image_embedded = 'failed'", url);
		this.sql.all("DELETE FROM image_text WHERE url = ? AND model = 'failed'", url);
	}

	/** A picture found at another address: the saves that showed the old one show the new, and the old remembers where it went. */
	movePicture(from: string, to: string, now = new Date().toISOString()): void {
		this.sql.all('UPDATE pictures SET instead = ?, sought = ? WHERE url = ?', to, now, from);
		this.sql.all('UPDATE docs SET image = ?, image_embedded = NULL WHERE image = ?', to, from);
	}

	/**
	 * The pictures that couldn't be fetched, counted by why, by source, by the year they were saved and by host,
	 * and how many came back. For the owner alone: hosts say where Casey reads.
	 */
	pictureFailures(): { total: number; back: number; moved: number; sought: number; why: [string, number][]; sources: [string, number][]; years: [string, number][]; hosts: [string, number, string][] } {
		const rows = this.sql.all<{ url: string; why: string | null; source: string; created: string | null; sought: string | null }>(
			'SELECT p.url, p.why, MIN(d.source) AS source, MAX(d.created) AS created, p.sought FROM pictures p JOIN docs d ON d.image = p.url WHERE p.hash IS NULL GROUP BY p.url'
		);
		const count = (into: Map<string, number>, key: string) => into.set(key, (into.get(key) ?? 0) + 1);
		const why = new Map<string, number>(), sources = new Map<string, number>(), years = new Map<string, number>(), hosts = new Map<string, number>(), hostWhy = new Map<string, Map<string, number>>();
		const top = (from: Map<string, number>, most: number): [string, number][] => [...from].sort((a, b) => b[1] - a[1]).slice(0, most);
		let sought = 0;
		for (const row of rows) {
			const kind = failureKind(row.why ?? '');
			let host = '';
			try { host = new URL(row.url).hostname.replace(/^www\./, ''); } catch { host = '(not an address)'; }
			count(why, kind); count(sources, row.source); count(years, row.created?.slice(0, 4) || 'undated'); count(hosts, host);
			if (!hostWhy.has(host)) hostWhy.set(host, new Map());
			count(hostWhy.get(host)!, kind);
			if (row.sought) sought++;
		}
		const [came] = this.sql.all<{ back: number | null }>('SELECT SUM(hash IS NOT NULL AND sought IS NOT NULL) AS back FROM pictures WHERE url IN (SELECT image FROM docs)');
		const [went] = this.sql.all<{ moved: number }>('SELECT COUNT(*) AS moved FROM pictures WHERE instead IS NOT NULL');
		return {
			total: rows.length, back: came?.back ?? 0, moved: went?.moved ?? 0, sought,
			why: top(why, 12), sources: top(sources, 6), years: [...years].sort((a, b) => b[0].localeCompare(a[0])),
			hosts: top(hosts, 25).map(([host, number]) => [host, number, top(hostWhy.get(host)!, 1)[0][0]])
		};
	}

	// ------------------------------------------------------------ embeddings

	/** Forgets every vector, so all are made again: for when the model that makes them changes (cooperative chosen or not). */
	forgetLikeness(): void {
		this.sql.all('DELETE FROM vectors');
		this.sql.all('DELETE FROM asked');
		this.sql.all('DELETE FROM passages');
		this.sql.all('UPDATE docs SET passaged = NULL');
		this.memory.clear();
		this.passageMemory.clear();
		this.remembered = true;
		this.sql.all("UPDATE docs SET embedded = NULL, image_embedded = CASE WHEN image_embedded = 'failed' THEN 'failed' ELSE NULL END");
	}

	/** How far likeness has got: documents with a vector for their words, and those with a picture that have one for it. */
	vectorCounts(): { text: { total: number; done: number }; images: { total: number; done: number; failed: number } } {
		const [row] = this.sql.all<{ total: number; text: number | null; pictured: number | null; images: number | null; failed: number | null }>(
			`SELECT COUNT(*) AS total, SUM(embedded IS NOT NULL) AS text, SUM(image IS NOT NULL AND image != '') AS pictured,
			 SUM(image IS NOT NULL AND image != '' AND image_embedded IS NOT NULL AND image_embedded != 'failed') AS images,
			 SUM(image IS NOT NULL AND image != '' AND image_embedded IS 'failed') AS failed FROM docs`
		);
		return { text: { total: row?.total ?? 0, done: row?.text ?? 0 }, images: { total: row?.pictured ?? 0, done: row?.images ?? 0, failed: row?.failed ?? 0 } };
	}

	/** Documents whose words (or picture) have no vector yet, newest first. With `keys`, only among those. */
	unembedded(what: 'text' | 'image', limit: number, keys?: string[]): { key: string; title: string; summary: string; text: string; highlights: string; image?: string; seen?: string; private: boolean; source: string; kind: string }[] {
		const where = what === 'text' ? 'd.embedded IS NULL' : "d.image_embedded IS NULL AND d.image IS NOT NULL AND d.image != ''";
		return this.sql.all<{ key: string; title: string; summary: string | null; text: string; highlights: string; image: string | null; seen: string | null; private: number; source: string; kind: string }>(
			`SELECT d.key, d.title, d.summary, substr(f.body, 1, 6000) AS text, substr(f.highlights, 1, 2000) AS highlights, d.image, substr(t.text || CASE WHEN t.about IS NULL OR t.about = '' THEN '' ELSE char(10) || t.about END, 1, 2400) AS seen, d.private, d.source, d.kind
			 FROM docs d JOIN docs_fts f ON f.rowid = d.rowid LEFT JOIN image_text t ON t.url = d.image WHERE ${where} AND (? IS NULL OR d.key IN (SELECT value FROM json_each(?))) ORDER BY d.created DESC LIMIT ?`,
			keysJson(keys), keysJson(keys), limit
		).map((row) => ({ ...row, summary: row.summary ?? '', image: row.image ?? undefined, seen: row.seen || undefined, private: !!row.private }));
	}

	/** Records that a document's words or picture were embedded (or couldn't be: `failed` isn't tried again; `null` leaves it to be tried). */
	embedded(what: 'text' | 'image', keys: string[], value: string | null): void {
		for (const key of keys) this.sql.all(`UPDATE docs SET ${what === 'text' ? 'embedded' : 'image_embedded'} = ? WHERE key = ?`, value, key);
	}

	/** Keeps a vector, scaled to unit length so likeness is a dot product. */
	saveVector(key: string, what: VectorKind, values: ArrayLike<number>): void {
		const vector = Float32Array.from(values);
		let norm = 0;
		for (const value of vector) norm += value * value;
		norm = Math.sqrt(norm) || 1;
		for (let index = 0; index < vector.length; index++) vector[index] /= norm;
		this.sql.all('INSERT OR REPLACE INTO vectors (key, what, v) VALUES (?, ?, ?)', key, what, new Uint8Array(vector.buffer));
		if (this.remembered) this.memoryOf(what).put(key, what, vector);
	}

	/** A question's vector made before, by the hash of the model and words (or picture) it was made from. */
	askedVector(hash: string): Float32Array | undefined {
		const row = this.sql.all<{ v: ArrayBuffer | Uint8Array }>('SELECT v FROM asked WHERE hash = ?', hash)[0];
		if (!row) return undefined;
		this.sql.all('UPDATE asked SET at = ? WHERE hash = ?', Date.now(), hash);
		return floats(row.v);
	}
	/** Keeps a question's vector, so asking the same again needs no model; only the latest `ASKED_KEPT` are kept. */
	keepAsked(hash: string, values: ArrayLike<number>): void {
		this.sql.all('INSERT OR REPLACE INTO asked (hash, v, at) VALUES (?, ?, ?)', hash, new Uint8Array(Float32Array.from(values).buffer), Date.now());
		this.sql.all('DELETE FROM asked WHERE hash NOT IN (SELECT hash FROM asked ORDER BY at DESC LIMIT ?)', ASKED_KEPT);
	}

	/**
	 * Documents whose words have their vector but whose passages don't yet (or are of words since changed):
	 * pages long enough to have passages, and anything with highlights. Newest first.
	 */
	unpassaged(limit: number, keys?: string[]): { key: string; stamp: string; title: string; text: string; highlights: string[]; private: boolean }[] {
		return this.sql.all<{ key: string; stamp: string; title: string; text: string; source: string; id: string; private: number; highlight_count: number }>(
			`SELECT d.key, d.embedded AS stamp, d.title, substr(f.body, 1, ${PASSAGE_CHARS}) AS text, d.source, d.id, d.private, d.highlight_count FROM docs d JOIN docs_fts f ON f.rowid = d.rowid
			 WHERE d.embedded IS NOT NULL AND d.embedded != 'failed' AND (d.passaged IS NULL OR d.passaged != d.embedded) AND (d.length >= ? OR d.highlight_count > 0)
			 AND (? IS NULL OR d.key IN (SELECT value FROM json_each(?))) ORDER BY d.created DESC LIMIT ?`,
			PASSAGES_FROM, keysJson(keys), keysJson(keys), limit
		).map((row) => ({
			key: row.key, stamp: row.stamp, title: row.title, text: row.text ?? '', private: !!row.private,
			highlights: row.highlight_count ? this.sql.all<{ text: string }>('SELECT text FROM highlights WHERE source = ? AND parent = ? ORDER BY created, key', row.source, row.id).map((one) => one.text) : []
		}));
	}
	/** Keeps a document's passages and their vectors in place of those it had, and marks them made with its words' vector `stamp`. */
	keepPassages(doc: string, stamp: string, passages: { text: string; vector: ArrayLike<number> }[]): void {
		this.dropPassages(doc);
		passages.forEach((passage, n) => {
			const key = `${doc}#${n}`;
			this.sql.all('INSERT OR REPLACE INTO passages (key, doc, n, text) VALUES (?, ?, ?, ?)', key, doc, n, passage.text);
			this.saveVector(key, 'passage', passage.vector);
		});
		this.sql.all('UPDATE docs SET passaged = ? WHERE key = ?', stamp, doc);
	}
	/** Passages by key, each with its document's key. */
	passagesByKeys(keys: string[]): Map<string, { doc: string; n: number; text: string }> {
		if (!keys.length) return new Map();
		return new Map(this.sql.all<{ key: string; doc: string; n: number; text: string }>(`SELECT key, doc, n, text FROM passages WHERE key IN (${keys.map(() => '?').join(', ')})`, ...keys).map((row) => [row.key, row]));
	}
	/** How many passages are kept, and how many documents have theirs. */
	passageCounts(): { passages: number; documents: number } {
		const [row] = this.sql.all<{ passages: number; documents: number }>('SELECT COUNT(*) AS passages, COUNT(DISTINCT doc) AS documents FROM passages');
		return row;
	}
	private dropPassages(doc: string): void {
		const keys = this.sql.all<{ key: string }>('SELECT key FROM passages WHERE doc = ?', doc).map((row) => row.key);
		if (!keys.length) return;
		this.sql.all('DELETE FROM passages WHERE doc = ?', doc);
		for (const key of keys) {
			this.sql.all('DELETE FROM vectors WHERE key = ?', key);
			this.passageMemory.remove(key);
		}
	}

	/** Reads every vector into memory, unless there are too many to hold. */
	private remember(): void {
		if (this.remembered) return;
		this.memory.clear();
		this.passageMemory.clear();
		for (let after = 0; ; ) {
			const rows = this.sql.all<{ id: number; key: string; what: string; v: ArrayBuffer | Uint8Array }>(`SELECT rowid AS id, key, what, v FROM vectors WHERE rowid > ? ORDER BY rowid LIMIT ${VECTOR_PAGE}`, after);
			for (const row of rows) this.memoryOf(row.what).put(row.key, row.what, floats(row.v));
			if ((this.memory.tooMany && this.passageMemory.tooMany) || rows.length < VECTOR_PAGE) break;
			after = rows[rows.length - 1].id;
		}
		this.remembered = true;
	}

	vectorOf(key: string, what: VectorKind): Float32Array | undefined {
		const row = this.sql.all<{ v: ArrayBuffer | Uint8Array }>('SELECT v FROM vectors WHERE key = ? AND what = ?', key, what)[0];
		return row ? floats(row.v) : undefined;
	}

	/**
	 * The documents whose vectors lie nearest `query`, nearest first, each once (by its better
	 * vector). Compared one by one, a few thousand rows at a time: every vector at once is more
	 * memory than the object has once there are tens of thousands, and reset it.
	 */
	nearest(query: ArrayLike<number>, options: { what?: VectorKind; not?: string; limit?: number } = {}): { key: string; score: number; what: string }[] {
		let norm = 0;
		for (let index = 0; index < query.length; index++) norm += query[index] * query[index];
		norm = Math.sqrt(norm) || 1;
		const limit = options.limit ?? 20;
		this.remember();
		const memory = this.memoryOf(options.what ?? 'text');
		if (!memory.tooMany) {
			// The nearest by the bytes held in memory, then put in their exact order by the stored numbers.
			const exact = new Map<string, { key: string; score: number; what: string }>();
			// Passages are compared at a shorter length (`PASSAGE_DIMS`): more of them are looked at again with their stored numbers.
			for (const candidate of memory.candidates(query, { what: options.what, not: options.not, count: options.what === 'passage' ? Math.max(limit * 4, 160) : Math.max(limit * 2, 64) })) {
				const vector = this.vectorOf(candidate.key, candidate.what as VectorKind);
				if (!vector || vector.length !== query.length) continue;
				let dot = 0;
				for (let index = 0; index < vector.length; index++) dot += vector[index] * query[index];
				const score = dot / norm, had = exact.get(candidate.key);
				if (!had || score > had.score) exact.set(candidate.key, { key: candidate.key, score, what: candidate.what });
			}
			return [...exact.values()].sort((a, b) => b.score - a.score).slice(0, limit);
		}
		let best = new Map<string, { key: string; score: number; what: string }>();
		for (let after = 0; ; ) {
			const rows = this.sql.all<{ id: number; key: string; what: string; v: ArrayBuffer | Uint8Array }>(`SELECT rowid AS id, key, what, v FROM vectors WHERE rowid > ? AND ${options.what ? 'what = ?' : "what != 'passage'"} ORDER BY rowid LIMIT ${VECTOR_PAGE}`, ...(options.what ? [after, options.what] : [after]));
			for (const row of rows) {
				if (row.key === options.not) continue;
				const vector = floats(row.v);
				if (vector.length !== query.length) continue;
				let dot = 0;
				for (let index = 0; index < vector.length; index++) dot += vector[index] * query[index];
				const score = dot / norm;
				const had = best.get(row.key);
				if (!had || score > had.score) best.set(row.key, { key: row.key, score, what: row.what });
			}
			// Only the nearest are kept between pages.
			if (best.size > limit * 4) best = new Map([...best.values()].sort((a, b) => b.score - a.score).slice(0, limit).map((entry) => [entry.key, entry]));
			if (rows.length < VECTOR_PAGE) break;
			after = rows[rows.length - 1].id;
		}
		return [...best.values()].sort((a, b) => b.score - a.score).slice(0, limit);
	}

	// ------------------------------------------------------------ reading

	private where(options: SearchOptions): { clause: string; params: unknown[] } {
		const clauses: string[] = [], params: unknown[] = [];
		// The one place privacy is applied to reads.
		if (options.owner !== true) clauses.push('d.private = 0');
		else if (options.privateFrom) {
			const among = (list: string[]) => `d.source IN (${list.map(() => '?').join(', ') || "''"})`;
			const publicPart = options.publicFrom ? `(d.private = 0 AND ${among(options.publicFrom)})` : 'd.private = 0';
			const own = options.ownApp ? " OR (d.private = 1 AND d.source = 'apps' AND substr(d.id, 1, ?) = ?)" : '';
			clauses.push(`(${publicPart} OR (d.private = 1 AND ${among(options.privateFrom)})${own})`);
			params.push(...(options.publicFrom ?? []), ...options.privateFrom, ...(options.ownApp ? [options.ownApp.length + 1, `${options.ownApp}~`] : []));
		}
		const sources = (Array.isArray(options.source) ? options.source : options.source ? [options.source] : []).filter(Boolean);
		if (sources.length) { clauses.push(`d.source IN (${sources.map(() => '?').join(', ')})`); params.push(...sources); }
		if (options.kind) { clauses.push('d.kind = ?'); params.push(options.kind.toLowerCase()); }
		// A place or tag can only be asked for by the owner: asked by anyone else, nothing matches.
		if ((options.place || options.tag) && options.owner !== true) clauses.push('0');
		if (options.place) { clauses.push('EXISTS (SELECT 1 FROM json_each(d.places) WHERE lower(json_each.value) = lower(?))'); params.push(options.place); }
		if (options.tag) { clauses.push('EXISTS (SELECT 1 FROM json_each(d.tags) WHERE lower(json_each.value) = lower(?))'); params.push(options.tag); }
		if (options.since) { clauses.push('d.created >= ?'); params.push(options.since); }
		if (options.until) { clauses.push('d.created < ?'); params.push(options.until.length === 10 ? `${options.until}~` : options.until); }
		if (options.highlighted) clauses.push('d.highlight_count > 0');
		return { clause: clauses.length ? clauses.join(' AND ') : '1', params };
	}

	/** A row as a result. Where things are kept and how they are tagged can name private places, so only the owner is told. */
	private hit(row: Row, owner = true): SourceHit {
		const post = this.post(row);
		const excerpt = post?.words ?? (row.snip && !sameWords(row.title, row.snip) ? row.snip : row.summary ?? '').replace(/\s+/g, ' ').trim();
		return {
			key: row.key, source: row.source, id: row.id, kind: row.kind, title: post?.title ?? row.title, url: row.url, ...(row.open_url ? { openUrl: row.open_url } : {}),
			...(row.created ? { date: row.created.slice(0, 10), saved: row.created } : {}), ...(row.site ? { site: row.site } : {}), ...(row.author ? { author: row.author } : {}),
			...(excerpt ? { excerpt } : {}), ...(row.image ? { image: row.image } : {}), tags: owner ? json<string[]>(row.tags, []) : [], places: owner ? json<string[]>(row.places, []) : [],
			private: !!row.private, ...(row.ref ? { ref: row.ref } : {}), highlights: row.highlight_count, length: row.length
		};
	}

	/**
	 * What a post on X says, from the text kept for it or the words read from its picture: its
	 * title only names who wrote it, so a list of them would say the same thing on every line.
	 */
	private post(row: Row): { words?: string; title?: string } | null {
		if (!isTweetUrl(row.url)) return null;
		const body = this.sql.all<{ body: string | null }>('SELECT body FROM docs_fts WHERE rowid = ?', row.rowid)[0]?.body;
		const words = tweetWords(row.summary, body, row.image ? this.imageText(row.image) : undefined);
		// A title that says nothing ("Twitter", or a failed fetch's "(400) https://…") gives way to who wrote it.
		const who = isBareTweetTitle(row.title) ? tweetAuthor(row.summary, body) : null;
		return { ...(words ? { words } : {}), ...(who ? { title: who } : {}) };
	}

	/**
	 * With words: the best matches, by where the words fall (title and highlights count for more
	 * than body text). Every word is required; when nothing has them all, any of them will do.
	 * Without words: what the filters leave, newest first.
	 */
	search(options: SearchOptions): SearchResult {
		const limit = Math.min(Math.max(options.limit ?? 20, 1), 100), offset = Math.max(options.offset ?? 0, 0);
		const { clause, params } = this.where(options);
		const terms = ftsTerms(options.query ?? '');
		if (!terms.length) {
			const [{ total }] = this.sql.all<{ total: number }>(`SELECT count(*) AS total FROM docs d WHERE ${clause}`, ...params);
			const rows = this.sql.all<Row>(`SELECT d.* FROM docs d WHERE ${clause} ORDER BY d.created DESC, d.rowid DESC LIMIT ? OFFSET ?`, ...params, limit, offset);
			return { hits: rows.map((row) => this.hit(row, options.owner === true)), total };
		}
		const run = (match: string) => {
			const [{ total }] = this.sql.all<{ total: number }>(`SELECT count(*) AS total FROM docs_fts JOIN docs d ON d.rowid = docs_fts.rowid WHERE docs_fts MATCH ? AND ${clause}`, match, ...params);
			if (!total) return null;
			const rows = this.sql.all<Row>(
				`SELECT d.*, snippet(docs_fts, -1, '', '', '…', 48) AS snip FROM docs_fts JOIN docs d ON d.rowid = docs_fts.rowid
				 WHERE docs_fts MATCH ? AND ${clause} ORDER BY bm25(docs_fts, 8.0, 1.0, 4.0, 2.0) LIMIT ? OFFSET ?`, match, ...params, limit, offset
			);
			return { hits: rows.map((row) => this.hit(row, options.owner === true)), total };
		};
		const all = run(terms.join(' '));
		if (all) return { ...all, matched: 'all' };
		const any = terms.length > 1 ? run(terms.join(' OR ')) : null;
		return any ? { ...any, matched: 'any' } : { hits: [], total: 0, matched: 'all' };
	}

	/** Several documents by key, in the order asked: for results that come from the vector index. */
	byKeys(keys: string[], owner: boolean): SourceHit[] {
		if (!keys.length) return [];
		const rows = this.sql.all<Row>(`SELECT d.* FROM docs d WHERE d.key IN (${keys.map(() => '?').join(', ')}) AND ${owner === true ? '1' : 'd.private = 0'}`, ...keys);
		const found = new Map(rows.map((row) => [row.key, this.hit(row, owner === true)]));
		return keys.map((key) => found.get(key)).filter((hit) => hit !== undefined);
	}

	/**
	 * One document whole: by its key (`readwise:01abc…`), its id at a source, or its address
	 * (the page's or the service's). Its text comes `limit` characters at a time from `from`.
	 */
	get(wanted: string, options: { owner: boolean; source?: string; from?: number; limit?: number }): StoredDocument | null {
		const asked = wanted.trim();
		const bare = asked.replace(/[#?].*$/, '').replace(/\/+$/, '');
		const row = this.sql.all<Row>(
			`SELECT d.* FROM docs d WHERE (d.key = ? OR (d.id = ? AND (? IS NULL OR d.source = ?)) OR d.url IN (?, ?, ?) OR d.open_url IN (?, ?, ?)) AND ${options.owner === true ? '1' : 'd.private = 0'}
			 ORDER BY (d.key = ?) DESC, d.length DESC LIMIT 1`,
			asked, asked, options.source ?? null, options.source ?? null, asked, bare, `${bare}/`, asked, bare, `${bare}/`, asked
		)[0];
		if (!row) return null;
		const from = Math.max(0, Math.floor(options.from ?? 0)), limit = Math.min(Math.max(options.limit ?? 8000, 1), TEXT_LIMIT);
		// SQLite counts characters from 1.
		const [{ text }] = this.sql.all<{ text: string }>('SELECT substr(body, ?, ?) AS text FROM docs_fts WHERE rowid = ?', from + 1, limit, row.rowid);
		return {
			...this.hit({ ...row, snip: null }, options.owner === true), ...(row.summary ? { summary: row.summary } : {}), ...(row.updated ? { updated: row.updated } : {}), ...(row.published ? { published: row.published } : {}),
			extra: json(row.extra, {}), links: json<string[]>(row.links, []), text, from, ...(row.text_from ? { textFrom: row.text_from as 'source' | 'page' } : {}),
			allHighlights: this.highlightsOf(row.source, row.id, json<SourceHighlight[]>(row.own_highlights, []))
		};
	}

	/** The channels, collections or shelves of a source, with how many documents each holds. */
	places(options: { owner: boolean; source?: string; publicOnly?: boolean }): { source: string; place: string; count: number }[] {
		// Anyone but the owner sees no places, unless asked for those of public saves alone (Sandpile's API, for a token without private consent).
		if (options.owner !== true && options.publicOnly !== true) return [];
		return this.sql.all<{ source: string; place: string; count: number }>(
			`SELECT d.source, json_each.value AS place, count(*) AS count FROM docs d, json_each(d.places) WHERE ${options.owner === true ? '1' : 'd.private = 0'} AND (? IS NULL OR d.source = ?)
			 GROUP BY d.source, json_each.value ORDER BY count DESC LIMIT 500`, options.source ?? null, options.source ?? null
		);
	}

	/**
	 * Which of these addresses are kept somewhere, as the page's address or the service's own (an
	 * Are.na block's): each address found, with the sources and places it is kept in. Addresses are
	 * matched as given, so callers ask for the forms they want matched (`addressForms`).
	 */
	whereAre(addresses: string[]): { address: string; source: string; places: string[]; open?: string }[] {
		if (!addresses.length) return [];
		const wanted = JSON.stringify([...new Set(addresses)].slice(0, 5000));
		return this.sql.all<{ url: string; open_url: string | null; source: string; places: string }>(
			'SELECT url, open_url, source, places FROM docs WHERE url IN (SELECT value FROM json_each(?)) OR open_url IN (SELECT value FROM json_each(?))', wanted, wanted
		).flatMap((row) => {
			const asked = new Set(addresses);
			return [row.url, row.open_url].filter((address): address is string => !!address && asked.has(address)).map((address) => ({ address, source: row.source, places: json<string[]>(row.places, []), ...(row.open_url ? { open: row.open_url } : {}) }));
		});
	}

	/**
	 * Each document's addresses (the page's, and the service's own), newest saved first: what another
	 * person's saves are matched against for Mutual. Pictures set down on tables are left out.
	 */
	addressBook(limit: number): { key: string; url: string; openUrl?: string }[] {
		return this.sql.all<{ key: string; url: string; open_url: string | null }>(
			`SELECT key, url, open_url FROM docs WHERE source != 'uploads' AND (url LIKE 'http%' OR open_url LIKE 'http%') ORDER BY COALESCE(created, synced_at) DESC LIMIT ?`, limit
		).map((row) => ({ key: row.key, url: row.url, ...(row.open_url ? { openUrl: row.open_url } : {}) }));
	}

	/**
	 * Which of these addresses are kept in a public save, never a private one: Mutual tells another
	 * person only what they could have seen of these saves anyway. Matched as given (`addressForms`).
	 */
	publiclyAt(addresses: string[]): string[] {
		if (!addresses.length) return [];
		const asked = new Set(addresses);
		const wanted = JSON.stringify([...asked].slice(0, 5000));
		const found = new Set<string>();
		for (const row of this.sql.all<{ url: string; open_url: string | null }>(
			"SELECT url, open_url FROM docs WHERE private = 0 AND source != 'uploads' AND (url IN (SELECT value FROM json_each(?)) OR open_url IN (SELECT value FROM json_each(?)))", wanted, wanted
		)) for (const address of [row.url, row.open_url]) if (address && asked.has(address)) found.add(address);
		return [...found];
	}

	/**
	 * The pages kept at these addresses (as the page's address or the service's own), with what each
	 * links to, and whether it is a thin link whose page hasn't been read yet (`thin`). Addresses are
	 * matched as given, as `whereAre` matches them.
	 */
	pagesAt(addresses: string[]): { key: string; url: string; openUrl?: string; links: string[]; unread: boolean; private: boolean }[] {
		if (!addresses.length) return [];
		const wanted = JSON.stringify([...new Set(addresses)].slice(0, 5000));
		return this.sql.all<{ key: string; url: string; open_url: string | null; links: string; unread: number; private: number }>(
			`SELECT key, url, open_url, links, private, (filled_at IS NULL AND words < ? AND kind NOT IN ('channel', 'image', 'text', 'book', 'highlight') AND url LIKE 'http%') AS unread
			 FROM docs WHERE url IN (SELECT value FROM json_each(?)) OR open_url IN (SELECT value FROM json_each(?))`, THIN, wanted, wanted
		).map((row) => ({ key: row.key, url: row.url, ...(row.open_url ? { openUrl: row.open_url } : {}), links: json<string[]>(row.links, []), unread: !!row.unread, private: !!row.private }));
	}

	stats(): SourceStats[] {
		const highlights = new Map(this.sql.all<{ source: string; count: number }>('SELECT source, count(*) AS count FROM highlights GROUP BY source').map((row) => [row.source, row.count]));
		return this.sql.all<{ source: string; documents: number; private: number; own: number; withText: number; embedded: number; newest: string | null; synced: string | null }>(
			`SELECT source, count(*) AS documents, sum(private) AS private, sum(json_array_length(own_highlights)) AS own, sum(length > 0) AS withText, sum(embedded IS NOT NULL) AS embedded, max(created) AS newest, max(synced_at) AS synced FROM docs GROUP BY source ORDER BY source`
		).map((row) => ({ source: row.source, documents: row.documents, private: row.private, highlights: row.own + (highlights.get(row.source) ?? 0), withText: row.withText, embedded: row.embedded, ...(row.newest ? { newest: row.newest } : {}), ...(row.synced ? { synced: row.synced } : {}) }));
	}

	// ------------------------------------------------------------ state

	state<T = SyncState>(key: string): T | undefined {
		const row = this.sql.all<{ value: string }>('SELECT value FROM state WHERE key = ?', key)[0];
		return row ? json<T | undefined>(row.value, undefined) : undefined;
	}

	setState(key: string, value: unknown): void {
		this.sql.all('INSERT INTO state (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', key, JSON.stringify(value));
	}
}
