/**
 * Areas that stack what they hold: an area (a tldraw frame) is freeform, a row or a column. A row
 * or a column keeps its things in one line, evenly apart, in the order they stand along it, and is
 * exactly as large as they need. Areas sit inside areas to any depth, each with its own layout; a
 * change at the bottom is worked out first, so every area above takes its new size into account.
 *
 * Nothing here knows the canvas: boxes in, places and sizes out (`tables/canvas/areaStacks.ts`
 * reads them from tldraw and writes them back).
 */

/** How an area sets out what it holds. */
export type AreaLayout = 'free' | 'row' | 'column';

/** The key an area's layout is kept under in its shape's `meta`; left out, the area is freeform. */
export const AREA_LAYOUT = 'layout';

export const AREA_LAYOUTS: { value: AreaLayout; label: string; icon: 'layout-free' | 'layout-row' | 'layout-column' }[] = [
	{ value: 'free', label: 'Freeform', icon: 'layout-free' },
	{ value: 'row', label: 'Horizontal', icon: 'layout-row' },
	{ value: 'column', label: 'Vertical', icon: 'layout-column' }
];

export function areaLayoutOf(meta: unknown): AreaLayout {
	const value = (meta as Record<string, unknown> | null | undefined)?.[AREA_LAYOUT];
	return value === 'row' || value === 'column' ? value : 'free';
}

/** The layout several areas share, `mixed` when they differ, nothing for none. */
export function sharedAreaLayout(layouts: AreaLayout[]): AreaLayout | 'mixed' | undefined {
	if (!layouts.length) return undefined;
	return layouts.every((layout) => layout === layouts[0]) ? layouts[0] : 'mixed';
}

/** Room between an area's edge and what it holds, and between two things in it. */
export const STACK_PAD = 20;
export const STACK_GAP = 20;
/** Room an area's name takes above it, kept free when the area is held by another. */
export const STACK_LABEL = 32;

export interface StackBox {
	id: string;
	x: number;
	y: number;
	w: number;
	h: number;
}

/** A thing on the table as the stacks see it: its box in its parent, and, for an area, its layout and what it holds. */
export interface StackNode extends StackBox {
	/** Set for an area; a thing that is not an area has none. */
	layout?: AreaLayout;
	children?: StackNode[];
	/** Where its middle counts as standing when the line is put in order: several things let go together take one place. */
	order?: { x: number; y: number };
}

export interface StackPlan {
	/** Where things go, in their parent: only the ones that move. */
	moves: Map<string, { x: number; y: number }>;
	/** New sizes for areas: only the ones that change. */
	sizes: Map<string, { w: number; h: number }>;
}

const middle = (box: StackBox, layout: AreaLayout) => (layout === 'row' ? box.x + box.w / 2 : box.y + box.h / 2);
const across = (box: StackBox, layout: AreaLayout) => (layout === 'row' ? box.y : box.x);

/** The order of a line: by where each thing's middle stands along it, so one let go between two others goes between them. */
export function stackOrder<T extends StackBox>(boxes: T[], layout: AreaLayout): T[] {
	return boxes
		.map((box, index) => ({ box, index }))
		.sort((a, b) => middle(a.box, layout) - middle(b.box, layout) || across(a.box, layout) - across(b.box, layout) || a.index - b.index)
		.map(({ box }) => box);
}

/** The place in a line (0 for first) that something whose middle is at `at` along it would take. */
export function stackIndex(boxes: StackBox[], layout: AreaLayout, at: number): number {
	return stackOrder(boxes, layout).filter((box) => middle(box, layout) <= at).length;
}

/** How much of a thing in a line, at each end along the line, still counts as the gap beside it. */
export const STACK_EDGE = 0.25;

/**
 * Whether something let go at `at` (along the line) over a thing in a line lands on the thing
 * itself, to be nested in it, and not by its edge, where it takes the place beside it.
 */
export function stackDropOnto(box: StackBox, layout: AreaLayout, at: number): boolean {
	const start = layout === 'row' ? box.x : box.y, length = layout === 'row' ? box.w : box.h;
	return at >= start + length * STACK_EDGE && at <= start + length * (1 - STACK_EDGE);
}

/**
 * A line set out from its area's corner: each thing's place (the top-left of its box) and the size
 * the area takes around them. `head` is extra room a thing needs above it (an area's name).
 */
export function stackSlots(boxes: (StackBox & { head?: number })[], layout: AreaLayout, { pad = STACK_PAD, gap = STACK_GAP } = {}): { places: { id: string; x: number; y: number }[]; w: number; h: number } {
	const places: { id: string; x: number; y: number }[] = [];
	let along = pad, widest = 0;
	for (const box of boxes) {
		const head = box.head ?? 0;
		if (layout === 'row') {
			places.push({ id: box.id, x: along, y: pad + head });
			along += box.w + gap;
			widest = Math.max(widest, box.h + head);
		} else {
			places.push({ id: box.id, x: pad, y: along + head });
			along += box.h + head + gap;
			widest = Math.max(widest, box.w);
		}
	}
	const length = along - gap + pad;
	return layout === 'row' ? { places, w: length, h: widest + pad * 2 } : { places, w: widest + pad * 2, h: length };
}

/**
 * The line that marks where something held over a stacking area would go: across the gap it would
 * open, in the area's own space. `boxes` are the things already in the line (not the ones held),
 * `at` is the middle of what is held along the line, `size` the area's.
 */
export function stackMark(boxes: StackBox[], layout: AreaLayout, at: number, size: { w: number; h: number }, { pad = STACK_PAD, gap = STACK_GAP } = {}): { a: { x: number; y: number }; b: { x: number; y: number } } {
	const line = stackOrder(boxes, layout), index = stackIndex(boxes, layout, at);
	const start = (box: StackBox) => (layout === 'row' ? box.x : box.y), end = (box: StackBox) => (layout === 'row' ? box.x + box.w : box.y + box.h);
	const before = line[index - 1], after = line[index];
	const along = before && after ? (end(before) + start(after)) / 2 : before ? end(before) + gap / 2 : after ? start(after) - gap / 2 : pad;
	// As long as the things it goes between; across the whole area when there are none.
	const deep = Math.max(0, ...[before, after].flatMap((box) => (box ? [layout === 'row' ? box.h : box.w] : [])));
	const far = deep ? pad + deep : Math.max(pad * 2, (layout === 'row' ? size.h : size.w) - pad);
	return layout === 'row' ? { a: { x: along, y: pad }, b: { x: along, y: far } } : { a: { x: pad, y: along }, b: { x: far, y: along } };
}

/**
 * Every stacking area under these things put right, deepest first. A row or column places what it
 * holds and takes their size; a freeform area leaves its things alone and only grows, right and
 * down, to keep an area inside it that has just changed size within its edges.
 */
export function settleStacks(roots: StackNode[], options: { pad?: number; gap?: number; label?: number } = {}): StackPlan {
	const { pad = STACK_PAD, gap = STACK_GAP, label = STACK_LABEL } = options;
	const plan: StackPlan = { moves: new Map(), sizes: new Map() };
	const near = (a: number, b: number) => Math.abs(a - b) < 0.5;

	/** Settles a thing and answers its box as it will be; `changed` when an area's size is new. */
	function settle(node: StackNode): StackBox & { changed: boolean } {
		const box = { id: node.id, x: node.x, y: node.y, w: node.w, h: node.h, changed: false };
		if (!node.layout || !node.children?.length) return box;
		const order = new Map(node.children.flatMap((child) => (child.order ? [[child.id, child.order] as const] : [])));
		const areas = new Set(node.children.filter((child) => child.layout).map((child) => child.id));
		const inside = node.children.map(settle);
		let w = node.w, h = node.h;
		if (node.layout === 'free') {
			for (const child of inside) {
				if (!child.changed) continue;
				w = Math.max(w, child.x + child.w + pad);
				h = Math.max(h, child.y + child.h + pad);
			}
		} else {
			const standing = inside.map((child) => { const at = order.get(child.id); return at ? { ...child, x: at.x - child.w / 2, y: at.y - child.h / 2 } : child; });
			const line = stackOrder(standing, node.layout).map((child) => ({ ...child, head: areas.has(child.id) ? label : 0 }));
			const slots = stackSlots(line, node.layout, { pad, gap });
			for (const place of slots.places) {
				const child = inside.find((one) => one.id === place.id)!;
				if (near(child.x, place.x) && near(child.y, place.y)) continue;
				plan.moves.set(place.id, { x: place.x, y: place.y });
			}
			({ w, h } = slots);
		}
		if (!near(w, node.w) || !near(h, node.h)) {
			plan.sizes.set(node.id, { w, h });
			box.changed = true;
		}
		return { ...box, w, h };
	}

	roots.forEach(settle);
	return plan;
}
