import { describe, expect, test } from 'bun:test';
import { cleanRevise, cleanSort, groupedLines, parseSort, reorganizeParts, revisePrompt, reviseSortPrompt, sortPrompt, splitPart, treesOf, type ReorganizeLine, type ReorganizeRequest } from '../src/lib/reorganize';
import { contextItems } from '../src/lib/table-menus';

/** A made-up planning call mapped live: its subjects split across trees. */
const call: ReorganizeRequest = {
	notes: [
		{ id: 'venue', text: 'Venue' },
		{ id: 'hall', text: 'Church hall booked' },
		{ id: 'robin', text: 'Robin' },
		{ id: 'robinjob', text: 'Runs the food bank' },
		{ id: 'budget', text: 'Budget' },
		{ id: 'grant', text: 'Small grant applied for' },
		{ id: 'sam', text: 'Sam' },
		{ id: 'samjob', text: 'New to the group' },
		{ id: 'chairs', text: 'Need forty chairs' },
		{ id: 'people', text: 'People' }
	],
	links: [
		{ from: 'venue', to: 'hall' }, { from: 'robin', to: 'robinjob' }, { from: 'budget', to: 'grant' }, { from: 'sam', to: 'samjob' }
	]
};

describe('reorganizing in parts', () => {
	test('the trees are shown with their size and first notes, and come back sorted', () => {
		const trees = treesOf(call);
		expect(trees.map((tree) => tree.id)).toEqual(['venue', 'robin', 'budget', 'sam', 'chairs', 'people']);
		expect(trees[0]).toEqual({ id: 'venue', text: 'Venue', size: 2, under: ['Church hall booked'] });
		const { user, ids } = sortPrompt(trees);
		expect(user).toContain('- t1 (2 notes): Venue\n  - Church hall booked');
		const groups = parseSort(`- +: Who's coming\n  - t6\n  - t2\n  - t4\n- +: Practicalities\n  - t1\n  - [t5]\n  - t1\n- t3`, trees, ids);
		expect(groups).toEqual([{ heading: 'Who\'s coming', trees: ['people', 'robin', 'sam'] }, { heading: 'Practicalities', trees: ['venue', 'chairs'] }, { trees: ['budget'] }]);
	});

	test('trees left out each stand alone, and a subject over one tree loses its heading', () => {
		const trees = treesOf(call);
		const { ids } = sortPrompt(trees);
		const groups = parseSort(`- +: Money\n  - t3\n- +: People\n  - t2\n  - t4`, trees, ids)!;
		expect(groups).toEqual([{ trees: ['budget'] }, { heading: 'People', trees: ['robin', 'sam'] }, { trees: ['venue'] }, { trees: ['chairs'] }, { trees: ['people'] }]);
		expect(parseSort('No idea', trees, ids)).toBeNull();
	});

	test('sorted trees hang under their subject, or under the tree that names it', () => {
		const lines = groupedLines(call, [{ heading: 'People', trees: ['people', 'robin', 'sam'] }, { heading: 'Practicalities', trees: ['venue', 'chairs', 'budget'] }])!;
		const under = Object.fromEntries(lines.map((line) => [line.text ?? line.id, line.under]));
		// "People" is already a note: it takes the heading's place.
		expect(under.people).toBeNull();
		expect(under.robin).toBe('people');
		expect(under.sam).toBe('people');
		expect(under.Practicalities).toBeNull();
		const practical = lines.find((line) => line.text === 'Practicalities')!.id;
		expect(under.venue).toBe(practical);
		expect(under.budget).toBe(practical);
		// Within a tree nothing moves.
		expect(under.hall).toBe('venue');
		expect(under.grant).toBe('budget');
	});

	test('a tree too big for one question is split by its branches, its top note in each part', () => {
		const notes = [{ id: 'top', text: 'Top' }];
		const links: { from: string; to: string }[] = [];
		for (let branch = 0; branch < 5; branch++) {
			notes.push({ id: `b${branch}`, text: `Branch ${branch}` });
			links.push({ from: 'top', to: `b${branch}` });
			for (let leaf = 0; leaf < 3; leaf++) {
				notes.push({ id: `b${branch}l${leaf}`, text: `Leaf ${leaf}` });
				links.push({ from: `b${branch}`, to: `b${branch}l${leaf}` });
			}
		}
		const parts = splitPart({ notes, links }, 9);
		expect(parts.map((part) => part.notes.map((note) => note.id)[0])).toEqual(['top', 'top', 'top']);
		expect(parts.map((part) => part.notes.length)).toEqual([9, 9, 5]);
		// Every note is in a part, the top note in each.
		expect(new Set(parts.flatMap((part) => part.notes.map((note) => note.id))).size).toBe(notes.length);
		for (const part of parts) for (const link of part.links) expect(part.notes.some((note) => note.id === link.from) && part.notes.some((note) => note.id === link.to)).toBe(true);
		// A branch bigger than a part splits under its own top note.
		const deep = splitPart({ notes, links }, 3);
		expect(deep.every((part) => part.notes.length <= 3)).toBe(true);
		expect(deep[0].notes.map((note) => note.id)).toEqual(['b0', 'b0l0', 'b0l1']);
	});

	test('a run sorts first, applies that at once, then each subject as it lands, with one place to undo to', async () => {
		const applied: { ids: string[]; first: boolean }[] = [];
		const said: string[] = [];
		// The canvas: re-reading a subject gives its tree as the sorting left it.
		let tree = call;
		const result = await reorganizeParts(call, {
			sort: async () => [{ heading: 'People', trees: ['people', 'robin', 'sam'] }, { heading: 'Practicalities', trees: ['venue', 'chairs', 'budget'] }],
			ask: async (part) => ({ lines: part.notes.map((note, index): ReorganizeLine => ({ id: note.id, under: index ? part.notes[0].id : null })) }),
			apply: (part, lines, first) => {
				applied.push({ ids: part.notes.map((note) => note.id), first });
				if (part === call) tree = { notes: [...call.notes, { id: 'H1', text: 'Practicalities' }], links: lines.flatMap((line) => (line.under ? [{ from: line.under === 'new2' ? 'H1' : line.under, to: line.id === 'new2' ? 'H1' : line.id }] : [])) };
				return lines.filter((line) => line.text !== undefined).map(() => 'H1');
			},
			read: (id) => {
				const keep = new Set([id]);
				for (let grew = true; grew; ) { grew = false; for (const link of tree.links) if (keep.has(link.from) && !keep.has(link.to)) { keep.add(link.to); grew = true; } }
				const notes = tree.notes.filter((note) => keep.has(note.id));
				return notes.length ? { notes: [...notes.filter((note) => note.id === id), ...notes.filter((note) => note.id !== id)], links: tree.links.filter((link) => keep.has(link.to)) } : null;
			},
			progress: ({ stage, done, parts }) => said.push(stage === 'sorting' ? 'sorting' : `${done}/${parts}`)
		});
		expect(said).toEqual(['sorting', '0/2', '1/2', '2/2']);
		expect(applied[0]).toEqual({ ids: call.notes.map((note) => note.id), first: true });
		expect(applied.slice(1).every((one) => !one.first)).toBe(true);
		expect(applied.slice(1).map((one) => one.ids[0]).sort()).toEqual(['H1', 'people']);
		expect(result).toMatchObject({ changed: true, subjects: 2, parts: 2, failed: 0 });
	});

	test('Stop ends a run between parts', async () => {
		const stop = new AbortController();
		const run = reorganizeParts(call, {
			sort: async () => { stop.abort(); return [{ trees: ['venue'] }]; },
			ask: async () => ({ lines: [] }),
			apply: () => [],
			read: () => null,
			progress: () => {},
			signal: stop.signal
		});
		await expect(run).rejects.toThrow();
	});

	test('trees to sort are cleaned as they arrive', () => {
		expect(cleanSort({ trees: [{ id: 'shape:a', text: ' One ', size: 3, under: ['x', 4] }, { id: 'bad id!', text: 'x' }, { id: 'b', text: 'Two' }] })).toEqual([
			{ id: 'a', text: 'One', size: 3, under: ['x'] },
			{ id: 'b', text: 'Two', size: 1, under: [] }
		]);
		expect(cleanSort({ trees: [{ id: 'a', text: 'One' }] })).toBeNull();
	});

	test('the whole table can be reorganized from the table menu when the feature is on', () => {
		const base = { selection: [], tool: 'select', canUndo: false, canRedo: false };
		expect(contextItems({ ...base, reorganize: true }).some((item) => item.value === 'reorganize')).toBe(true);
		expect(contextItems(base).some((item) => item.value === 'reorganize')).toBe(false);
	});
});

describe('asking again with feedback', () => {
	test('the last outline and what was said go with the question', () => {
		const lines: ReorganizeLine[] = [{ id: 'new1', under: null, text: 'People' }, { id: 'robin', under: 'new1' }, { id: 'robinjob', under: 'robin' }];
		const { user } = revisePrompt(call, { feedback: 'Put Sam with Robin', previous: lines });
		expect(user).toContain('Your last answer was:\n- +: People\n  - n3\n    - n4');
		expect(user).toContain('The person looked at it on their table and said: "Put Sam with Robin"');
		// For a part of a whole table, only what was said.
		expect(revisePrompt(call, { feedback: 'Fewer headings' }).user).toMatch(/said: "Fewer headings"\nReply again/);
		expect(revisePrompt(call).user).not.toContain('said');
	});

	test('sorted subjects come back as the model wrote them', () => {
		const trees = treesOf(call);
		const { user } = reviseSortPrompt(trees, { feedback: 'Budget goes with the venue', previous: [{ heading: 'People', trees: ['people', 'robin'] }, { trees: ['budget'] }] });
		expect(user).toContain('Your last answer was:\n- +: People\n  - t6\n  - t2\n- t3');
	});

	test('feedback is cleaned as it arrives, and left out when empty', () => {
		expect(cleanRevise({ revise: { feedback: '  ' } })).toBeUndefined();
		expect(cleanRevise({})).toBeUndefined();
		expect(cleanRevise({ revise: { feedback: 'More  headings', previous: [{ id: 'shape:a', under: null, text: 'X' }, { id: 'bad id', under: null }, { id: 'b', under: 'a' }] } })).toEqual({ feedback: 'More headings', previous: [{ id: 'a', under: null, text: 'X' }, { id: 'b', under: 'a' }] });
		expect(cleanRevise({ revise: { feedback: 'f', previous: [{ heading: 'H', trees: ['shape:a', 3] }] } })).toEqual({ feedback: 'f', previous: [{ heading: 'H', trees: ['a'] }] });
	});
});
