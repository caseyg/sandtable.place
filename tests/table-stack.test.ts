import { describe, expect, test } from 'bun:test';
import { STACK_GAP, STACK_LABEL, STACK_PAD, areaLayoutOf, settleStacks, sharedAreaLayout, stackDropOnto, stackIndex, stackMark, stackOrder, stackSlots, type StackNode } from '../src/lib/table-stack';

const card = (id: string, x: number, y: number, w = 100, h = 60): StackNode => ({ id, x, y, w, h });
const area = (id: string, layout: StackNode['layout'], children: StackNode[], box = { x: 0, y: 0, w: 400, h: 300 }): StackNode => ({ id, layout, children, ...box });

describe('area layouts', () => {
	test('an area is freeform unless its meta says row or column', () => {
		expect(areaLayoutOf({})).toBe('free');
		expect(areaLayoutOf(undefined)).toBe('free');
		expect(areaLayoutOf({ layout: 'grid' })).toBe('free');
		expect(areaLayoutOf({ layout: 'row' })).toBe('row');
		expect(areaLayoutOf({ layout: 'column' })).toBe('column');
	});

	test('several areas share a layout, or are mixed', () => {
		expect(sharedAreaLayout([])).toBeUndefined();
		expect(sharedAreaLayout(['row', 'row'])).toBe('row');
		expect(sharedAreaLayout(['row', 'free'])).toBe('mixed');
	});
});

describe('a line', () => {
	test('is ordered by where each middle stands along it', () => {
		const boxes = [card('c', 300, 0), card('a', 10, 50), card('b', 120, 0)];
		expect(stackOrder(boxes, 'row').map((box) => box.id)).toEqual(['a', 'b', 'c']);
		const down = [card('c', 0, 300), card('a', 50, 10), card('b', 0, 120)];
		expect(stackOrder(down, 'column').map((box) => box.id)).toEqual(['a', 'b', 'c']);
	});

	test('takes a dropped thing at the nearest place', () => {
		const boxes = [card('a', 20, 20), card('b', 140, 20), card('c', 260, 20)];
		expect(stackIndex(boxes, 'row', 0)).toBe(0);
		expect(stackIndex(boxes, 'row', 130)).toBe(1);
		expect(stackIndex(boxes, 'row', 250)).toBe(2);
		expect(stackIndex(boxes, 'row', 900)).toBe(3);
	});

	test('is set out evenly, and its area is as large as it needs', () => {
		const row = stackSlots([card('a', 0, 0, 100, 60), card('b', 0, 0, 80, 120)], 'row');
		expect(row.places).toEqual([{ id: 'a', x: STACK_PAD, y: STACK_PAD }, { id: 'b', x: STACK_PAD + 100 + STACK_GAP, y: STACK_PAD }]);
		expect(row).toMatchObject({ w: STACK_PAD * 2 + 180 + STACK_GAP, h: STACK_PAD * 2 + 120 });
		const column = stackSlots([card('a', 0, 0, 100, 60), card('b', 0, 0, 80, 120)], 'column');
		expect(column.places[1]).toEqual({ id: 'b', x: STACK_PAD, y: STACK_PAD + 60 + STACK_GAP });
		expect(column).toMatchObject({ w: STACK_PAD * 2 + 100, h: STACK_PAD * 2 + 180 + STACK_GAP });
	});
});

describe('the mark where a held thing would go', () => {
	const row = [card('a', 20, 20), card('b', 140, 20)];
	const size = { w: 260, h: 100 };

	test('runs across the gap it would open', () => {
		expect(stackMark(row, 'row', 130, size)).toEqual({ a: { x: 130, y: 20 }, b: { x: 130, y: 80 } });
		expect(stackMark(row, 'row', 0, size)).toEqual({ a: { x: 10, y: 20 }, b: { x: 10, y: 80 } });
		expect(stackMark(row, 'row', 999, size)).toEqual({ a: { x: 250, y: 20 }, b: { x: 250, y: 80 } });
	});

	test('lies flat in a column, and starts an empty area at its corner', () => {
		const column = [card('a', 20, 20), card('b', 20, 100)];
		expect(stackMark(column, 'column', 90, { w: 140, h: 180 })).toEqual({ a: { x: 20, y: 90 }, b: { x: 120, y: 90 } });
		expect(stackMark([], 'column', 90, { w: 300, h: 200 })).toEqual({ a: { x: 20, y: 20 }, b: { x: 280, y: 20 } });
	});
});

describe('a drop over a thing in a line', () => {
	test('lands on it in the middle, and beside it by its edges', () => {
		const box = card('a', 100, 40, 200, 80);
		expect(stackDropOnto(box, 'row', 200)).toBe(true);
		expect(stackDropOnto(box, 'row', 120)).toBe(false);
		expect(stackDropOnto(box, 'row', 280)).toBe(false);
		expect(stackDropOnto(box, 'column', 80)).toBe(true);
		expect(stackDropOnto(box, 'column', 45)).toBe(false);
		expect(stackDropOnto(box, 'column', 115)).toBe(false);
	});
});

describe('settling', () => {
	test('a row places what it holds in order and fits it', () => {
		const plan = settleStacks([area('f', 'row', [card('b', 200, 90), card('a', 30, 10)])]);
		expect(plan.moves.get('a')).toEqual({ x: 20, y: 20 });
		expect(plan.moves.get('b')).toEqual({ x: 140, y: 20 });
		expect(plan.sizes.get('f')).toEqual({ w: 260, h: 100 });
	});

	test('a settled area asks for nothing', () => {
		const plan = settleStacks([area('f', 'row', [card('a', 20, 20), card('b', 140, 20)], { x: 5, y: 5, w: 260, h: 100 })]);
		expect(plan.moves.size).toBe(0);
		expect(plan.sizes.size).toBe(0);
	});

	test('freeform and empty areas are left alone', () => {
		const plan = settleStacks([area('f', 'free', [card('a', 900, 900)]), area('e', 'column', [])]);
		expect(plan.moves.size).toBe(0);
		expect(plan.sizes.size).toBe(0);
	});

	test('things let go together take one place in the line', () => {
		// c and d were dropped as one, their shared middle between a and b; apart, d's own middle would put it last.
		const together = { x: 130, y: 200 };
		const plan = settleStacks([area('f', 'row', [card('a', 20, 20), card('b', 140, 20), { ...card('c', 30, 200), order: together }, { ...card('d', 400, 200), order: together }])]);
		expect(plan.moves.get('c')).toEqual({ x: 140, y: 20 });
		expect(plan.moves.get('d')).toEqual({ x: 260, y: 20 });
		expect(plan.moves.get('b')).toEqual({ x: 380, y: 20 });
		expect(plan.sizes.get('f')).toEqual({ w: 500, h: 100 });
	});

	test('areas inside areas each keep their own layout, and changes ripple up', () => {
		const inner = area('inner', 'column', [card('x', 0, 0), card('y', 0, 5)], { x: 140, y: 20, w: 50, h: 50 });
		const outer = area('outer', 'row', [card('a', 20, 20), inner, card('z', 500, 20)]);
		const top = area('top', 'column', [outer, card('n', 0, 900)]);
		const plan = settleStacks([top]);
		// The column is two cards tall.
		expect(plan.sizes.get('inner')).toEqual({ w: 140, h: 180 });
		expect(plan.moves.get('y')).toEqual({ x: 20, y: 100 });
		// It sits under the room its name takes, and z stands after its new width.
		expect(plan.moves.get('inner')).toEqual({ x: 140, y: 20 + STACK_LABEL });
		expect(plan.moves.get('z')).toEqual({ x: 300, y: 20 });
		expect(plan.sizes.get('outer')).toEqual({ w: 420, h: 180 + STACK_LABEL + 40 });
		// The area above takes the row's new size, and what follows it moves down.
		expect(plan.moves.get('outer')).toEqual({ x: 20, y: 20 + STACK_LABEL });
		expect(plan.moves.get('n')).toEqual({ x: 20, y: 20 + STACK_LABEL + 252 + 20 });
		expect(plan.sizes.get('top')).toEqual({ w: 460, h: 20 + STACK_LABEL + 252 + 20 + 60 + 20 });
	});

	test('a freeform area grows to keep a stack that grew inside its edges', () => {
		const inner = area('inner', 'row', [card('a', 0, 0), card('b', 0, 0), card('c', 0, 0)], { x: 100, y: 100, w: 140, h: 100 });
		const quiet = area('quiet', 'row', [card('q', 20, 20)], { x: 10, y: 10, w: 140, h: 100 });
		const plan = settleStacks([area('outer', 'free', [inner, quiet, card('far', 2000, 2000)], { x: 0, y: 0, w: 300, h: 300 })]);
		expect(plan.sizes.get('inner')).toEqual({ w: 380, h: 100 });
		// Wider for the stack that grew; not for the card that was already past the edge.
		expect(plan.sizes.get('outer')).toEqual({ w: 500, h: 300 });
		expect(plan.moves.has('inner')).toBe(false);
	});
});
