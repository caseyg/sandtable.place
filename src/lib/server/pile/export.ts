/**
 * Everything a token may see, as one download: `GET /v1/export`.
 *
 * Three forms, each written as it is read so a big pile never sits in memory whole:
 * - `jsonl`: one item a line, in the API's own item shape, with its whole text and highlights.
 * - `markdown`: a .zip of Markdown files, one per item in a folder per source, with YAML front
 *   matter, ready for Obsidian or any notes app.
 * - `sql`: a SQLite script (`sqlite3 pile.db < sandpile.sql`) with `items` and `highlights` tables.
 *
 * Private saves are left out unless the token was given their source, as everywhere in /v1.
 */
import type { StoredRecord } from '../sources/index';
import type { SourceBackend } from '../sources/access';
import type { TokenGrant } from './tokens';
import { API_HEADERS, ApiError, itemId, visible } from './v1';

export const EXPORT_FORMATS = ['jsonl', 'markdown', 'sql'] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];

export interface ExportHighlight { id: string; text: string; note: string | null; created: string | null; tags: string[] }
export interface ExportItem {
	id: string; object: 'item'; source: string; source_id: string; kind: string; title: string; url: string; open_url: string | null;
	site: string | null; author: string | null; image: string | null; saved_at: string | null; published: string | null; updated: string | null;
	tags: string[]; collections: string[]; private: boolean; summary: string | null; text: string; text_from: 'source' | 'page' | null;
	picture_text: string | null; links: string[]; highlights: ExportHighlight[];
}

/** A kept document in the API's item shape, whole. */
export function exportItem(record: StoredRecord): ExportItem {
	return {
		id: itemId(record.key), object: 'item', source: record.source, source_id: record.id, kind: record.kind, title: record.title, url: record.url,
		open_url: record.openUrl ?? null, site: record.site ?? null, author: record.author ?? null, image: record.image ?? null, saved_at: record.created ?? null,
		published: record.published ?? null, updated: record.updated ?? null, tags: record.tags, collections: record.places, private: record.private,
		summary: record.summary ?? null, text: record.text, text_from: record.textFrom ?? null, picture_text: record.picture?.words || null, links: record.links,
		highlights: record.highlights.map((highlight) => ({ id: highlight.id, text: highlight.text, note: highlight.note ?? null, created: highlight.created ?? null, tags: highlight.tags ?? [] }))
	};
}

export function formatOf(params: URLSearchParams): ExportFormat {
	const given = params.get('format') ?? 'jsonl';
	if (!(EXPORT_FORMATS as readonly string[]).includes(given)) throw new ApiError(400, 'invalid_request_error', 'parameter_invalid', '`format` must be `jsonl`, `markdown` or `sql`.', 'format');
	return given as ExportFormat;
}

/** Every item the token may see, a page at a time. `grant: 'owner'` is the person themselves, on their own account page: everything. */
export async function* visibleItems(backend: SourceBackend, grant: TokenGrant | 'owner', source?: string): AsyncGenerator<ExportItem> {
	if (!backend.exportPage) throw new ApiError(503, 'api_error', 'unavailable', 'Export isn’t available here.');
	let after = 0;
	for (;;) {
		const page = await backend.exportPage(after, { source });
		for (const record of page.documents) if (grant === 'owner' || visible(grant, { private: !!record.private, source: record.source, id: record.id })) yield exportItem(record);
		if (page.next === null) return;
		after = page.next;
	}
}

// ——— Markdown

const yamlString = (value: string) => JSON.stringify(value); // JSON strings are valid YAML double-quoted scalars.

/** A file name from a title: short, safe on every system, and unique within its folder. */
export function fileName(title: string, taken: Set<string>): string {
	const base = title.normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^\p{L}\p{N} _-]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 80).trim() || 'Untitled';
	let name = base;
	for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${base} ${n}`;
	taken.add(name.toLowerCase());
	return `${name}.md`;
}

export function markdownOf(item: ExportItem): string {
	const front: string[] = ['---', `title: ${yamlString(item.title)}`, `url: ${yamlString(item.url)}`, `source: ${item.source}`, `sandpile_id: ${item.id}`];
	if (item.author) front.push(`author: ${yamlString(item.author)}`);
	if (item.saved_at) front.push(`saved: ${item.saved_at}`);
	if (item.published) front.push(`published: ${item.published}`);
	if (item.tags.length) front.push('tags:', ...item.tags.map((tag) => `  - ${yamlString(tag)}`));
	if (item.collections.length) front.push('collections:', ...item.collections.map((place) => `  - ${yamlString(place)}`));
	if (item.private) front.push('private: true');
	front.push('---', '');
	const body: string[] = [`# ${item.title}`, '', `<${item.url}>`, ''];
	if (item.summary) body.push(`> ${item.summary.replace(/\n+/g, ' ')}`, '');
	if (item.text) body.push(item.text.trim(), '');
	if (item.picture_text) body.push('## Words in its picture', '', item.picture_text.trim(), '');
	if (item.highlights.length) {
		body.push('## Highlights', '');
		for (const highlight of item.highlights) {
			body.push(...highlight.text.trim().split('\n').map((line) => `> ${line}`));
			if (highlight.note) body.push('', highlight.note.trim());
			body.push('');
		}
	}
	return [...front, ...body].join('\n');
}

// ——— A .zip, written as it goes (stored, not compressed: the text is small and this keeps it simple)

const CRC_TABLE = (() => {
	const table = new Uint32Array(256);
	for (let n = 0; n < 256; n++) {
		let c = n;
		for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
		table[n] = c >>> 0;
	}
	return table;
})();
export function crc32(bytes: Uint8Array): number {
	let crc = 0xffffffff;
	for (let i = 0; i < bytes.length; i++) crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
	return (crc ^ 0xffffffff) >>> 0;
}

/** DOS date and time, as zip headers keep them. */
function dosTime(date: Date): { time: number; day: number } {
	return {
		time: (date.getUTCHours() << 11) | (date.getUTCMinutes() << 5) | Math.floor(date.getUTCSeconds() / 2),
		day: ((date.getUTCFullYear() - 1980) << 9) | ((date.getUTCMonth() + 1) << 5) | date.getUTCDate()
	};
}

export class ZipWriter {
	private offset = 0;
	private entries: { name: Uint8Array; crc: number; size: number; offset: number }[] = [];
	private readonly stamp = dosTime(new Date());
	constructor(private readonly write: (chunk: Uint8Array) => void) {}

	file(path: string, content: string | Uint8Array) {
		const encoder = new TextEncoder();
		const name = encoder.encode(path);
		const data = typeof content === 'string' ? encoder.encode(content) : content;
		const crc = crc32(data);
		const header = new DataView(new ArrayBuffer(30));
		header.setUint32(0, 0x04034b50, true);
		header.setUint16(4, 20, true);
		header.setUint16(6, 0x0800, true); // names are UTF-8
		header.setUint16(8, 0, true); // stored
		header.setUint16(10, this.stamp.time, true);
		header.setUint16(12, this.stamp.day, true);
		header.setUint32(14, crc, true);
		header.setUint32(18, data.length, true);
		header.setUint32(22, data.length, true);
		header.setUint16(26, name.length, true);
		this.write(new Uint8Array(header.buffer));
		this.write(name);
		this.write(data);
		this.entries.push({ name, crc, size: data.length, offset: this.offset });
		this.offset += 30 + name.length + data.length;
	}

	finish() {
		const start = this.offset;
		let size = 0;
		for (const entry of this.entries) {
			const header = new DataView(new ArrayBuffer(46));
			header.setUint32(0, 0x02014b50, true);
			header.setUint16(4, 20, true);
			header.setUint16(6, 20, true);
			header.setUint16(8, 0x0800, true);
			header.setUint16(10, 0, true);
			header.setUint16(12, this.stamp.time, true);
			header.setUint16(14, this.stamp.day, true);
			header.setUint32(16, entry.crc, true);
			header.setUint32(20, entry.size, true);
			header.setUint32(24, entry.size, true);
			header.setUint16(28, entry.name.length, true);
			header.setUint32(42, entry.offset, true);
			this.write(new Uint8Array(header.buffer));
			this.write(entry.name);
			size += 46 + entry.name.length;
		}
		const end = new DataView(new ArrayBuffer(22));
		end.setUint32(0, 0x06054b50, true);
		end.setUint16(8, this.entries.length, true);
		end.setUint16(10, this.entries.length, true);
		end.setUint32(12, size, true);
		end.setUint32(16, start, true);
		this.write(new Uint8Array(end.buffer));
	}
}

// ——— SQL

const sqlText = (value: string | null) => (value === null ? 'NULL' : `'${value.replaceAll("'", "''")}'`);
const sqlJson = (value: unknown) => sqlText(JSON.stringify(value));

export const SQL_SCHEMA = `-- Sandpile export. Load it with: sqlite3 pile.db < this-file.sql
PRAGMA foreign_keys = ON;
BEGIN;
CREATE TABLE IF NOT EXISTS items (
  id TEXT PRIMARY KEY, source TEXT NOT NULL, source_id TEXT NOT NULL, kind TEXT NOT NULL, title TEXT NOT NULL, url TEXT NOT NULL,
  open_url TEXT, site TEXT, author TEXT, image TEXT, saved_at TEXT, published TEXT, updated TEXT,
  tags TEXT NOT NULL DEFAULT '[]', collections TEXT NOT NULL DEFAULT '[]', private INTEGER NOT NULL DEFAULT 0,
  summary TEXT, text TEXT NOT NULL DEFAULT '', text_from TEXT, picture_text TEXT, links TEXT NOT NULL DEFAULT '[]'
);
CREATE TABLE IF NOT EXISTS highlights (
  item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE, id TEXT NOT NULL, text TEXT NOT NULL, note TEXT, created TEXT, tags TEXT NOT NULL DEFAULT '[]',
  PRIMARY KEY (item_id, id)
);
`;

export function sqlOf(item: ExportItem): string {
	const values = [
		sqlText(item.id), sqlText(item.source), sqlText(item.source_id), sqlText(item.kind), sqlText(item.title), sqlText(item.url),
		sqlText(item.open_url), sqlText(item.site), sqlText(item.author), sqlText(item.image), sqlText(item.saved_at), sqlText(item.published), sqlText(item.updated),
		sqlJson(item.tags), sqlJson(item.collections), item.private ? '1' : '0', sqlText(item.summary), sqlText(item.text), sqlText(item.text_from), sqlText(item.picture_text), sqlJson(item.links)
	];
	const lines = [`INSERT OR REPLACE INTO items VALUES (${values.join(', ')});`];
	for (const highlight of item.highlights) {
		lines.push(`INSERT OR REPLACE INTO highlights VALUES (${[sqlText(item.id), sqlText(highlight.id), sqlText(highlight.text), sqlText(highlight.note), sqlText(highlight.created), sqlJson(highlight.tags)].join(', ')});`);
	}
	return `${lines.join('\n')}\n`;
}

// ——— The download

const TYPES: Record<ExportFormat, { type: string; extension: string }> = {
	jsonl: { type: 'application/x-ndjson; charset=utf-8', extension: 'jsonl' },
	markdown: { type: 'application/zip', extension: 'zip' },
	sql: { type: 'application/sql; charset=utf-8', extension: 'sql' }
};

/** The whole export as a streamed response. An error partway is noted inside the file, since the headers have gone. */
export function exportResponse(items: AsyncIterable<ExportItem>, format: ExportFormat, name = 'sandpile'): Response {
	const encoder = new TextEncoder();
	const body = new ReadableStream<Uint8Array>({
		async start(controller) {
			const write = (chunk: Uint8Array | string) => controller.enqueue(typeof chunk === 'string' ? encoder.encode(chunk) : chunk);
			const zip = format === 'markdown' ? new ZipWriter(write) : null;
			const taken = new Map<string, Set<string>>();
			let count = 0;
			if (format === 'sql') write(SQL_SCHEMA);
			try {
				for await (const item of items) {
					count++;
					if (format === 'jsonl') write(`${JSON.stringify(item)}\n`);
					else if (format === 'sql') write(sqlOf(item));
					else {
						const folder = item.source;
						if (!taken.has(folder)) taken.set(folder, new Set());
						zip!.file(`${folder}/${fileName(item.title, taken.get(folder)!)}`, markdownOf(item));
					}
				}
			} catch (error) {
				const message = 'The export stopped early. Try again.';
				if (format === 'jsonl') write(`${JSON.stringify({ object: 'error', message })}\n`);
				else if (format === 'sql') write(`-- ${message}\n`);
				else zip!.file('EXPORT-STOPPED-EARLY.txt', message);
				console.error(JSON.stringify({ event: 'pile_export_failed', format, message: String((error as Error)?.message ?? error).slice(0, 160) }));
			}
			if (format === 'sql') write('COMMIT;\n');
			if (zip) {
				zip.file('README.md', `# Your Sandpile\n\nExported ${new Date().toISOString()}: ${count} items, one Markdown file each, in a folder per source.\n`);
				zip.finish();
			}
			controller.close();
		}
	});
	const { type, extension } = TYPES[format];
	const day = new Date().toISOString().slice(0, 10);
	return new Response(body, { headers: { ...API_HEADERS, 'content-type': type, 'content-disposition': `attachment; filename="${name}-${day}.${extension}"` } });
}
