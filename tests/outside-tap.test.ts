import { describe, expect, test } from 'bun:test';
import { cancelledTap } from '../src/lib/outside-tap';

const end = (x: number, y: number, defaultPrevented = false) => ({ defaultPrevented, changedTouches: [{ clientX: x, clientY: y }] });

describe('cancelledTap', () => {
	test('a tap whose touch was cancelled at the start', () => {
		expect(cancelledTap({ x: 10, y: 10 }, true, end(12, 11))).toBe(true);
	});
	test('a tap whose touch was cancelled at the end', () => {
		expect(cancelledTap({ x: 10, y: 10 }, false, end(10, 10, true))).toBe(true);
	});
	test('a tap that will send its click is left alone', () => {
		expect(cancelledTap({ x: 10, y: 10 }, false, end(10, 10))).toBe(false);
	});
	test('a drag is not a tap', () => {
		expect(cancelledTap({ x: 10, y: 10 }, true, end(40, 10))).toBe(false);
	});
	test('a touch that began inside, or with a second finger down', () => {
		expect(cancelledTap(undefined, true, end(10, 10))).toBe(false);
	});
});
