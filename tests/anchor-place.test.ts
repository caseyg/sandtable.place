import { describe, expect, test } from 'bun:test';
import { anchorPlace } from '../src/lib/anchor-place';

describe('floating something beside a box', () => {
	const bounds = { top: 40, right: 390, bottom: 700, left: 5 };
	const size = { w: 200, h: 46 };

	test('centred above the box, a gap away', () => {
		expect(anchorPlace({ x: 100, y: 300, w: 180, h: 100 }, size, bounds, 12)).toEqual({ x: 90, y: 242, side: 'above' });
	});

	test('under the box when there is no room above', () => {
		expect(anchorPlace({ x: 100, y: 60, w: 180, h: 100 }, size, bounds, 12)).toEqual({ x: 90, y: 172, side: 'below' });
	});

	test('over the box, at the top, when it fills the space', () => {
		expect(anchorPlace({ x: 0, y: 20, w: 390, h: 700 }, size, bounds, 12)).toEqual({ x: 95, y: 40, side: 'over' });
	});

	test('kept inside the edges, sideways and down', () => {
		expect(anchorPlace({ x: 340, y: 300, w: 200, h: 50 }, size, bounds, 12).x).toBe(190);
		expect(anchorPlace({ x: -300, y: 300, w: 200, h: 50 }, size, bounds, 12).x).toBe(5);
		// A box below the bounds: as low as it may go, never under the bottom edge.
		expect(anchorPlace({ x: 100, y: 900, w: 100, h: 50 }, size, bounds, 12)).toMatchObject({ y: 654, side: 'above' });
		// A box above the bounds: at the top.
		expect(anchorPlace({ x: 100, y: -400, w: 100, h: 50 }, size, bounds, 12)).toMatchObject({ y: 40, side: 'below' });
	});

	test('wider than the bounds, it starts at their left edge', () => {
		expect(anchorPlace({ x: 100, y: 300, w: 100, h: 50 }, { w: 600, h: 46 }, bounds, 12).x).toBe(5);
	});
});
