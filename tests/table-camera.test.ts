import { describe, expect, test } from 'bun:test';
import { CAMERA_CHOICES, followStep, keepCamera, keptCamera, panTo } from '../src/lib/table-camera';

const view = { minX: 0, minY: 0, maxX: 1000, maxY: 800 };
const box = (x: number, y: number, w = 200, h = 100) => ({ minX: x, minY: y, maxX: x + w, maxY: y + h });

describe('the tables camera setting', () => {
	test('follows unless something else was kept', () => {
		const kept = new Map<string, string>();
		const storage = { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: (key: string) => void kept.delete(key) };
		expect(keptCamera(storage)).toBe('follow');
		keepCamera('stay', storage);
		expect(keptCamera(storage)).toBe('stay');
		keepCamera('fit', storage);
		expect(keptCamera(storage)).toBe('fit');
		keepCamera('follow', storage);
		expect(kept.size).toBe(0);
		kept.set('tables-camera', 'sideways');
		expect(keptCamera(storage)).toBe('follow');
	});

	test('every choice has a name and its own icon', () => {
		expect(CAMERA_CHOICES.map((choice) => choice.value)).toEqual(['fit', 'follow', 'stay']);
		expect(new Set(CAMERA_CHOICES.map((choice) => choice.icon)).size).toBe(3);
		expect(CAMERA_CHOICES.every((choice) => choice.label && choice.icon !== 'fit')).toBe(true);
	});
});

describe('following', () => {
	test('leaves the view alone when the thing is in it', () => {
		expect(followStep(view, box(300, 300), 40, 140)).toBeNull();
	});
	test('pans only as far as it takes', () => {
		expect(followStep(view, box(900, 300), 40, 140)).toEqual({ dx: 140, dy: 0 });
		expect(followStep(view, box(-100, -50), 40, 140)).toEqual({ dx: -140, dy: -90 });
	});
	test('keeps clear of the bars along the bottom', () => {
		expect(followStep(view, box(300, 650), 40, 140)).toEqual({ dx: 0, dy: 90 });
	});
	test('zooms out for what has outgrown the view', () => {
		expect(followStep(view, box(0, 0, 2000, 300), 40, 140)).toBe('zoom');
		expect(followStep(view, box(0, 0, 300, 700), 40, 140)).toBe('zoom');
	});
});

describe('following the newest block', () => {
	test('leaves the view alone when the block is in it', () => {
		expect(panTo(view, box(300, 300), 40, 140)).toBeNull();
	});
	test('pans only as far as it takes', () => {
		expect(panTo(view, box(900, 300), 40, 140)).toEqual({ dx: 140, dy: 0 });
		expect(panTo(view, box(300, 650), 40, 140)).toEqual({ dx: 0, dy: 90 });
	});
	test('never zooms: a block taller than the view shows its end, one wider its start', () => {
		expect(panTo(view, box(300, 0, 300, 1000), 40, 140)).toEqual({ dx: 0, dy: 340 });
		expect(panTo(view, box(-500, 300, 2000, 100), 40, 140)).toEqual({ dx: -540, dy: 0 });
	});
});
