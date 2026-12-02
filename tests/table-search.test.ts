import { expect, test } from 'bun:test';
import { hashItem, itemHash, searchTableTexts, tableTexts } from '../src/lib/table-search';

const shape = (id: string, type: string, props: object, y = 0) => ({ typeName: 'shape', id: `shape:${id}`, type, x: 0, y, props });
const rich = (text: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });
const document = {
	schema: {},
	store: {
		a: shape('a', 'site-block', { kind: 'book', url: '/library/1/', title: 'The Dispossessed', excerpt: 'An ambiguous utopia on Anarres', meta: 'Ursula K. Le Guin' }),
		b: shape('b', 'note', { richText: rich('Ask about the café seating') }, 100),
		c: shape('c', 'frame', { name: 'Reading list' }, 200),
		d: shape('d', 'arrow', {}, 300),
		page: { typeName: 'page', id: 'page:1' }
	}
};

test('reads the words on a table in reading order', () => {
	expect(tableTexts(document)).toEqual([
		{ id: 'a', icon: '📚', title: 'The Dispossessed', text: 'An ambiguous utopia on Anarres · Ursula K. Le Guin' },
		{ id: 'b', icon: '🗒️', title: '', text: 'Ask about the café seating' },
		{ id: 'c', icon: '🔲', title: '', text: 'Reading list' }
	]);
	expect(tableTexts(null)).toEqual([]);
});

test('finds things by every typed word, whatever the case or accents', () => {
	const tables = [{ table: { id: 'tab1', name: 'Fiction' }, texts: tableTexts(document) }, { table: { id: 'tab2', name: 'Cafe plans' }, texts: [] }];
	expect(searchTableTexts(tables, 'guin utopia')).toEqual([{ table: 'tab1', name: 'Fiction', item: 'a', icon: '📚', label: 'The Dispossessed', excerpt: 'An ambiguous utopia on Anarres · Ursula K. Le Guin' }]);
	expect(searchTableTexts(tables, 'CAFE').map((result) => [result.table, result.item, result.label])).toEqual([['tab1', 'b', 'Ask about the café seating'], ['tab2', undefined, 'Cafe plans']]);
	expect(searchTableTexts(tables, 'guin missing')).toEqual([]);
	expect(searchTableTexts(tables, '  ')).toEqual([]);
});

test('a result link names the thing to show', () => {
	expect(hashItem(itemHash('abc-1'))).toBe('abc-1');
	expect(itemHash()).toBe('');
	expect(hashItem('#item=<script>')).toBeNull();
});

test('the server keeps what tables say, reads changed tables again, and hides drafts from visitors', async () => {
	const { searchTables, writeTable } = await import('../src/lib/server/tables');
	const { memoryD1, person } = await import('./helpers/d1');
	const objects = new Map<string, string>();
	let reads = 0;
	const bucket = {
		get: async (key: string) => { reads++; const body = objects.get(key); return body === undefined ? null : { json: async () => JSON.parse(body) }; },
		put: async (key: string, body: string) => void objects.set(key, body)
	} as unknown as R2Bucket;
	const db = memoryD1();
	const store = { db, bucket };
	const owner = await person(db, 'u1');
	const table = (id: string, name: string, updated: string, published: boolean, doc: unknown) => ({ id, owner, name, created: updated, updated, count: 1, preview: [], published, document: doc }) as never;
	await writeTable(store, table('open1', 'Open', '2026-01-02', true, document));
	await writeTable(store, table('draft1', 'Draft', '2026-01-01', false, { schema: {}, store: { n: shape('n', 'text', { richText: rich('Secret anarres notes') }) } }));

	expect((await searchTables(store, owner, 'anarres')).map((result) => result.table)).toEqual(['open1']);
	expect((await searchTables(store, owner, 'anarres', true)).map((result) => [result.table, result.item])).toEqual([['open1', 'a'], ['draft1', 'n']]);
	// Nothing changed: only the kept words are read, no tables.
	reads = 0;
	await searchTables(store, owner, 'anarres', true);
	expect(reads).toBe(1);
	// A table that changed is read again, and one deleted is forgotten.
	await db.prepare('DELETE FROM tables WHERE id = ?').bind('draft1').run();
	await writeTable(store, table('open1', 'Open', '2026-01-03', true, { schema: {}, store: {} }));
	expect(await searchTables(store, owner, 'anarres', true)).toEqual([]);
	const kept = [...objects.keys()].find((key) => key.includes('search'))!;
	expect(Object.keys(JSON.parse(objects.get(kept)!))).toEqual(['open1']);
});

test('the list of tables gets the words of tables the viewer can see: their own, and anyone\'s published', async () => {
	const { tableWords, writeTable } = await import('../src/lib/server/tables');
	const { memoryD1, person } = await import('./helpers/d1');
	const objects = new Map<string, string>();
	const bucket = {
		get: async (key: string) => { const body = objects.get(key); return body === undefined ? null : { json: async () => JSON.parse(body) }; },
		put: async (key: string, body: string) => void objects.set(key, body)
	} as unknown as R2Bucket;
	const db = memoryD1();
	const store = { db, bucket };
	const owner = await person(db, 'u1');
	await person(db, 'u2', 'u2@example.com');
	const table = (id: string, published: boolean, doc: unknown) => ({ id, owner, name: id, created: '2026-01-01', updated: '2026-01-01', count: 1, preview: [], published, document: doc }) as never;
	await writeTable(store, table('open1', true, document));
	await writeTable(store, table('draft1', false, { schema: {}, store: { n: shape('n', 'text', { richText: rich('Secret notes') }) } }));

	const mine = await tableWords(store, owner, ['open1', 'draft1', 'nope1']);
	expect(Object.keys(mine).sort()).toEqual(['draft1', 'open1']);
	expect(mine.draft1).toEqual({ updated: '2026-01-01', texts: [{ id: 'n', icon: '🔤', title: '', text: 'Secret notes' }] });
	// Someone else, or nobody signed in: published only.
	expect(Object.keys(await tableWords(store, 'u2', ['open1', 'draft1']))).toEqual(['open1']);
	expect(Object.keys(await tableWords(store, null, ['open1', 'draft1']))).toEqual(['open1']);
	expect(await tableWords(store, null, ['../x', ''])).toEqual({});
});
