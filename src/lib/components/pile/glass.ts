/**
 * The wide hourglass: where every grain is, worked out from two numbers alone. `pour` (0 to 1) is
 * how far the saves have collected in the top; `progress` (0 to 1) is how far processing has got.
 * Nothing here keeps time or remembers the last frame, so scrolling back runs it in reverse.
 *
 * The sand sits in a grid of cells. The top empties as a crater that widens from the middle, the
 * bottom fills as a heap, and each grain has a fixed seat in both. A few grains are "featured":
 * they go through the neck slowly, one at a time, past a mark for each thing done to a save;
 * between them the rest of their batch streams through.
 */

export interface GlassSource { id: string; total: number; color: string }

export interface GlassOptions {
	/** The canvas, in CSS pixels. */
	width: number;
	height: number;
	/** The sources in the order they pour in: the first lies at the bottom of the top bulb. */
	sources: GlassSource[];
	/** The source of each featured save, in the order they go through. */
	featured: string[];
	/** Whether the rest of the pile follows the featured grains through. Without it, only they fall. */
	batch?: boolean;
	/** How many marks the neck has: the steps of processing one save. */
	stations?: number;
}

export interface Glass {
	width: number;
	height: number;
	cell: number;
	/** How many grains there are, and how many saves one stands for. */
	count: number;
	per: number;
	sources: GlassSource[];
	featuredCount: number;
	stations: number;
	/** Geometry, in CSS pixels. */
	cx: number; rimTop: number; neckTop: number; neckBottom: number; floor: number; tubeHalf: number; rimHalf: number; bulb: number;
	/** Per grain, in the order they leave the top. */
	topX: Float32Array; topY: Float32Array; bottomX: Float32Array; bottomY: Float32Array;
	craterY: Float32Array; heapY: Float32Array; offset: Float32Array;
	start: Float32Array; length: Float32Array; pourAt: Float32Array;
	source: Uint8Array; isFeatured: Uint8Array;
	/** Grains by colour and shade, so each colour is set once a frame. */
	buckets: Uint32Array[];
	palette: string[];
	/** Where each featured grain is in the order, and when (in `progress`) its turn starts and how long it is. */
	featuredAt: number[];
	turn: number;
	/** When each source starts pouring in (in `pour`). */
	linkedAt: number[];
}

/** Of a featured grain's turn: when it has left the pile, entered the neck, left it, and landed. */
export const FEATURED = { length: 0.8, lift: 0.1, enter: 0.16, leave: 0.84, fall: 0.96 } as const;
const BATCH = { from: 0.7, spread: 0.2, length: 0.1 } as const;
const SHADES = [-0.1, 0, 0.08];
const FILL = 0.88;
export const POUR_LENGTH = 0.16;

/** A steady number from 0 to 1 for `n`: the same sand every time. */
function noise(n: number): number {
	let x = (n + 1) * 0x9e3779b1;
	x ^= x >>> 15; x = Math.imul(x, 0x85ebca6b); x ^= x >>> 13; x = Math.imul(x, 0xc2b2ae35); x ^= x >>> 16;
	return (x >>> 0) / 4294967296;
}

function shade(hex: string, amount: number): string {
	const n = parseInt(hex.slice(1), 16);
	const mix = (c: number) => Math.max(0, Math.min(255, Math.round(c * (1 + amount) + (amount > 0 ? 255 * amount * 0.4 : 0))));
	return `rgb(${mix(n >> 16)}, ${mix((n >> 8) & 255)}, ${mix(n & 255)})`;
}

const clamp = (value: number) => (value < 0 ? 0 : value > 1 ? 1 : value);
const ease = (t: number) => t * t * (3 - 2 * t);

/** How wide the glass is either side of the middle, `up` pixels from the neck. */
export function halfWidth(glass: Pick<Glass, 'tubeHalf' | 'rimHalf' | 'bulb'>, up: number): number {
	const t = clamp(up / glass.bulb);
	// A bell: a long throat at the neck, with room beside it for words, and round shoulders at the rim.
	const shape = 1 - (1 - t ** 2.5) ** 1.6;
	return glass.tubeHalf + (glass.rimHalf - glass.tubeHalf) * shape;
}

export function createGlass(options: GlassOptions): Glass {
	const { width, height, sources } = options;
	const batch = options.batch ?? true;
	const stations = options.stations ?? 5;
	const cell = width < 520 ? 4 : width < 1000 ? 5 : width < 2000 ? 6 : 8;
	const pad = 12;
	const rimTop = pad;
	const floor = height - pad;
	const inner = floor - rimTop;
	const bulb = Math.floor((inner * (width > height ? 0.34 : 0.385)) / cell) * cell;
	const neckTop = rimTop + bulb;
	const neckBottom = floor - bulb;
	const cx = Math.round(width / 2);
	const tubeHalf = cell * 2;
	const rimHalf = Math.floor((width / 2 - 6) / cell) * cell;
	const shape = { tubeHalf, rimHalf, bulb };

	// Every seat in one bulb: both are the same shape, measured from the neck.
	const columns = Math.floor(rimHalf / cell);
	const rows = Math.floor(bulb / cell);
	const seatX: number[] = [];
	const seatUp: number[] = [];
	for (let row = 0; row < rows; row++) {
		const up = (row + 0.5) * cell;
		const half = halfWidth(shape, up) - 1;
		for (let column = -columns; column < columns; column++) {
			const dx = (column + 0.5) * cell;
			if (Math.abs(dx) + cell / 2 > half) continue;
			seatX.push(dx);
			seatUp.push(up);
		}
	}
	const seats = seatX.length;

	// The top: full to a level line. Grains pour in from the bottom up, a layer for each source.
	const level = bulb * FILL;
	const top: number[] = [];
	for (let seat = 0; seat < seats; seat++) if (seatUp[seat] <= level) top.push(seat);
	const count = top.length;
	const poured = top.slice().sort((a, b) => seatUp[a] + noise(a) * cell * 3 - (seatUp[b] + noise(b) * cell * 3));
	const all = sources.reduce((sum, one) => sum + Math.max(0, one.total), 0) || 1;
	const sourceOf = new Uint8Array(seats);
	const pourOf = new Float32Array(seats);
	const linkedAt: number[] = [];
	{
		let rank = 0;
		let sum = 0;
		sources.forEach((one, index) => {
			linkedAt.push((rank / Math.max(1, count)) * (1 - POUR_LENGTH));
			sum += Math.max(0, one.total);
			const until = index === sources.length - 1 ? count : Math.round((sum / all) * count);
			for (; rank < until; rank++) {
				sourceOf[poured[rank]] = index;
				pourOf[poured[rank]] = (rank / count) * (1 - POUR_LENGTH) + noise(poured[rank] + 7) * 0.02;
			}
		});
	}

	// The order they leave: a crater from the middle of the surface, widening as it deepens.
	const slope = 0.5;
	const craterKey = (seat: number) => seatUp[seat] - slope * Math.abs(seatX[seat]) + noise(seat + 31) * cell * 1.5;
	const order = top.slice().sort((a, b) => craterKey(b) - craterKey(a));

	// The featured grains: one of the right colour, moved to the head of its turn.
	const wanted = options.featured.filter((id) => sources.some((one) => one.id === id && one.total > 0));
	const featuredCount = Math.min(wanted.length, count);
	const each = batch && featuredCount ? Math.floor((count - featuredCount) / featuredCount) : 0;
	const featuredAt: number[] = [];
	for (let turn = 0; turn < featuredCount; turn++) {
		const at = batch ? turn * (each + 1) : turn;
		const want = sources.findIndex((one) => one.id === wanted[turn]);
		for (let reach = 0; reach < count; reach++) {
			const candidates = [at + reach, at - reach];
			const found = candidates.find((k) => k >= 0 && k < count && sourceOf[order[k]] === want && !featuredAt.includes(k) && (batch || k >= turn));
			if (found === undefined) continue;
			[order[at], order[found]] = [order[found], order[at]];
			break;
		}
		featuredAt.push(at);
	}

	// The bottom: a heap, as steep as fits under the neck.
	let heap: number[] = [];
	let heapSlope = 0.5;
	for (; heapSlope >= 0; heapSlope -= 0.1) {
		const key = (seat: number) => bulb - seatUp[seat] + heapSlope * Math.abs(seatX[seat]) + noise(seat + 53) * cell * 1.5;
		heap = Array.from({ length: seats }, (_, seat) => seat).sort((a, b) => key(a) - key(b)).slice(0, count);
		const peak = bulb - seatUp[heap[count - 1]] + heapSlope * Math.abs(seatX[heap[count - 1]]);
		if (peak <= bulb * 0.9 || heapSlope <= 0) break;
	}
	heapSlope = Math.max(0, heapSlope);

	const glass: Glass = {
		width, height, cell, count, per: Math.max(1, all / Math.max(1, count)), sources, featuredCount, stations,
		cx, rimTop, neckTop, neckBottom, floor, tubeHalf, rimHalf, bulb,
		topX: new Float32Array(count), topY: new Float32Array(count), bottomX: new Float32Array(count), bottomY: new Float32Array(count),
		craterY: new Float32Array(count), heapY: new Float32Array(count), offset: new Float32Array(count),
		start: new Float32Array(count), length: new Float32Array(count), pourAt: new Float32Array(count),
		source: new Uint8Array(count), isFeatured: new Uint8Array(count),
		buckets: [], palette: [], featuredAt, turn: featuredCount ? 1 / featuredCount : 1, linkedAt
	};

	const members: number[][] = sources.flatMap(() => SHADES.map(() => []));
	glass.palette = sources.flatMap((one) => SHADES.map((amount) => shade(one.color, amount)));
	for (let k = 0; k < count; k++) {
		const from = order[k];
		const to = heap[k];
		glass.topX[k] = cx + seatX[from];
		glass.topY[k] = neckTop - seatUp[from];
		glass.bottomX[k] = cx + seatX[to];
		glass.bottomY[k] = neckBottom + seatUp[to];
		// Down the side of the crater to the middle, and from the top of the heap down its side.
		glass.craterY[k] = neckTop - Math.max(0, seatUp[from] - slope * Math.abs(seatX[from]));
		glass.heapY[k] = Math.max(neckBottom, floor - (bulb - seatUp[to] + heapSlope * Math.abs(seatX[to])));
		glass.offset[k] = (noise(from + 97) * 2 - 1) * (tubeHalf - cell * 0.75);
		glass.pourAt[k] = pourOf[from];
		glass.source[k] = sourceOf[from];
		glass.start[k] = Infinity;
		glass.length[k] = 1;
		members[sourceOf[from] * SHADES.length + Math.floor(noise(from + 11) * SHADES.length)].push(k);
	}
	featuredAt.forEach((k, turn) => {
		glass.isFeatured[k] = 1;
		glass.offset[k] = 0;
		glass.start[k] = turn * glass.turn;
		glass.length[k] = FEATURED.length * glass.turn;
		if (!batch) return;
		const last = turn === featuredCount - 1 ? count - 1 : k + each;
		for (let j = k + 1; j <= last; j++) {
			glass.start[j] = (turn + BATCH.from + (BATCH.spread * (j - k - 1)) / Math.max(1, last - k)) * glass.turn;
			glass.length[j] = BATCH.length * glass.turn;
		}
	});
	glass.buckets = members.map((list) => Uint32Array.from(list));
	return glass;
}

/** Where a grain is, `u` (0 to 1) of the way through its fall. Writes to `out`. */
const out = { x: 0, y: 0 };
function place(glass: Glass, k: number, u: number, featured: boolean) {
	const middle = glass.cx + glass.offset[k];
	// The stretches of the trip: down the crater, down to the neck, through it, the drop, down the heap.
	const a = featured ? FEATURED.lift : 0.2;
	const b = featured ? FEATURED.enter : 0.32;
	const c = featured ? FEATURED.leave : 0.52;
	const d = featured ? FEATURED.fall : 0.82;
	if (u < a) {
		const t = ease(u / a);
		out.x = glass.topX[k] + (middle - glass.topX[k]) * t;
		out.y = glass.topY[k] + (glass.craterY[k] - glass.topY[k]) * t;
	} else if (u < b) {
		out.x = middle;
		out.y = glass.craterY[k] + (glass.neckTop - glass.craterY[k]) * ((u - a) / (b - a));
	} else if (u < c) {
		out.x = middle;
		out.y = glass.neckTop + (glass.neckBottom - glass.neckTop) * ((u - b) / (c - b));
	} else if (u < d) {
		const t = (u - c) / (d - c);
		out.x = middle;
		out.y = glass.neckBottom + (glass.heapY[k] - glass.neckBottom) * (featured ? t * t : t * (0.5 + 0.5 * t));
	} else {
		const t = (u - d) / (1 - d);
		const eased = 1 - (1 - t) * (1 - t);
		out.x = middle + (glass.bottomX[k] - middle) * eased;
		out.y = glass.heapY[k] + (glass.bottomY[k] - glass.heapY[k]) * eased;
	}
}

export interface FeaturedState {
	/** Which featured save has the neck, how many steps are done to it, and whether it has landed. */
	index: number;
	steps: number;
	landed: boolean;
	/** How far through its fall it is, 0 to 1. */
	u: number;
}

/** The featured save at `progress`: which one, and how far along. */
export function featuredState(glass: Glass, progress: number): FeaturedState {
	if (!glass.featuredCount) return { index: -1, steps: 0, landed: false, u: 0 };
	const index = Math.min(glass.featuredCount - 1, Math.max(0, Math.floor(progress / glass.turn)));
	const u = clamp((progress - index * glass.turn) / (FEATURED.length * glass.turn));
	const along = (u - FEATURED.enter) / (FEATURED.leave - FEATURED.enter);
	const steps = Math.max(0, Math.min(glass.stations, Math.floor(along * (glass.stations + 1) + 1e-6)));
	return { index, steps: u >= FEATURED.leave ? glass.stations : steps, landed: u >= 1, u };
}

/** The progress at which featured save `index` has had `steps` done to it (past the last step: landed). */
export function progressAt(glass: Glass, index: number, steps: number): number {
	const along = steps > glass.stations ? 1.2 : steps / (glass.stations + 1);
	const u = steps > glass.stations ? 1 : FEATURED.enter + (FEATURED.leave - FEATURED.enter) * along;
	return (index + u * FEATURED.length) * glass.turn;
}

export interface GlassFrame {
	progress: number;
	pour: number;
	/** Device pixels per CSS pixel. */
	ratio: number;
	/** Where a line from the featured grain should end: the near edge of its card. */
	lead?: { x: number; top: number; bottom: number } | null;
	/** Whether to mark the featured grain at all. */
	mark?: boolean;
}

export interface GlassCounts { done: number; bySource: number[] }

/** Draws the glass and its sand. Answers how many grains have landed, in all and by source. */
export function drawGlass(context: CanvasRenderingContext2D, glass: Glass, frame: GlassFrame): GlassCounts {
	const { cell, cx, rimTop, neckTop, neckBottom, floor } = glass;
	const { progress, pour, ratio } = frame;
	context.setTransform(ratio, 0, 0, ratio, 0, 0);
	context.clearRect(0, 0, glass.width, glass.height);

	// The glass: two bulbs and a neck between them.
	const edge = 2;
	context.beginPath();
	context.moveTo(cx - glass.rimHalf - edge, rimTop);
	for (let up = glass.bulb; up >= 0; up -= 3) context.lineTo(cx - halfWidth(glass, up) - edge, neckTop - up);
	for (let up = 0; up <= glass.bulb; up += 3) context.lineTo(cx - halfWidth(glass, up) - edge, neckBottom + up);
	context.lineTo(cx - glass.rimHalf - edge, floor);
	context.lineTo(cx + glass.rimHalf + edge, floor);
	for (let up = glass.bulb; up >= 0; up -= 3) context.lineTo(cx + halfWidth(glass, up) + edge, neckBottom + up);
	for (let up = 0; up <= glass.bulb; up += 3) context.lineTo(cx + halfWidth(glass, up) + edge, neckTop - up);
	context.lineTo(cx + glass.rimHalf + edge, rimTop);
	context.closePath();
	context.fillStyle = 'rgba(255,255,255,0.07)';
	context.fill();
	context.strokeStyle = 'rgba(255,255,255,0.5)';
	context.lineWidth = 1.5;
	context.lineJoin = 'round';
	context.stroke();
	context.fillStyle = 'rgba(255,255,255,0.6)';
	context.fillRect(cx - glass.rimHalf - edge - 4, rimTop - 6, (glass.rimHalf + edge + 4) * 2, 6);
	context.fillRect(cx - glass.rimHalf - edge - 4, floor, (glass.rimHalf + edge + 4) * 2, 6);

	// A mark on the neck for each step.
	const state = featuredState(glass, progress);
	const showMark = frame.mark !== false && state.index >= 0 && pour >= 1;
	for (let station = 1; station <= glass.stations; station++) {
		const y = neckTop + ((neckBottom - neckTop) * station) / (glass.stations + 1);
		const done = showMark && state.steps >= station;
		context.fillStyle = done ? 'rgba(255,255,255,0.95)' : 'rgba(255,255,255,0.4)';
		const reach = done ? 7 : 4;
		context.fillRect(cx - glass.tubeHalf - edge - reach, y - 0.75, reach, 1.5);
		context.fillRect(cx + glass.tubeHalf + edge, y - 0.75, reach, 1.5);
	}

	// The sand.
	const bySource = glass.sources.map(() => 0);
	let done = 0;
	const half = cell / 2;
	const size = cell + 0.25;
	for (let bucket = 0; bucket < glass.buckets.length; bucket++) {
		const list = glass.buckets[bucket];
		context.fillStyle = glass.palette[bucket];
		for (let n = 0; n < list.length; n++) {
			const k = list[n];
			if (pour < 1) {
				const arriving = (pour - glass.pourAt[k]) / POUR_LENGTH;
				if (arriving <= 0) continue;
				if (arriving < 1) {
					context.fillRect(glass.topX[k] - half, -cell + (glass.topY[k] + cell) * arriving * arriving - half, size, size);
					continue;
				}
			}
			const u = (progress - glass.start[k]) / glass.length[k];
			if (u <= 0) context.fillRect(glass.topX[k] - half, glass.topY[k] - half, size, size);
			else if (u >= 1) {
				context.fillRect(glass.bottomX[k] - half, glass.bottomY[k] - half, size, size);
				done++;
				bySource[glass.source[k]]++;
			} else if (!glass.isFeatured[k]) {
				place(glass, k, u, false);
				context.fillRect(out.x - half, out.y - half, size, size);
			}
		}
	}

	// The featured grain, larger, with a ring, and a line to its card.
	if (showMark && !state.landed) {
		const k = glass.featuredAt[state.index];
		place(glass, k, state.u, true);
		const { x, y } = out;
		const big = cell * 1.9;
		if (frame.lead && state.u > 0.02) {
			const to = Math.min(frame.lead.bottom, Math.max(frame.lead.top, y));
			context.strokeStyle = 'rgba(255,255,255,0.75)';
			context.lineWidth = 1;
			context.beginPath();
			context.moveTo(x, y);
			context.lineTo(frame.lead.x, to);
			context.stroke();
		}
		context.fillStyle = 'rgba(0,0,0,0.28)';
		context.beginPath();
		context.arc(x, y, big * 1.5, 0, Math.PI * 2);
		context.fill();
		context.strokeStyle = 'rgba(255,255,255,0.95)';
		context.lineWidth = 1.5;
		context.stroke();
		context.fillStyle = glass.sources[glass.source[k]].color;
		context.fillRect(x - big / 2, y - big / 2, big, big);
		context.strokeStyle = 'rgba(255,255,255,0.9)';
		context.lineWidth = 1;
		context.strokeRect(x - big / 2, y - big / 2, big, big);
	}
	return { done, bySource };
}
