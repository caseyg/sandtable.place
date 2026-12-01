import { describe, expect, test } from 'bun:test';
import { outlineMarkdown, type OutlineNode } from '../src/lib/table-outline';
import { inlineMarkdown, markdownTree, plainOutline, richMarkdownLines } from '../src/lib/markdown-tree';

const node = (id: string, text: string, y: number, x = 0, within?: string): OutlineNode => ({ id, lines: text.split('\n'), x, y, ...(within ? { within } : {}) });

describe('outlineMarkdown', () => {
	test('arrows nest what they run to, siblings in reading order', () => {
		const nodes = [node('a', 'idea', 0), node('c', 'second', 200, 300), node('b', 'first', 100, 300), node('d', 'deeper', 100, 600)];
		const links = [{ from: 'a', to: 'c' }, { from: 'a', to: 'b' }, { from: 'b', to: 'd' }];
		expect(outlineMarkdown(nodes, links)).toBe('- idea\n  - first\n    - deeper\n  - second');
	});

	test('things without arrows are a list in reading order; a row reads left to right', () => {
		expect(outlineMarkdown([node('b', 'right', 5, 300), node('a', 'left', 0, 0), node('c', 'below', 200)], [])).toBe('- left\n- right\n- below');
	});

	test('one thing alone is its words, not a list', () => {
		expect(outlineMarkdown([node('a', 'just **this**', 0)], [])).toBe('just **this**');
	});

	test('an area holds what is in it; an arrow wins over the area', () => {
		const nodes = [node('area', 'Reading', 0), node('x', 'one', 50, 0, 'area'), node('y', 'two', 100, 0, 'area'), node('z', 'sub', 100, 200, 'area')];
		expect(outlineMarkdown(nodes, [{ from: 'y', to: 'z' }])).toBe('- Reading\n  - one\n  - two\n    - sub');
	});

	test('loops and second parents are left out', () => {
		const nodes = [node('a', 'a', 0), node('b', 'b', 100), node('c', 'c', 200)];
		expect(outlineMarkdown(nodes, [{ from: 'a', to: 'b' }, { from: 'b', to: 'a' }, { from: 'c', to: 'b' }])).toBe('- a\n  - b\n- c');
	});

	test('headings stay headings and their lists follow; more lines carry on under an item', () => {
		const nodes = [node('h', '# Plan', 0), node('i', 'invite\nand ask', 100, 300), node('s', '## Later', 300, 300), node('j', 'book', 400, 600)];
		const links = [{ from: 'h', to: 'i' }, { from: 'h', to: 's' }, { from: 's', to: 'j' }];
		expect(outlineMarkdown(nodes, links)).toBe('# Plan\n\n- invite\n  and ask\n\n## Later\n\n- book');
	});

	test('pasted Markdown copied back out is the same tree', () => {
		const markdown = '# Plan\n\n- invite **them**\n  - ask [the library](https://example.com)\n- book\n\n## Later\n\n- tidy';
		const tree = markdownTree(markdown);
		const nodes = tree.nodes.map((one, index) => ({ id: one.id, lines: richMarkdownLines(one.rich), x: 0, y: index * 100 }));
		const again = outlineMarkdown(nodes, tree.links);
		expect(again).toBe(markdown);
		const twice = markdownTree(again);
		expect(twice.nodes.map((one) => one.text)).toEqual(tree.nodes.map((one) => one.text));
		expect(twice.links).toEqual(tree.links);
	});
});

describe('richMarkdownLines', () => {
	test('marks are written as Markdown, spaces outside them', () => {
		expect(inlineMarkdown([{ type: 'text', text: 'a ' }, { type: 'text', text: 'bold ', marks: [{ type: 'bold' }] }, { type: 'text', text: 'x', marks: [{ type: 'code' }, { type: 'link', attrs: { href: 'https://e.com' } }] }])).toBe('a **bold** [`x`](https://e.com)');
	});

	test('lists inside a block stay lists', () => {
		const [, text] = markdownTree('# T\n\n- a\n  - b\n- c', 1).nodes;
		expect(richMarkdownLines(text.rich)).toEqual(['- a', '  - b', '- c']);
	});
});

describe('plainOutline', () => {
	test('lines indented with tabs, as MindNode copies them', () => {
		expect(plainOutline('idea\n\tfirst\n\t\tdeeper\n\tsecond')).toBe('- idea\n  - first\n    - deeper\n  - second');
	});

	test('bullets a word processor draws, under the line that introduces them', () => {
		const outline = plainOutline('Groceries:\n• eggs\n    ◦ brown\n• milk')!;
		expect(outline).toBe('Groceries:\n\n- eggs\n  - brown\n- milk');
		const tree = markdownTree(outline);
		expect(tree.nodes.map((one) => one.text)).toEqual(['Groceries:', 'eggs', 'brown', 'milk']);
		expect(tree.links).toEqual([{ from: 'n0', to: 'n1' }, { from: 'n1', to: 'n2' }, { from: 'n0', to: 'n3' }]);
	});

	test('a jump of more than one indent is one level down', () => {
		expect(plainOutline('a\n\t\t\tb\nc')).toBe('- a\n  - b\n- c');
	});

	test('prose is not an outline', () => {
		expect(plainOutline('One paragraph.\nAnother line.')).toBeNull();
		expect(plainOutline('  starts indented\nthen not')).toBeNull();
		expect(plainOutline('single line')).toBeNull();
	});
});
