import { describe, expect, test } from 'bun:test';
import { cleanReorganize, parseReorganize, reorganizeChanges, reorganizePrompt, type ReorganizeRequest } from '../src/lib/reorganize';
import { contextItems, selectionMore } from '../src/lib/table-menus';
import { AI_FEATURES, cleanAiChoice } from '../src/lib/ai-features';

/** A small part of the Infrastructure WG branch of Casey's call (2026-12-04), as it was mapped live. */
const request: ReorganizeRequest = {
	notes: [
		{ id: 'wg', text: 'Infrastructure WG' },
		{ id: 'res', text: 'Meeting rescheduled' },
		{ id: 'freq', text: 'Meeting frequency' },
		{ id: 'two', text: 'Every two weeks' },
		{ id: 'hol', text: 'Holidays caused gap' },
		{ id: 'po', text: 'Project overview' },
		{ id: 'next', text: 'Next steps' },
		{ id: 'kan', text: 'Shared Kanban board' },
		{ id: 'unf', text: 'Unfamiliar with Kanban' },
		{ id: 'vid', text: 'Video issues' }
	],
	links: [
		{ from: 'wg', to: 'res' }, { from: 'res', to: 'freq' }, { from: 'freq', to: 'two' }, { from: 'res', to: 'hol' },
		{ from: 'wg', to: 'po' }, { from: 'po', to: 'next' }, { from: 'wg', to: 'kan' }, { from: 'wg', to: 'unf' }, { from: 'wg', to: 'vid' }
	]
};

describe('reorganize', () => {
	test('the model is shown the part as an outline with short ids, in reading order', () => {
		const { user, ids } = reorganizePrompt(request);
		expect(user).toContain('- n1: Infrastructure WG\n  - n2: Meeting rescheduled\n    - n3: Meeting frequency\n      - n4: Every two weeks\n    - n5: Holidays caused gap');
		expect(ids.get('n9')).toBe('unf');
	});

	test('its outline comes back as lines: notes re-hung, headings added', () => {
		const { ids } = reorganizePrompt(request);
		const reply = `- n1: Infrastructure WG
  - +: Meeting schedule
    - n2: Meeting rescheduled
      - n5: Holidays caused gap
    - n3: Meeting frequency
      - n4: Every two weeks
  - n6: Project overview
    - n7: Next steps
  - n8: Shared Kanban board
    - n9: Unfamiliar with Kanban
  - n10: Video issues`;
		const lines = parseReorganize(reply, request, ids)!;
		expect(lines).toEqual([
			{ id: 'wg', under: null },
			{ id: 'new1', under: 'wg', text: 'Meeting schedule' },
			{ id: 'res', under: 'new1' },
			{ id: 'hol', under: 'res' },
			{ id: 'freq', under: 'new1' },
			{ id: 'two', under: 'freq' },
			{ id: 'po', under: 'wg' },
			{ id: 'next', under: 'po' },
			{ id: 'kan', under: 'wg' },
			{ id: 'unf', under: 'kan' },
			{ id: 'vid', under: 'wg' }
		]);
		expect(reorganizeChanges(request, lines)).toBe(true);
	});

	test('a heading that says what a note under it says gives way to that note (Llama put "+: Project Overview" over "Project overview")', () => {
		const { ids } = reorganizePrompt(request);
		const lines = parseReorganize(`- n1: Infrastructure WG\n  - +: Kanban Board\n    - n8: Shared Kanban board\n    - n9: Unfamiliar with Kanban\n  - +: Project Overview\n    - n6: Project overview\n    - n7: Next steps`, request, ids)!;
		expect(lines.filter((line) => line.text)).toEqual([]);
		expect(lines.find((line) => line.id === 'unf')?.under).toBe('kan');
		expect(lines.find((line) => line.id === 'next')?.under).toBe('po');
	});

	test('notes left out go back where they were; unknown and repeated ids, and headings over one note, are dropped', () => {
		const { ids } = reorganizePrompt(request);
		const lines = parseReorganize(`Here is the outline:\n- n1: Infrastructure WG\n  - +: Lonely\n    - n10: Video issues\n  - n99: Made up\n  - n2: Meeting rescheduled\n  - n2: Meeting rescheduled again`, request, ids)!;
		expect(lines.map((line) => line.id).sort()).toEqual(request.notes.map((note) => note.id).sort());
		expect(lines.find((line) => line.id === 'vid')?.under).toBe('wg');
		expect(lines.find((line) => line.id === 'freq')?.under).toBe('res');
		expect(lines.some((line) => line.text)).toBe(false);
	});

	test('a reply with no outline is not an answer', () => {
		const { ids } = reorganizePrompt(request);
		expect(parseReorganize('Sorry, I can’t help with that.', request, ids)).toBeNull();
	});

	test('the same tree back changes nothing', () => {
		const lines = request.notes.map((note) => ({ id: note.id, under: request.links.find((link) => link.to === note.id)?.from ?? null }));
		expect(reorganizeChanges(request, lines)).toBe(false);
	});

	test('a request from a browser: ids and words kept, second parents and loops left out, fewer than two notes refused', () => {
		const clean = cleanReorganize({ notes: [{ id: 'shape:a', text: ' A  one ' }, { id: 'b', text: 'B' }, { id: 'c', text: '' }, { id: 'x y', text: 'bad id' }], links: [{ from: 'a', to: 'b' }, { from: 'b', to: 'a' }, { from: 'a', to: 'c' }] });
		expect(clean).toEqual({ notes: [{ id: 'a', text: 'A one' }, { id: 'b', text: 'B' }], links: [{ from: 'a', to: 'b' }] });
		expect(cleanReorganize({ notes: [{ id: 'a', text: 'A' }] })).toBeNull();
	});

	test('offered in the selection menus only where it applies', () => {
		expect(selectionMore({ reorganize: true })[0]).toMatchObject({ value: 'reorganize', label: 'Reorganize' });
		expect(selectionMore({}).some((item) => item.value === 'reorganize')).toBe(false);
		const items = contextItems({ selection: [{ id: 'a' }], tool: 'select', canUndo: false, canRedo: false, arrange: { reorganize: true } });
		expect(items.some((item) => item.value === 'select:reorganize')).toBe(true);
	});

	test('it is an AI feature of its own, off until turned on', () => {
		expect(AI_FEATURES.some((feature) => feature.id === 'reorganize')).toBe(true);
		expect(cleanAiChoice({}).reorganize).toBeUndefined();
		expect(cleanAiChoice({ reorganize: true }).reorganize).toBe(true);
	});
});

describe('reorganize keeps the top', () => {
	test('a part with one top note keeps it on top when the model puts headings above it (gpt-oss did, 2026-12-04)', () => {
		const { ids } = reorganizePrompt(request);
		const lines = parseReorganize(`- +: Meeting schedule\n  - n2: Meeting rescheduled\n  - n3: Meeting frequency\n- +: Kanban\n  - n8: Shared Kanban board\n  - n9: Unfamiliar with Kanban\n- n10: Video issues`, request, ids)!;
		expect(lines[0]).toEqual({ id: 'wg', under: null });
		expect(lines.filter((line) => line.under === null)).toHaveLength(1);
		expect(lines.find((line) => line.text === 'Meeting schedule')?.under).toBe('wg');
		expect(lines.find((line) => line.id === 'vid')?.under).toBe('wg');
	});
});
