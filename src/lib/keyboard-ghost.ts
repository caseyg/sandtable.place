/**
 * Gives a full-window surface its height back when a phone's keyboard has gone but the browser
 * still lays the page out as if it were there.
 *
 * iPhone Safari sometimes keeps the shorter window after the keyboard closes (a field opened and
 * closed in quick succession does it): everything pinned to the window's edges then ends halfway
 * down, over a blank lower half, until the page is reloaded. A page that can't scroll has no way
 * out of it. This watches the height a pinned box really gets, and while no field is being typed
 * in and that height is well short of what the window had, it puts the missing height in
 * `--keyboard-ghost` on the root element for the surface to add to its bottom edge.
 */

/** Shorter than the window was by more than this is a keyboard's worth, not a browser bar's. */
export const GHOST_THRESHOLD = 150;

export interface GhostState {
	/** The width the full height was measured at: a turned phone or a resized window starts again. */
	width: number;
	/** The tallest a pinned box has been at this width. */
	full: number;
}

export interface GhostReading {
	width: number;
	/** The height a box pinned to the window's four edges has now. */
	height: number;
	/** A field is being typed in, so the keyboard may rightly be up. */
	typing: boolean;
}

/** The height to give back, and what to remember for the next reading. */
export function keyboardGhost(state: GhostState | null, reading: GhostReading): { state: GhostState; ghost: number } {
	const fresh = !state || state.width !== reading.width;
	const full = fresh ? reading.height : Math.max(state.full, reading.height);
	const missing = full - reading.height;
	return { state: { width: reading.width, full }, ghost: !reading.typing && missing > GHOST_THRESHOLD ? missing : 0 };
}

function typing(): boolean {
	const active = document.activeElement;
	if (!(active instanceof HTMLElement)) return false;
	return active.isContentEditable || active.tagName === 'TEXTAREA' || (active.tagName === 'INPUT' && !/^(button|checkbox|radio|range|file|color|submit|reset)$/.test((active as HTMLInputElement).type));
}

/** Watches for the ghost of a keyboard on a touch device. Returns a function that stops watching. */
export function watchKeyboardGhost(): () => void {
	if (typeof window === 'undefined' || !window.matchMedia('(pointer: coarse)').matches) return () => {};

	const root = document.documentElement;
	const probe = document.createElement('div');
	probe.style.cssText = 'position:fixed;inset:0;visibility:hidden;pointer-events:none;z-index:-1';
	probe.setAttribute('aria-hidden', 'true');
	document.body.appendChild(probe);

	let state: GhostState | null = null;
	let ghost = 0;
	const timers = new Set<ReturnType<typeof setTimeout>>();

	const read = () => {
		const box = probe.getBoundingClientRect();
		const busy = typing();
		const next = keyboardGhost(state, { width: Math.round(box.width), height: Math.round(box.height), typing: busy });
		state = next.state;
		// The keyboard just closed: a scroll back to the top is what gets Safari to measure again, when it will.
		if (!busy && next.ghost && !ghost) window.scrollTo(0, 0);
		if (next.ghost === ghost) return;
		ghost = next.ghost;
		if (ghost) root.style.setProperty('--keyboard-ghost', `${ghost}px`);
		else root.style.removeProperty('--keyboard-ghost');
	};

	// The keyboard slides for a moment after focus moves, so look again once it has settled.
	const settle = () => {
		read();
		for (const delay of [120, 400, 900]) {
			const timer = setTimeout(() => {
				timers.delete(timer);
				read();
			}, delay);
			timers.add(timer);
		}
	};

	const viewport = window.visualViewport;
	window.addEventListener('resize', settle);
	viewport?.addEventListener('resize', settle);
	viewport?.addEventListener('scroll', settle);
	document.addEventListener('focusin', settle);
	document.addEventListener('focusout', settle);
	document.addEventListener('visibilitychange', settle);
	read();

	return () => {
		window.removeEventListener('resize', settle);
		viewport?.removeEventListener('resize', settle);
		viewport?.removeEventListener('scroll', settle);
		document.removeEventListener('focusin', settle);
		document.removeEventListener('focusout', settle);
		document.removeEventListener('visibilitychange', settle);
		for (const timer of timers) clearTimeout(timer);
		probe.remove();
		root.style.removeProperty('--keyboard-ghost');
	};
}
