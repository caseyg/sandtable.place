/** A box on the screen: its top left corner and its size. */
export interface ScreenBox {
	x: number;
	y: number;
	w: number;
	h: number;
}

/** The edges something floating has to stay inside. */
export interface AnchorBounds {
	top: number;
	right: number;
	bottom: number;
	left: number;
}

export interface AnchorPlace {
	x: number;
	y: number;
	/** Where it ended up: above the box, under it, or (no room either way) over it at the top. */
	side: 'above' | 'below' | 'over';
}

/**
 * Where something of a given size floats beside a box so that it stays inside the bounds: centred
 * above the box, a gap away; under it when there is no room above; and when there is room for
 * neither, at the top of the bounds, over the box. Sideways it follows the box's middle as far as
 * the bounds let it. Something wider than the bounds starts at their left edge, to be scrolled.
 */
export function anchorPlace(box: ScreenBox, size: { w: number; h: number }, bounds: AnchorBounds, gap = 0): AnchorPlace {
	const x = Math.max(bounds.left, Math.min(bounds.right - size.w, box.x + box.w / 2 - size.w / 2));
	const lowest = Math.max(bounds.top, bounds.bottom - size.h);
	const above = box.y - gap - size.h;
	if (above >= bounds.top) return { x, y: Math.min(above, lowest), side: 'above' };
	const below = box.y + box.h + gap;
	if (below <= lowest) return { x, y: Math.max(below, bounds.top), side: 'below' };
	return { x, y: bounds.top, side: 'over' };
}
