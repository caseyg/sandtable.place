import { describe, expect, test } from 'bun:test';
import { arrange, OUTLINE_SPLIT, routeArrows, type Edge } from '../src/lib/table-arrange';
import { layoutIssues, tidyGroups, type Box, type Placement } from '../src/lib/table-layout';
import { afterSibling, mindGraph, mindMove, mindStep } from '../src/lib/table-mindmap';
import { outlineMarkdown } from '../src/lib/table-outline';

/** A mind map as long talks make them: a slide, and a long run of notes hung from it, a few with notes of their own. */
function talk(count: number) {
	const boxes: Box[] = [{ id: 'slide', x: 0, y: 0, w: 380, h: 220 }];
	const edges: Edge[] = [];
	for (let i = 0; i < count; i++) {
		boxes.push({ id: `n${i}`, x: 440, y: i * 40, w: i % 3 ? 280 : 160, h: [40, 80, 40, 120, 60][i % 5] });
		edges.push({ from: 'slide', to: `n${i}` });
		if (i % 7 === 3) for (const k of [0, 1]) { boxes.push({ id: `n${i}k${k}`, x: 800, y: i * 40 + k, w: 200, h: 40 }); edges.push({ from: `n${i}`, to: `n${i}k${k}` }); }
	}
	return { boxes, edges };
}
const apply = (boxes: Box[], placements: Placement[]) => boxes.map((box) => ({ ...box, ...placements.find((place) => place.id === box.id) }));
const tall = (boxes: Box[]) => Math.max(...boxes.map((box) => box.y + box.h)) - Math.min(...boxes.map((box) => box.y));
const at = (boxes: Box[], id: string) => boxes.find((box) => box.id === id)!;

describe('mind map layout for long talks', () => {
	test('a long run of notes is shared between both sides of its slide: left first, read top to bottom, then right', () => {
		const { boxes, edges } = talk(40);
		const after = apply(boxes, arrange({ mode: 'outline', boxes, edges, root: 'slide' }).placements);
		const slide = at(after, 'slide');
		const notes = Array.from({ length: 40 }, (_, i) => at(after, `n${i}`));
		const left = notes.filter((note) => note.x + note.w <= slide.x), right = notes.filter((note) => note.x >= slide.x + slide.w);
		expect(left.length + right.length).toBe(40);
		expect(left.length).toBeGreaterThan(10);
		expect(right.length).toBeGreaterThan(10);
		// Reading order: every note on the left comes before every note on the right, each side top to bottom.
		expect(notes.slice(0, left.length)).toEqual(left);
		for (const side of [left, right]) for (let i = 1; i < side.length; i++) expect(side[i].y).toBeGreaterThan(side[i - 1].y);
		// What hangs from a left note grows further left.
		const kid = at(after, 'n3k0');
		expect(at(after, 'n3').x + at(after, 'n3').w <= slide.x ? kid.x + kid.w <= at(after, 'n3').x : kid.x >= at(after, 'n3').x + at(after, 'n3').w).toBe(true);
		expect(layoutIssues(after).overlaps).toEqual([]);
		// Far shorter than one column of forty.
		const before = talk(40);
		const one = before.boxes.filter((box) => box.id.startsWith('n') && !box.id.includes('k')).reduce((sum, box) => sum + box.h, 0);
		expect(tall(after)).toBeLessThan(one * 0.7);
	});

	test('a short run stays on the right, where reading runs', () => {
		const { boxes, edges } = talk(6);
		const after = apply(boxes, arrange({ mode: 'outline', boxes, edges, root: 'slide' }).placements);
		const slide = at(after, 'slide');
		expect(after.filter((box) => box.id !== 'slide').every((box) => box.x >= slide.x + slide.w)).toBe(true);
	});

	test('set out again, it comes out the same: the sides it was given are kept', () => {
		const { boxes, edges } = talk(40);
		const once = apply(boxes, arrange({ mode: 'outline', boxes, edges, root: 'slide' }).placements);
		const twice = apply(once, arrange({ mode: 'outline', boxes: once, edges, root: 'slide' }).placements);
		const shift = { x: twice[0].x - once[0].x, y: twice[0].y - once[0].y };
		expect(twice.map((box) => [box.id, box.x - shift.x, box.y - shift.y])).toEqual(once.map((box) => [box.id, box.x, box.y]));
	});

	test('branches pack by their outlines: a short note moves up beside the part of a long one above it that leaves room', () => {
		// a has a tall column of children; b is a short note with nothing under it.
		const boxes: Box[] = [{ id: 'r', x: 0, y: 0, w: 100, h: 40 }, { id: 'a', x: 200, y: 0, w: 60, h: 40 }, { id: 'b', x: 200, y: 100, w: 60, h: 40 }];
		const edges: Edge[] = [{ from: 'r', to: 'a' }, { from: 'r', to: 'b' }];
		for (let i = 0; i < 8; i++) { boxes.push({ id: `a${i}`, x: 400, y: i * 40, w: 200, h: 40 }); edges.push({ from: 'a', to: `a${i}` }); }
		const after = apply(boxes, arrange({ mode: 'outline', boxes, edges, root: 'r' }).placements);
		const lowest = Math.max(...after.filter((box) => /^a\d/.test(box.id)).map((box) => box.y + box.h));
		expect(at(after, 'b').y).toBeLessThan(lowest);
		expect(at(after, 'b').y).toBeGreaterThan(at(after, 'a').y);
		expect(layoutIssues(after).overlaps).toEqual([]);
	});

	test('a line to a branch on the left leaves its parent’s left edge for the branch’s right one', () => {
		const boxes: Box[] = [{ id: 'r', x: 300, y: 100, w: 100, h: 40 }, { id: 'up', x: 100, y: 0, w: 140, h: 40 }, { id: 'down', x: 100, y: 200, w: 140, h: 40 }];
		const [up, down] = routeArrows(boxes, ['up', 'down'].map((to) => ({ id: to, from: 'r', to })), { outline: true });
		expect([up.start, up.end, up.startPrecise]).toEqual([{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }, true]);
		expect(up.bend).toBeGreaterThan(0);
		expect(down.bend).toBe(-up.bend);
	});

	test('OUTLINE_SPLIT is a screenful or so', () => expect(OUTLINE_SPLIT).toBeGreaterThanOrEqual(600));
});

describe('a root with branches on both sides, from the keyboard', () => {
	// l1, l2 on the left of root; r1, r2 on its right; l1 has a child further left.
	const box = (id: string, x: number, y: number) => ({ id, x, y, w: 100, h: 20 });
	const boxes = [box('root', 300, 40), box('l1', 140, 0), box('l2', 140, 80), box('l1a', -20, 0), box('r1', 460, 0), box('r2', 460, 80)];
	const link = (from: string, to: string) => ({ id: `${from}>${to}`, from, to });
	const graph = mindGraph(boxes, [link('root', 'r1'), link('root', 'r2'), link('root', 'l1'), link('root', 'l2'), link('l1', 'l1a')]);

	test('the left side’s branches come first, then the right’s', () => expect(graph.children('root')).toEqual(['l1', 'l2', 'r1', 'r2']));

	test('arrows go the way they point: left from the root to its left side, and back right', () => {
		expect(mindStep(graph, 'root', 'right')).toBe('r1');
		expect(mindStep(graph, 'root', 'left')).toBe('l1');
		expect(mindStep(graph, 'l1', 'right')).toBe('root');
		expect(mindStep(graph, 'l1', 'left')).toBe('l1a');
		expect(mindStep(graph, 'l1a', 'right')).toBe('l1');
	});

	test('a sibling after the last on the left stays on the left', () => {
		expect(afterSibling(graph, 'l2')).toBe(graph.middle('l2').y + 1);
	});

	test('moving down past the end of the left side goes round to the top of the right', () => {
		const move = mindMove(graph, 'l2', 'down')!;
		expect(move.x).toBe(graph.middle('r1').x);
		expect(move.middle).toBeGreaterThan(graph.middle('r1').y);
		expect(move.middle).toBeLessThan(graph.middle('r2').y);
		const back = mindMove(graph, 'r1', 'up')!;
		expect(back.x).toBe(graph.middle('l2').x);
		expect(back.middle).toBeLessThan(graph.middle('l2').y);
		expect(back.middle).toBeGreaterThan(graph.middle('l1').y);
	});

	test('copied as Markdown, it reads left side first', () => {
		const nodes = boxes.map((one) => ({ id: one.id, lines: [one.id], x: one.x, y: one.y }));
		expect(outlineMarkdown(nodes, [{ from: 'root', to: 'r1' }, { from: 'root', to: 'r2' }, { from: 'root', to: 'l1' }, { from: 'root', to: 'l2' }])).toBe('- l1a\n- root\n  - l1\n  - l2\n  - r1\n  - r2');
	});
});

describe('tidyGroups', () => {
	test('a tree in the way moves down whole, keeping its shape', () => {
		const boxes: Box[] = [
			{ id: 'new', x: 0, y: 0, w: 400, h: 400 },
			{ id: 't1', x: 300, y: 300, w: 100, h: 40 }, { id: 't2', x: 500, y: 200, w: 100, h: 40 }, { id: 't3', x: 500, y: 360, w: 100, h: 40 },
			{ id: 'alone', x: 0, y: 420, w: 100, h: 40 }
		];
		const moved = tidyGroups(boxes, (id) => (id.startsWith('t') ? 'tree' : undefined), 20, ['new']);
		const after = apply(boxes, moved);
		const by = at(after, 't1').y - 300;
		expect(by).toBeGreaterThan(0);
		expect([at(after, 't2').y - 200, at(after, 't3').y - 360]).toEqual([by, by]);
		expect(layoutIssues(after).overlaps).toEqual([]);
		expect(at(after, 'new').y).toBe(0);
	});
});
