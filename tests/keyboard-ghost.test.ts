import { describe, expect, test } from 'bun:test';
import { keyboardGhost } from '../src/lib/keyboard-ghost';

describe('keyboardGhost', () => {
	const full = { width: 402, full: 780 };

	test('a first reading is the full height', () => {
		expect(keyboardGhost(null, { width: 402, height: 780, typing: false })).toEqual({ state: full, ghost: 0 });
	});

	test('a shorter window while typing is the keyboard, and is left alone', () => {
		expect(keyboardGhost(full, { width: 402, height: 420, typing: true }).ghost).toBe(0);
	});

	test('a window still short once typing has stopped gets its height back', () => {
		expect(keyboardGhost(full, { width: 402, height: 420, typing: false })).toEqual({ state: full, ghost: 360 });
	});

	test('the browser’s own bars coming and going are not a keyboard', () => {
		expect(keyboardGhost(full, { width: 402, height: 700, typing: false }).ghost).toBe(0);
	});

	test('a taller window becomes the full height', () => {
		expect(keyboardGhost(full, { width: 402, height: 820, typing: false }).state.full).toBe(820);
	});

	test('a turned phone starts again', () => {
		expect(keyboardGhost(full, { width: 874, height: 360, typing: false })).toEqual({ state: { width: 874, full: 360 }, ghost: 0 });
	});

	test('the height comes back by itself', () => {
		expect(keyboardGhost(full, { width: 402, height: 780, typing: false }).ghost).toBe(0);
	});
});
