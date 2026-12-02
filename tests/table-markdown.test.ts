import { describe, expect, test } from 'bun:test';
import { documentMarkdown } from '../src/lib/table-markdown';

const text = (words: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: words }] }] });
const shape = (id: string, type: string, x: number, y: number, props: Record<string, unknown>, parentId = 'page:page') => ({ typeName: 'shape', id: `shape:${id}`, type, x, y, parentId, props });
const arrow = (id: string, from: string, to: string) => [
	shape(id, 'arrow', 0, 0, { arrowheadStart: 'none', arrowheadEnd: 'arrow' }),
	{ typeName: 'binding', id: `binding:${id}s`, type: 'arrow', fromId: `shape:${id}`, toId: `shape:${from}`, props: { terminal: 'start' } },
	{ typeName: 'binding', id: `binding:${id}e`, type: 'arrow', fromId: `shape:${id}`, toId: `shape:${to}`, props: { terminal: 'end' } }
];
const doc = (...records: object[]) => ({ schema: {}, store: Object.fromEntries(records.flat().map((record) => [(record as { id: string }).id, record])) });

describe('documentMarkdown', () => {
	test('the name is the heading, an empty table is only that', () => {
		expect(documentMarkdown('  Reading   list ', null, 'https://sandtable.place')).toBe('# Reading list');
		expect(documentMarkdown('', doc(), 'https://sandtable.place')).toBe('# Untitled table');
	});

	test('blocks link to their pages, notes keep their words, arrows nest', () => {
		const markdown = documentMarkdown('Ideas', doc(
			shape('a', 'text', 0, 0, { richText: text('root') }),
			shape('b', 'site-block', 300, 100, { kind: 'link', title: 'A page', url: '/blocks/1', quote: 'said  so' }),
			shape('c', 'note', 300, 300, { richText: text('later') }),
			shape('d', 'draw', 0, 900, {}),
			arrow('x', 'a', 'b'),
			arrow('y', 'a', 'c')
		), 'https://sandtable.place');
		expect(markdown).toBe('# Ideas\n\n- root\n  - [A page](https://sandtable.place/blocks/1)\n    > said so\n  - later');
	});

	test('what an area holds sits under it, placed from the area', () => {
		const markdown = documentMarkdown('Areas', doc(
			shape('f', 'frame', 1000, 0, { name: 'Later' }),
			shape('in2', 'note', 0, 200, { richText: text('two') }, 'shape:f'),
			shape('in1', 'note', 0, 100, { richText: text('one') }, 'shape:f'),
			shape('out', 'note', 0, 50, { richText: text('first') })
		), 'https://sandtable.place');
		expect(markdown).toBe('# Areas\n\n- Later\n  - one\n  - two\n- first');
	});
});
