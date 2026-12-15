import { describe, expect, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { document, memoryIndex } from './helpers/sources';
import type { SourceBackend } from '../src/lib/server/sources/access';
import type { TokenGrant } from '../src/lib/server/pile/tokens';
import { crc32, exportResponse, fileName, formatOf, markdownOf, visibleItems, type ExportItem } from '../src/lib/server/pile/export';
import { openApi } from '../src/lib/server/pile/openapi';

const publicOnly: TokenGrant = { tokenId: 'tok_a', userId: 'u1', scopes: ['read'], privateSources: [] };
const withReadwise: TokenGrant = { ...publicOnly, privateSources: ['readwise'] };

function seeded(): SourceBackend {
	const index = memoryIndex();
	index.upsert([
		document({ id: 'a', source: 'arena', kind: 'image', title: 'Kettle', private: false, places: ['Kitchen'], tags: ['tea'], text: 'A kettle on a stove.', created: '2026-12-01T12:00:00.000Z' }),
		document({ id: 'b', source: 'raindrop', kind: 'link', title: "Calm technology: it's \"quiet\"", private: false, places: ['Reading'], created: '2026-11-25T12:00:00.000Z' }),
		document({ id: 'c', source: 'readwise', kind: 'article', title: 'Secret essay', private: true, places: ['Shortlist'], text: 'x'.repeat(50), created: '2026-11-30T12:00:00.000Z', highlights: [{ id: 'h1', text: 'Keep it quiet', note: 'mine' }] }),
		document({ id: 'd', source: 'bookmarks', kind: 'link', title: 'Private folder link', private: true, places: ['Job hunt'], created: '2026-11-29T12:00:00.000Z' })
	]);
	return { exportPage: (after: number, options?: { source?: string }) => index.exportPage(after, 2, options) } as unknown as SourceBackend;
}

const all = async (items: AsyncIterable<ExportItem>) => { const out: ExportItem[] = []; for await (const item of items) out.push(item); return out; };

describe('export', () => {
	test('a token gets public saves, and private ones only from sources it was given, across pages', async () => {
		expect((await all(visibleItems(seeded(), publicOnly))).map((item) => item.title).sort()).toEqual(["Calm technology: it's \"quiet\"", 'Kettle']);
		const given = await all(visibleItems(seeded(), withReadwise));
		expect(given.map((item) => item.source).sort()).toEqual(['arena', 'raindrop', 'readwise']);
		const essay = given.find((item) => item.source === 'readwise')!;
		expect(essay.id.startsWith('itm_')).toBe(true);
		expect(essay.text).toBe('x'.repeat(50));
		expect(essay.highlights[0]).toMatchObject({ text: 'Keep it quiet', note: 'mine' });
		expect((await all(visibleItems(seeded(), 'owner'))).length).toBe(4);
		expect((await all(visibleItems(seeded(), 'owner', 'arena'))).map((item) => item.title)).toEqual(['Kettle']);
	});

	test('format is checked', () => {
		expect(formatOf(new URLSearchParams())).toBe('jsonl');
		expect(formatOf(new URLSearchParams('format=sql'))).toBe('sql');
		expect(() => formatOf(new URLSearchParams('format=pdf'))).toThrow();
	});

	test('jsonl is one item a line', async () => {
		const text = await exportResponse(visibleItems(seeded(), publicOnly), 'jsonl').text();
		const lines = text.trim().split('\n').map((line) => JSON.parse(line));
		expect(lines.length).toBe(2);
		expect(lines[0].object).toBe('item');
	});

	test('sql loads into SQLite, quotes and all', async () => {
		const response = exportResponse(visibleItems(seeded(), withReadwise), 'sql');
		expect(response.headers.get('content-disposition')).toMatch(/\.sql"$/);
		const db = new Database(':memory:');
		db.exec(await response.text());
		expect((db.query('SELECT count(*) AS n FROM items').get() as { n: number }).n).toBe(3);
		expect((db.query("SELECT title FROM items WHERE source = 'raindrop'").get() as { title: string }).title).toBe("Calm technology: it's \"quiet\"");
		expect((db.query('SELECT note FROM highlights').get() as { note: string }).note).toBe('mine');
	});

	test('markdown is a zip that unzip accepts, a file per save in a folder per source', async () => {
		const bytes = new Uint8Array(await exportResponse(visibleItems(seeded(), withReadwise), 'markdown').arrayBuffer());
		const dir = mkdtempSync(join(tmpdir(), 'pile-zip-'));
		writeFileSync(join(dir, 'out.zip'), bytes);
		const check = spawnSync('unzip', ['-t', join(dir, 'out.zip')], { encoding: 'utf8' });
		expect(check.status).toBe(0);
		const list = spawnSync('unzip', ['-Z1', join(dir, 'out.zip')], { encoding: 'utf8' }).stdout.trim().split('\n').sort();
		expect(list).toEqual(['README.md', 'arena/Kettle.md', 'raindrop/Calm technology it s quiet.md', 'readwise/Secret essay.md']);
		const essay = spawnSync('unzip', ['-p', join(dir, 'out.zip'), 'readwise/Secret essay.md'], { encoding: 'utf8' }).stdout;
		expect(essay).toContain('title: "Secret essay"');
		expect(essay).toContain('> Keep it quiet');
	});

	test('markdown has front matter and unique file names', () => {
		const taken = new Set<string>();
		expect(fileName('Same', taken)).toBe('Same.md');
		expect(fileName('same', taken)).toBe('same 2.md');
		expect(fileName('???', taken)).toBe('Untitled.md');
		const md = markdownOf({ id: 'itm_x', object: 'item', source: 'arena', source_id: '1', kind: 'link', title: 'A "title"', url: 'https://a.example', open_url: null, site: null, author: null, image: null, saved_at: '2026-12-01', published: null, updated: null, tags: ['t'], collections: [], private: false, summary: null, text: 'Body', text_from: null, picture_text: null, links: [], highlights: [] });
		expect(md.startsWith('---\ntitle: "A \\"title\\""')).toBe(true);
		expect(md).toContain('tags:\n  - "t"');
	});

	test('crc32 matches the standard check value', () => {
		expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
	});

	test('the OpenAPI description lists the export', () => {
		expect(openApi('https://pile.example').paths['/v1/export']).toBeTruthy();
	});
});
