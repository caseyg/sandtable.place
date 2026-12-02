import { expect, test } from 'bun:test';
import { findInTables, marked, type TableWords } from '../src/lib/table-words';
import { tableTexts } from '../src/lib/table-search';

const shape = (id: string, type: string, props: object, y = 0) => ({ typeName: 'shape', id: `shape:${id}`, type, x: 0, y, props });
const rich = (text: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });
const words = (table: string, store: Record<string, unknown>): TableWords => ({ table, updated: '2026-01-01', texts: tableTexts({ store }) });

const tables = [
	{ id: 'books', name: 'Fiction' },
	{ id: 'cafe', name: 'Café plans' },
	{ id: 'empty', name: 'Untitled table' }
];
const kept = new Map([
	['books', words('books', { a: shape('a', 'site-block', { kind: 'book', title: 'The Dispossessed', excerpt: 'An ambiguous utopia on Anarres', meta: 'Ursula K. Le Guin' }), b: shape('b', 'note', { richText: rich('Ask about the cafe seating') }, 100) })],
	['cafe', words('cafe', { c: shape('c', 'note', { richText: rich('Seating for twelve, near the window') }) })]
]);

test('keeps every table while nothing is typed', () => {
	expect(findInTables(tables, '  ', kept).map(({ table }) => table.id)).toEqual(['books', 'cafe', 'empty']);
});

test('finds tables by what is on them, word by word as typed, and says where', () => {
	const found = findInTables(tables, 'utop anarr', kept);
	expect(found.map(({ table }) => table.id)).toEqual(['books']);
	expect(found[0].found).toEqual({ item: 'a', icon: '📚', label: 'The Dispossessed', excerpt: 'An ambiguous utopia on Anarres · Ursula K. Le Guin' });
	// Words can be in different things on the table.
	expect(findInTables(tables, 'guin seating', kept).map(({ table }) => table.id)).toEqual(['books']);
	expect(findInTables(tables, 'guin nowhere', kept)).toEqual([]);
});

test('tables named with the words come first, whatever the case or accents', () => {
	const found = findInTables(tables, 'CAFE', kept);
	expect(found.map(({ table }) => table.id)).toEqual(['cafe', 'books']);
	// Named so: no need to say where on it, unless something on it has the words too.
	expect(found[0].found).toBeUndefined();
	expect(found[1].found?.label).toBe('Ask about the cafe seating');
});

test('a table with no words kept yet is still found by its name', () => {
	expect(findInTables(tables, 'untitled', kept).map(({ table }) => table.id)).toEqual(['empty']);
});

test('marks the typed words in a text', () => {
	expect(marked('Café plans', 'cafe')).toEqual([{ text: 'Café', hit: true }, { text: ' plans', hit: false }]);
	expect(marked('a b a', 'a')).toEqual([{ text: 'a', hit: true }, { text: ' b ', hit: false }, { text: 'a', hit: true }]);
	expect(marked('nothing', '')).toEqual([{ text: 'nothing', hit: false }]);
});
