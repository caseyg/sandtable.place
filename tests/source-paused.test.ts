import { describe, expect, test } from 'bun:test';
import { namesList, pausedSources, type SourceStatus } from '../src/lib/source-status';

const status = (name: string, linked: boolean, configured: boolean): SourceStatus => ({ source: name.toLowerCase(), name, icon: '', linked, configured, documents: 0, private: 0, highlights: 0, withText: 0, syncing: false, everything: false });

describe('linked sources nothing new comes from', () => {
	test('are those linked without what copying needs', () => {
		const paused = pausedSources([status('Are.na', true, false), status('Bluesky', true, true), status('Raindrop', true, false), status('Readwise', false, false)]);
		expect(paused.map((one) => one.name)).toEqual(['Are.na', 'Raindrop']);
	});

	test('are named as a list', () => {
		expect(namesList(['Raindrop'])).toBe('Raindrop');
		expect(namesList(['Are.na', 'Raindrop'])).toBe('Are.na and Raindrop');
		expect(namesList(['Are.na', 'Raindrop', 'Readwise'])).toBe('Are.na, Raindrop and Readwise');
	});
});
