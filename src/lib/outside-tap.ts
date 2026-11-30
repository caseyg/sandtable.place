/**
 * Closes a popup on a finger's tap outside it where no click follows the tap.
 *
 * ui-sdk closes a popup for a mouse on the press, and for a finger on the click that follows a
 * tap, so that a scroll that starts outside doesn't close it. A surface that cancels its touches,
 * as the tldraw canvas does, never sends that click, so a tap on it left the popup open. This
 * listens for the tap itself and tells of one that was cancelled; taps that do send a click are
 * left to ui-sdk.
 */

/** How far a finger may wander and still have tapped, as ui-sdk has it. */
const SLOP = 10;

interface Point { x: number; y: number }

interface TouchLike { defaultPrevented: boolean; changedTouches: ArrayLike<{ clientX: number; clientY: number }> }

/** Whether a touch that began at `from` and ended as `event` was a tap no click will follow. */
export function cancelledTap(from: Point | undefined, startCancelled: boolean, event: TouchLike): boolean {
	const touch = event.changedTouches[0];
	if (!from || !touch) return false;
	if (!startCancelled && !event.defaultPrevented) return false;
	return Math.hypot(touch.clientX - from.x, touch.clientY - from.y) <= SLOP;
}

/**
 * Calls `close` for such a tap that lands outside every element matching `inside` (the popup and
 * its button). Returns what stops listening.
 */
export function closeOnOutsideTap(inside: string, close: () => void, win: Window = window): () => void {
	let from: Point | undefined;
	let startCancelled = false;
	const outside = (event: Event) => !event.composedPath().some((hop) => hop instanceof Element && hop.matches(inside));
	// Bubble phase on the window: by then whoever cancels the touch has.
	const start = (event: TouchEvent) => {
		const touch = event.touches.length === 1 ? event.touches[0] : undefined;
		from = touch && outside(event) ? { x: touch.clientX, y: touch.clientY } : undefined;
		startCancelled = event.defaultPrevented;
	};
	const end = (event: TouchEvent) => {
		const tapped = cancelledTap(from, startCancelled, event);
		from = undefined;
		if (tapped) close();
	};
	const cancel = () => (from = undefined);
	win.addEventListener('touchstart', start, { passive: true });
	win.addEventListener('touchend', end, { passive: true });
	win.addEventListener('touchcancel', cancel, { passive: true });
	return () => {
		win.removeEventListener('touchstart', start);
		win.removeEventListener('touchend', end);
		win.removeEventListener('touchcancel', cancel);
	};
}
