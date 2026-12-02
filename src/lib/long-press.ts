/**
 * A context menu for something that is also a link: a right-click with a mouse, and a long press
 * with a finger or pen. iPhones and iPads send no `contextmenu` for a long press, so a press held
 * still for half a second counts as one; Android sends one too, and it is only answered once. The
 * tap that ends a long press doesn't follow the link.
 *
 * Give the element `-webkit-touch-callout: none` too, or iOS shows its own link preview instead.
 */
import type { ActionReturn } from 'svelte/action';

export interface LongPressOptions {
	/** Opens the menu at this point in the viewport; `touch` when a finger (or pen) was held there, not a right-click. */
	onmenu: (point: { x: number; y: number; touch: boolean }) => void;
	/** Off: right-clicks and long presses are the browser's again. */
	enabled?: boolean;
}

/** How long a finger rests before it counts as a long press, and how far it may wander. */
export const LONG_PRESS_MS = 500;
const SLOP = 10;

export function longPress(node: HTMLElement, options: LongPressOptions): ActionReturn<LongPressOptions> {
	let current = options;
	let timer: ReturnType<typeof setTimeout> | undefined;
	let start: { x: number; y: number } | null = null;
	/** When the last long press opened the menu: its `contextmenu` and click are swallowed. */
	let pressedAt = 0;

	const cancel = () => {
		clearTimeout(timer);
		timer = undefined;
		start = null;
	};

	function onpointerdown(event: PointerEvent) {
		if (current.enabled === false || event.pointerType === 'mouse' || !event.isPrimary) return;
		cancel();
		start = { x: event.clientX, y: event.clientY };
		const at = start;
		timer = setTimeout(() => {
			timer = undefined;
			pressedAt = Date.now();
			navigator.vibrate?.(10);
			current.onmenu({ ...at, touch: true });
		}, LONG_PRESS_MS);
	}

	function onpointermove(event: PointerEvent) {
		if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > SLOP) cancel();
	}

	function oncontextmenu(event: MouseEvent) {
		if (current.enabled === false) return;
		event.preventDefault();
		// Android's own long-press event, after ours already opened the menu.
		if (Date.now() - pressedAt < 1500) return;
		cancel();
		// Android sends this for a held finger before ours fires: the pointer that pressed tells which.
		current.onmenu({ x: event.clientX, y: event.clientY, touch: !!start });
	}

	// Lifting the finger after a long press sends no click: the link isn't followed, and the menu that
	// just opened isn't closed by a tap that seems to land outside it.
	function ontouchend(event: TouchEvent) {
		if (Date.now() - pressedAt < 1500 && event.cancelable) event.preventDefault();
	}

	function onclick(event: MouseEvent) {
		if (Date.now() - pressedAt > 1500) return;
		pressedAt = 0;
		event.preventDefault();
		event.stopPropagation();
	}

	node.addEventListener('pointerdown', onpointerdown);
	node.addEventListener('pointermove', onpointermove);
	node.addEventListener('pointerup', cancel);
	node.addEventListener('pointercancel', cancel);
	node.addEventListener('pointerleave', cancel);
	node.addEventListener('contextmenu', oncontextmenu);
	node.addEventListener('touchend', ontouchend, { passive: false });
	node.addEventListener('click', onclick, true);
	return {
		update(next) {
			current = next;
			if (next.enabled === false) cancel();
		},
		destroy() {
			cancel();
			node.removeEventListener('pointerdown', onpointerdown);
			node.removeEventListener('pointermove', onpointermove);
			node.removeEventListener('pointerup', cancel);
			node.removeEventListener('pointercancel', cancel);
			node.removeEventListener('pointerleave', cancel);
			node.removeEventListener('contextmenu', oncontextmenu);
			node.removeEventListener('touchend', ontouchend);
			node.removeEventListener('click', onclick, true);
		}
	};
}
