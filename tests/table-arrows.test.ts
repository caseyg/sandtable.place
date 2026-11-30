import { describe, expect, test } from 'bun:test';
import { ARROW_HOME_SLACK, arrowHome } from '../src/lib/table-arrows';

describe('arrowHome', () => {
	const drawn = { x: 920, y: -1860, w: 740, h: 120 };

	test('an arrow kept in the box it is drawn in stays', () => {
		expect(arrowHome({ x: 1000, y: -1800 }, drawn)).toBeNull();
		expect(arrowHome({ x: 920, y: -1860 }, drawn)).toBeNull();
	});

	test('an arrow kept just outside its box stays', () => {
		expect(arrowHome({ x: 920 - ARROW_HOME_SLACK, y: -1800 }, drawn)).toBeNull();
	});

	test('an arrow left far behind goes to the middle of its box', () => {
		// The first table that would not open: kept at 252, 392 and drawn 2,250 points above.
		expect(arrowHome({ x: 252, y: 392 }, drawn)).toEqual({ x: 1290, y: -1800 });
	});

	test('once home it stays', () => {
		const home = arrowHome({ x: 252, y: 392 }, drawn)!;
		expect(arrowHome(home, drawn)).toBeNull();
	});

	test('a box that cannot be measured moves nothing', () => {
		expect(arrowHome({ x: 0, y: 0 }, { x: NaN, y: 0, w: 10, h: 10 })).toBeNull();
	});
});
