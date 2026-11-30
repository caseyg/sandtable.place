import { describe, expect, test } from 'bun:test';
import { followable, yields } from '../src/lib/here.svelte';
import { CHAT_MAX_LENGTH, cleanView, cleanChat, cursorColor, cursorInk, cursorRoom, cursorsAllowed, CURSOR_COLORS, parseClientMessage } from '../src/lib/cursors';

describe('cursor messages', () => {
	test('reads moves and clamps them to the page', () => {
		expect(parseClientMessage(JSON.stringify({ type: 'move', x: 0.5, y: 300 }))).toEqual({ type: 'move', x: 0.5, y: 300 });
		expect(parseClientMessage(JSON.stringify({ type: 'move', x: 4, y: -10 }))).toEqual({ type: 'move', x: 1, y: 0 });
	});

	test('reads points on a table in page space, negative ones too, within reach', () => {
		expect(parseClientMessage(JSON.stringify({ type: 'point', x: -120.5, y: 840 }))).toEqual({ type: 'point', x: -120.5, y: 840 });
		expect(parseClientMessage(JSON.stringify({ type: 'point', x: 1e12, y: -1e12 }))).toEqual({ type: 'point', x: 10_000_000, y: -10_000_000 });
		expect(parseClientMessage(JSON.stringify({ type: 'point', x: 'a', y: 1 }))).toBeNull();
	});

	test('drops anything malformed', () => {
		for (const raw of ['nope', '{}', '[]', 'null', JSON.stringify({ type: 'move', x: 'a', y: 1 }), JSON.stringify({ type: 'chat', message: 3 }), 'x'.repeat(600), 42]) {
			expect(parseClientMessage(raw)).toBeNull();
		}
	});

	test('keeps chat to one short line of text', () => {
		expect(cleanChat('  hi\nthere‮\u0007 ')).toBe('hi there ');
		expect([...cleanChat('😀'.repeat(100))].length).toBe(CHAT_MAX_LENGTH);
		expect(parseClientMessage(JSON.stringify({ type: 'chat', message: '<b>hi</b>' }))).toEqual({ type: 'chat', message: '<b>hi</b>' });
	});
});

describe('cursor rooms', () => {
	test('one room per page, whatever its trailing slash', () => {
		expect(cursorRoom('/')).toBe('/');
		expect(cursorRoom('/library/')).toBe('/library');
		expect(cursorRoom('/library')).toBe('/library');
	});

	test("the owner's tools have no cursors", () => {
		for (const path of ['/new', '/new/note', '/editor', '/account', '/2026/11/18/post/edit', '/2026/11/18/post/syndicate/']) expect(cursorsAllowed(path)).toBe(false);
		for (const path of ['/', '/library/', '/posts/', '/2026/11/18/post/', '/wiki/news']) expect(cursorsAllowed(path)).toBe(true);
	});

	test('colors are steady and readable', () => {
		expect(cursorColor('abc')).toBe(cursorColor('abc'));
		expect(CURSOR_COLORS as readonly string[]).toContain(cursorColor('xyz'));
		expect(cursorInk('#ffffff')).toBe('#1a1a1a');
		expect(cursorInk('#b26bff')).toBe('#fff');
	});
});

describe('views of a table', () => {
	test('a view is passed on with its numbers kept within reason', () => {
		expect(parseClientMessage(JSON.stringify({ type: 'view', view: { x: -120.5, y: 40, z: 0.5, w: 1280, h: 720 } }))).toEqual({ type: 'view', view: { x: -120.5, y: 40, z: 0.5, w: 1280, h: 720 } });
		expect(cleanView({ x: 1e12, y: -1e12, z: 1000, w: 1e9, h: 1e9 })).toEqual({ x: 10_000_000, y: -10_000_000, z: 64, w: 20_000, h: 20_000 });
		expect(cleanView({ x: 0, y: 0, z: 1, w: 800, h: 600, following: 'abc', extra: 'dropped' })).toEqual({ x: 0, y: 0, z: 1, w: 800, h: 600, following: 'abc' });
	});

	test('anything that is not a view is refused', () => {
		expect(parseClientMessage(JSON.stringify({ type: 'view' }))).toBeNull();
		expect(cleanView({ x: 0, y: 0, z: 0, w: 800, h: 600 })).toBeNull();
		expect(cleanView({ x: 0, y: 0, z: 1, w: 0, h: 600 })).toBeNull();
		expect(cleanView({ x: '0', y: 0, z: 1, w: 800, h: 600 })).toBeNull();
		expect(cleanView({ x: NaN, y: 0, z: 1, w: 800, h: 600 })).toBeNull();
		expect(cleanView({ x: 0, y: 0, z: 1, w: 800, h: 600, following: 'x'.repeat(101) })).toEqual({ x: 0, y: 0, z: 1, w: 800, h: 600 });
	});

	const view = { x: 0, y: 0, z: 1, w: 800, h: 600 };

	test('only people who have said what they see can be followed, in a steady order', () => {
		const cursors = { b: { color: '#fff', view }, a: { color: '#000', view }, c: { color: '#f00' } };
		expect(followable(cursors, 'b')).toEqual([{ id: 'a', color: '#000', following: false }, { id: 'b', color: '#fff', following: true }]);
		expect(followable({}, '')).toEqual([]);
	});

	test('whoever was following first gives way when the person they follow starts following them', () => {
		const leader = { color: '#fff', view: { ...view, following: 'me' } };
		expect(yields(leader, 'me', false)).toBe(true);
		// They were following already when this page began: they are the one to give way.
		expect(yields(leader, 'me', true)).toBe(false);
		expect(yields({ color: '#fff', view: { ...view, following: 'someone-else' } }, 'me', false)).toBe(false);
		expect(yields({ color: '#fff', view }, 'me', false)).toBe(false);
		expect(yields(undefined, 'me', false)).toBe(false);
	});
});
