import { describe, expect, test } from 'bun:test';
import { keepBars, keptBars, nextBars } from '../src/lib/table-bars';

function store() {
	const kept = new Map<string, string>();
	return { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: (key: string) => void kept.delete(key), kept };
}

describe('which bars float over a table', () => {
	test('the owner goes round three states', () => {
		expect(nextBars('all')).toBe('tools');
		expect(nextBars('tools')).toBe('none');
		expect(nextBars('none')).toBe('all');
	});
	test('a visitor, who has no tools, goes between all and none', () => {
		expect(nextBars('all', false)).toBe('none');
		expect(nextBars('none', false)).toBe('all');
		expect(nextBars('tools', false)).toBe('all');
	});
	test('the choice is kept on the device, and all is the absence of one', () => {
		const storage = store();
		expect(keptBars(storage)).toBe('all');
		keepBars('none', storage);
		expect(keptBars(storage)).toBe('none');
		keepBars('all', storage);
		expect(storage.kept.size).toBe(0);
	});
	test('anything else kept under the name reads as all', () => {
		const storage = store();
		storage.setItem('tables-bars', 'sideways');
		expect(keptBars(storage)).toBe('all');
		expect(keptBars({ getItem: () => { throw new Error('blocked'); } })).toBe('all');
	});
});
