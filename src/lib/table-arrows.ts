/**
 * Where an arrow is kept. A tldraw arrow tied to two things is drawn between them wherever they
 * are, while the arrow's own place (its `x` and `y`) stays where it was first made. Blocks set out
 * again by a layout, the chat or a drag leave that place far behind: an arrow kept thousands of
 * points from where it is drawn. iPhone Safari ran out of memory opening tables with such arrows
 * (2026-11-29, two tables; both opened once each arrow was kept where it is drawn), so an arrow's
 * place follows it.
 */

export interface ArrowBox {
	x: number;
	y: number;
	w: number;
	h: number;
}

/** How far outside its drawn box an arrow's place may sit before it is brought home. */
export const ARROW_HOME_SLACK = 64;

/**
 * The place to keep an arrow at (the middle of the box it is drawn in), or null while its place is
 * in or near that box. Both in the same space: the page's.
 */
export function arrowHome(place: { x: number; y: number }, drawn: ArrowBox, slack = ARROW_HOME_SLACK): { x: number; y: number } | null {
	if (![drawn.x, drawn.y, drawn.w, drawn.h, place.x, place.y].every(Number.isFinite)) return null;
	const inside = place.x >= drawn.x - slack && place.x <= drawn.x + drawn.w + slack && place.y >= drawn.y - slack && place.y <= drawn.y + drawn.h + slack;
	return inside ? null : { x: drawn.x + drawn.w / 2, y: drawn.y + drawn.h / 2 };
}
