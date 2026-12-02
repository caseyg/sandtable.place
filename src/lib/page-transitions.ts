/**
 * Moving between pages with the browser's own View Transitions.
 *
 * - Opening a table grows the picture on its card into the whole board, and leaving it shrinks the
 *   board back into that card (or, with no card in sight, lets it sink away).
 * - Any other move within the site is a short cross-fade, and so is a whole-page load
 *   (`@view-transition` in page-transitions.css), as when the site is offline.
 * - On a touch screen, a swipe in from the left edge of a table takes hold of the board: it shrinks
 *   under the finger, and letting go far enough goes back, finishing the shrink into the card.
 *
 * A browser that animates a back swipe itself (Safari, Chrome on Android) is left to it, so the page
 * never moves twice. Reduced motion keeps the cross-fade and leaves out the zoom.
 * The timing and curves are in page-transitions.css.
 */
import { onNavigate } from '$app/navigation';
import { onMount } from 'svelte';
import type { NavigationTarget } from '@sveltejs/kit';
import './page-transitions.css';

/** The name the card's picture and the board share while one turns into the other. */
const BOARD = 'table-board';
/** What a table page's board is. */
const BOARD_SELECTOR = 'main.stage';
/** What can be pressed to open a table, and whose picture the board grows out of. */
const SOURCE_SELECTOR = 'a.table-card, .new-table-card';

type Kind = 'open' | 'close' | 'page';

const isBoard = (target: NavigationTarget | null | undefined) => {
	// `/tables/draft` is the page for a table made on this device that Sandtable hasn't heard of yet.
	const route: string = target?.route.id ?? '';
	return route === '/tables/[id]' || route === '/tables/draft';
};

const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** A table page's address, the same whether or not it ends in a slash. */
const tableKey = (url: URL) => url.pathname.replace(/\/+$/, '') + url.search;

/** The card on this page that opens the table at `url`, if it is on screen. */
function cardFor(url: URL): HTMLElement | null {
	const key = tableKey(url);
	for (const card of document.querySelectorAll<HTMLAnchorElement>('a.table-card')) {
		if (tableKey(new URL(card.href)) === key) return onScreen(card) ? surfaceOf(card) : null;
	}
	return null;
}

const surfaceOf = (source: Element) => source.querySelector<HTMLElement>('.surface') ?? (source as HTMLElement);

function onScreen(element: Element) {
	const box = element.getBoundingClientRect();
	return box.bottom > 0 && box.right > 0 && box.top < innerHeight && box.left < innerWidth && box.width > 0;
}

function name(element: HTMLElement | null | undefined) {
	if (element) element.style.viewTransitionName = BOARD;
	return element ?? null;
}

function unname(...elements: (HTMLElement | null | undefined)[]) {
	for (const element of elements) if (element?.style.viewTransitionName === BOARD) element.style.viewTransitionName = '';
}

/** How long an opening table may hold the old page still while its canvas draws (ms). */
const OPEN_WAIT = 500;

/** Waits until the board shows its canvas rather than its loading outline, or `limit` ms pass. */
function boardReady(limit: number) {
	const done = () => {
		const board = document.querySelector(BOARD_SELECTOR);
		// A table new on this device draws its board only once the device's copy is read: wait for it too.
		return !!board && !board.querySelector('.table-wireframe') && !!board.querySelector('.tl-shapes, .tl-canvas');
	};
	const start = performance.now();
	return new Promise<void>((resolve) => {
		// Timers, not animation frames: the browser doesn't run those while a transition waits on its update.
		const check = () => {
			if (done() || performance.now() - start > limit) resolve();
			else setTimeout(check, 16);
		};
		check();
	});
}

/** The last card pressed, and when: a new table opens after a moment, from the card that started it. */
let pressed: { source: Element; at: number } | null = null;
/** Set when the browser is animating a back or forward swipe of its own. */
let browserAnimates = false;
/** Whether the page open now was reached from another page of the site, so going back stays here. */
let cameFromSite = false;

export function usePageTransitions() {
	onMount(() => {
		const press = (event: Event) => {
			const source = (event.target as Element | null)?.closest?.(SOURCE_SELECTOR);
			if (source) pressed = { source, at: performance.now() };
		};
		const popstate = (event: PopStateEvent) => {
			browserAnimates = Boolean((event as PopStateEvent & { hasUAVisualTransition?: boolean }).hasUAVisualTransition);
		};
		addEventListener('pointerdown', press, { capture: true });
		addEventListener('popstate', popstate, { capture: true });
		const stopSwipe = edgeSwipe();
		return () => {
			removeEventListener('pointerdown', press, { capture: true });
			removeEventListener('popstate', popstate, { capture: true });
			stopSwipe();
		};
	});

	onNavigate((navigation) => {
		const skip = browserAnimates;
		browserAnimates = false;
		cameFromSite = Boolean(navigation.from);
		if (!document.startViewTransition || navigation.willUnload || skip || !navigation.to) return;
		// A change of query on the same page (a search as it is typed) isn't a move to somewhere else.
		if (navigation.from && navigation.from.url.pathname === navigation.to.url.pathname) return;

		const opening = isBoard(navigation.to) && !isBoard(navigation.from);
		const closing = isBoard(navigation.from) && !isBoard(navigation.to);
		const zoom = !reducedMotion();
		const kind: Kind = zoom && opening ? 'open' : zoom && closing ? 'close' : 'page';

		// Before: the part of this page that becomes the other.
		let before: HTMLElement | null = null;
		if (kind === 'open') {
			const recent = pressed && performance.now() - pressed.at < 8000 && onScreen(pressed.source) ? pressed.source : null;
			before = name(recent ? surfaceOf(recent) : cardFor(navigation.to.url));
		} else if (kind === 'close') {
			before = name(document.querySelector<HTMLElement>(BOARD_SELECTOR));
		}
		pressed = null;

		const root = document.documentElement;
		root.dataset.pageTransition = kind;
		const from = navigation.from?.url;
		let after: HTMLElement | null = null;

		return new Promise<void>((ready) => {
			const transition = document.startViewTransition(async () => {
				ready();
				await navigation.complete;
				root.classList.remove('board-held');
				unname(before);
				// After: the part of the new page it became.
				if (kind === 'open') {
					// The board grows in with what's on it, not its loading outline: on a phone the canvas
					// came up a beat after the zoom ended, and the notes popped in on their own.
					await boardReady(OPEN_WAIT);
					after = name(document.querySelector<HTMLElement>(BOARD_SELECTOR));
				}
				else if (kind === 'close' && from) after = name(cardFor(from));
			});
			// A transition cut short (the page loading whole, as offline) rejects; that's not an error.
			transition.ready.catch(() => {});
			transition.finished
				.finally(() => {
					unname(before, after);
					if (root.dataset.pageTransition === kind) delete root.dataset.pageTransition;
				})
				.catch(() => {});
		});
	});
}

/**
 * Taking hold of a table from the left edge of a touch screen, as a back swipe: the board follows the
 * finger, shrinking as it goes, and letting go past a third of the way (or with a flick) goes back.
 * Only on a table reached from another page of the site, so there is somewhere here to go back to.
 */
function edgeSwipe() {
	const EDGE = 24;
	let start: { id: number; x: number; y: number; t: number } | null = null;
	let board: HTMLElement | null = null;
	let last = { x: 0, t: 0, v: 0 };
	let tracking = false;

	const active = () => cameFromSite && history.length > 1 && !!document.querySelector(BOARD_SELECTOR) && matchMedia('(pointer: coarse)').matches;

	const place = (dx: number) => {
		if (!board) return;
		const progress = Math.min(1, Math.max(0, dx / innerWidth));
		// Shrinks to three quarters at most, drifting right with the finger at half its pace.
		const scale = 1 - progress * 0.25;
		document.documentElement.classList.add('board-held');
		board.style.transition = 'none';
		board.style.transformOrigin = '50% 50%';
		board.style.transform = `translateX(${dx * 0.5}px) scale(${scale})`;
		board.style.borderRadius = `${Math.round(progress * 48)}px`;
		board.style.overflow = 'hidden';
		board.style.boxShadow = `0 ${12 * progress}px ${48 * progress}px rgb(0 0 0 / ${0.18 * progress})`;
	};

	const release = (back: boolean) => {
		const element = board;
		board = null;
		start = null;
		tracking = false;
		if (!element) return;
		if (back) {
			// The board stays where the finger left it; the way back starts the shrink into the card from there.
			history.back();
			return;
		}
		// Not far enough: it springs back quickly.
		element.style.transition = 'transform 200ms var(--ease-out), border-radius 200ms var(--ease-out), box-shadow 200ms var(--ease-out)';
		element.style.transform = '';
		element.style.borderRadius = '';
		element.style.boxShadow = '';
		element.addEventListener('transitionend', () => {
			element.style.transition = element.style.transformOrigin = element.style.overflow = '';
			document.documentElement.classList.remove('board-held');
		}, { once: true });
	};

	// A touch that starts at the edge belongs to the swipe: the canvas under it never hears of it,
	// and the browser doesn't start a back swipe of its own.
	const touchstart = (event: TouchEvent) => {
		const touch = event.touches[0];
		if (event.touches.length === 1 && touch.clientX <= EDGE && active()) event.preventDefault();
	};
	const down = (event: PointerEvent) => {
		if (event.pointerType !== 'touch' || event.clientX > EDGE || start || !active()) return;
		event.stopPropagation();
		board = document.querySelector<HTMLElement>(BOARD_SELECTOR);
		start = { id: event.pointerId, x: event.clientX, y: event.clientY, t: event.timeStamp };
		last = { x: event.clientX, t: event.timeStamp, v: 0 };
	};
	const move = (event: PointerEvent) => {
		if (!start || event.pointerId !== start.id) return;
		event.stopPropagation();
		event.preventDefault();
		const dx = event.clientX - start.x;
		// A mostly downward drag from the edge is not a swipe back.
		if (!tracking && Math.abs(event.clientY - start.y) > Math.abs(dx) && Math.abs(event.clientY - start.y) > 10) {
			start = null;
			board = null;
			return;
		}
		tracking ||= dx > 4;
		if (!tracking) return;
		const dt = event.timeStamp - last.t;
		if (dt > 0) last = { x: event.clientX, t: event.timeStamp, v: (event.clientX - last.x) / dt };
		place(Math.max(0, dx));
	};
	const up = (event: PointerEvent) => {
		if (!start || event.pointerId !== start.id) return;
		event.stopPropagation();
		const dx = event.clientX - start.x;
		const flick = last.v > 0.5 && dx > 30;
		release(tracking && event.type === 'pointerup' && (dx > innerWidth / 3 || flick));
	};

	addEventListener('touchstart', touchstart, { capture: true, passive: false });
	addEventListener('pointerdown', down, { capture: true });
	addEventListener('pointermove', move, { capture: true });
	addEventListener('pointerup', up, { capture: true });
	addEventListener('pointercancel', up, { capture: true });
	return () => {
		removeEventListener('touchstart', touchstart, { capture: true });
		removeEventListener('pointerdown', down, { capture: true });
		removeEventListener('pointermove', move, { capture: true });
		removeEventListener('pointerup', up, { capture: true });
		removeEventListener('pointercancel', up, { capture: true });
	};
}
