import { describe, expect, test } from 'bun:test';
import { parseHTML } from 'linkedom';
import { freshenOnReturn, midEdit } from '../src/lib/fresh-page';

/** A stand-in for the page: its visibility, what has focus, and the listeners set on it. */
function page(html = '<button id="b">Go</button>') {
	const { document } = parseHTML(`<html><body>${html}</body></html>`);
	const listeners = new Map<string, (event: Event) => void>();
	const on = (type: string, listener: unknown) => void listeners.set(type, listener as (event: Event) => void);
	const off = (type: string) => void listeners.delete(type);
	const state = { visibilityState: 'hidden' as DocumentVisibilityState, activeElement: null as Element | null, reloads: 0 };
	const doc = { get visibilityState() { return state.visibilityState; }, get activeElement() { return state.activeElement; }, addEventListener: on, removeEventListener: off };
	const win = { addEventListener: on, removeEventListener: off };
	return { document, listeners, state, options: { doc: doc as unknown as Document, win: win as unknown as Window, reload: () => void state.reloads++ } };
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('a tab left open across a deploy', () => {
	test('loads again when it is come back to, and only then', async () => {
		const { listeners, state, options } = page();
		let deployed = false, asked = 0;
		const stop = freshenOnReturn(async () => (asked++, deployed), options);
		listeners.get('visibilitychange')!(new Event('visibilitychange'));
		await settle();
		expect(asked).toBe(0);
		state.visibilityState = 'visible';
		listeners.get('visibilitychange')!(new Event('visibilitychange'));
		await settle();
		expect([asked, state.reloads]).toEqual([1, 0]);
		deployed = true;
		listeners.get('pageshow')!(Object.assign(new Event('pageshow'), { persisted: true }));
		await settle();
		expect([asked, state.reloads]).toEqual([2, 1]);
		stop();
		expect(listeners.size).toBe(0);
	});

	test('stays as it is while something is being typed, or when the check fails', async () => {
		const { document, listeners, state, options } = page('<textarea id="t"></textarea><div contenteditable="true"><p id="p">Words</p></div><input id="c" type="checkbox"><button id="b">Go</button>');
		state.visibilityState = 'visible';
		freshenOnReturn(async () => true, options);
		for (const id of ['t', 'p']) {
			state.activeElement = document.getElementById(id);
			listeners.get('visibilitychange')!(new Event('visibilitychange'));
			await settle();
		}
		expect(state.reloads).toBe(0);
		expect(midEdit(document.getElementById('c'))).toBe(false);
		expect(midEdit(document.getElementById('b'))).toBe(false);
		expect(midEdit(null)).toBe(false);
		const offline = page();
		offline.state.visibilityState = 'visible';
		freshenOnReturn(async () => { throw new Error('offline'); }, offline.options);
		offline.listeners.get('visibilitychange')!(new Event('visibilitychange'));
		await settle();
		expect(offline.state.reloads).toBe(0);
	});
});
