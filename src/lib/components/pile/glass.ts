/**
 * The wide hourglass. Saves collect in the top, a layer for each source. A save falls because it
 * is processed, never because the page is scrolled: `Sand` keeps the time, and is told when a save
 * starts being processed (`feature`), how far it has got (`goal`), and when plain grains follow
 * it down (`send`).
 *
 * The sand sits in a grid of whole pixels. The top empties as a crater that widens from the
 * middle, and the bottom fills as a heap. Grains at rest are painted once, on one canvas, and
 * touched again only when they leave or land; grains on the move are painted on a second canvas,
 * of which only the part that changed is cleared. So a frame costs what is moving, not the pile.
 */

export interface GlassSource { id: string; total: number; color: string }

export interface GlassOptions {
	/** The glass, in CSS pixels. */
	width: number;
	height: number;
	/** The sources in the order they pour in: the first lies at the bottom of the top bulb. */
	sources: GlassSource[];
	/** How many marks the neck has: the steps of processing one save. */
	stations?: number;
	/** How much of the height the neck takes. The bulbs share the rest. */
	neck?: number;
}

export interface Glass {
	width: number;
	height: number;
	cell: number;
	/** How many grains there are, and how many saves one stands for (less than one in a large glass). */
	count: number;
	per: number;
	sources: GlassSource[];
	stations: number;
	/** Geometry, in CSS pixels. */
	cx: number; rimTop: number; neckTop: number; neckBottom: number; floor: number; tubeHalf: number; rimHalf: number; bulb: number;
	/** Per grain, in the order they leave the top. */
	topX: Float32Array; topY: Float32Array; craterY: Float32Array; offset: Float32Array; pourAt: Float32Array;
	source: Uint8Array; tone: Uint8Array;
	/** The grains in the order they pour in. */
	pourOrder: Uint32Array;
	/** The seats of the heap, in the order they fill, and how high the heap's side is above each. */
	heapX: Float32Array; heapY: Float32Array; heapTop: Float32Array;
	/** A colour for each source and shade: `tone` is an index into it. */
	palette: string[];
	/** When each source starts pouring in, 0 to 1. */
	linkedAt: number[];
}

const SHADES = [-0.1, 0, 0.08];
const FILL = 0.88;
/** Of the pour: how long one grain takes to drop into place. */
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
	const { sources } = options;
	const width = Math.floor(options.width);
	const height = Math.floor(options.height);
	const stations = options.stations ?? 5;
	const cell = width < 520 ? 4 : width < 1000 ? 6 : width < 2000 ? 8 : 10;
	const pad = 12;
	const rimTop = pad;
	const floor = height - pad;
	const inner = floor - rimTop;
	const bulb = Math.floor((inner * (1 - (options.neck ?? 0.27))) / 2 / cell) * cell;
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
		width, height, cell, count, per: all / Math.max(1, count), sources, stations,
		cx, rimTop, neckTop, neckBottom, floor, tubeHalf, rimHalf, bulb,
		topX: new Float32Array(count), topY: new Float32Array(count), craterY: new Float32Array(count),
		offset: new Float32Array(count), pourAt: new Float32Array(count),
		source: new Uint8Array(count), tone: new Uint8Array(count), pourOrder: new Uint32Array(count),
		heapX: new Float32Array(count), heapY: new Float32Array(count), heapTop: new Float32Array(count),
		palette: sources.flatMap((one) => SHADES.map((amount) => shade(one.color, amount))),
		linkedAt
	};
	for (let k = 0; k < count; k++) {
		const from = order[k];
		const to = heap[k];
		glass.topX[k] = cx + seatX[from];
		glass.topY[k] = neckTop - seatUp[from];
		// Down the side of the crater to the middle.
		glass.craterY[k] = neckTop - Math.max(0, seatUp[from] - slope * Math.abs(seatX[from]));
		glass.offset[k] = Math.round((noise(from + 97) * 2 - 1) * (tubeHalf - cell * 0.75));
		glass.pourAt[k] = pourOf[from];
		glass.source[k] = sourceOf[from];
		glass.tone[k] = sourceOf[from] * SHADES.length + Math.floor(noise(from + 11) * SHADES.length);
		glass.heapX[k] = cx + seatX[to];
		glass.heapY[k] = neckBottom + seatUp[to];
		// And from the top of the heap down its side.
		glass.heapTop[k] = Math.max(neckBottom, floor - (bulb - seatUp[to] + heapSlope * Math.abs(seatX[to])));
		glass.pourOrder[k] = k;
	}
	glass.pourOrder.sort((a, b) => glass.pourAt[a] - glass.pourAt[b]);
	return glass;
}

/** The outline of the glass as an SVG path, and where the marks on its neck are. */
export function glassOutline(glass: Glass): { path: string; marks: number[] } {
	const { cx, rimTop, neckTop, neckBottom, floor } = glass;
	const edge = 2;
	const points: string[] = [];
	const add = (x: number, y: number) => points.push(`${x.toFixed(1)} ${y.toFixed(1)}`);
	add(cx - glass.rimHalf - edge, rimTop);
	for (let up = glass.bulb; up >= 0; up -= 3) add(cx - halfWidth(glass, up) - edge, neckTop - up);
	for (let up = 0; up <= glass.bulb; up += 3) add(cx - halfWidth(glass, up) - edge, neckBottom + up);
	add(cx - glass.rimHalf - edge, floor);
	add(cx + glass.rimHalf + edge, floor);
	for (let up = glass.bulb; up >= 0; up -= 3) add(cx + halfWidth(glass, up) + edge, neckBottom + up);
	for (let up = 0; up <= glass.bulb; up += 3) add(cx + halfWidth(glass, up) + edge, neckTop - up);
	add(cx + glass.rimHalf + edge, rimTop);
	const marks = Array.from({ length: glass.stations }, (_, at) => neckTop + ((neckBottom - neckTop) * (at + 1)) / (glass.stations + 1));
	return { path: `M${points.join('L')}Z`, marks };
}

/** How long a plain grain takes from its seat in the top to its seat in the heap, in seconds. */
const PLAIN = 2.5;
/** Of that trip: down the crater, down to the neck, through it, the drop; the rest is down the heap. */
const TRIP = { slide: 0.2, sink: 0.32, neck: 0.55, drop: 0.85 } as const;
/** The featured grain: seconds to reach the neck from its seat, to drop from the neck, and to settle. */
const LIFT = 1;
const DROP = 0.95;
const SETTLE = 0.5;

/** The featured grain is on its way to the neck, in it, or falling from it. */
export type Stage = 'lift' | 'neck' | 'fall';

/** The sand in a glass, over time. */
export class Sand {
	/** How far the saves have collected in the top, 0 to 1, and how fast that grows a second. */
	pour = 1;
	pouring = 0;
	/** How far down the neck the featured grain may go, in marks (one past the last is out), and how fast. */
	goal = 0;
	rate = 1;
	/** With reduced motion: nothing travels, things are where they are going. */
	instant = false;
	/** The featured grain: where it is, and how many marks it has passed. Null when there is none. */
	stage: Stage | null = null;
	x = 0;
	y = 0;
	steps = 0;
	featuredSource = -1;
	/** Grains at rest in the heap, in all and by source. */
	landed = 0;
	landedBy: number[];
	/** Grains that have left the top, on the move or landed. */
	left = 0;

	private time = 0;
	private head = 0;
	private gone: Uint8Array;
	private inTop: Uint8Array;
	private poured = 0;
	private seats = 0;
	private seatTone: Uint8Array;
	private movers: { k: number; seat: number; from: number; length: number }[] = [];
	private trickle = { left: 0, every: 0, next: 0 };
	private k = -1;
	private seat = -1;
	private along = 0;
	private box: [number, number, number, number] | null = null;
	private at = { x: 0, y: 0 };

	constructor(readonly glass: Glass, private rest: CanvasRenderingContext2D, private moving: CanvasRenderingContext2D) {
		this.gone = new Uint8Array(glass.count);
		this.inTop = new Uint8Array(glass.count);
		this.seatTone = new Uint8Array(glass.count);
		this.landedBy = glass.sources.map(() => 0);
		this.paint();
	}

	/** Whether every grain has left the top and come to rest. */
	get empty(): boolean { return this.left >= this.glass.count && this.landed >= this.glass.count; }
	/** Whether anything is on the move, or about to be. */
	get busy(): boolean {
		return this.pour < 1 || this.movers.length > 0 || this.trickle.left > 0 || (this.stage !== null && (this.stage !== 'neck' || this.along < this.goal));
	}

	/** Paints everything at rest, from nothing. */
	paint() {
		const { glass, rest, moving } = this;
		const { cell } = glass;
		const half = cell / 2;
		rest.clearRect(0, 0, glass.width, glass.height);
		moving.clearRect(0, 0, glass.width, glass.height);
		this.box = null;
		this.poured = 0;
		let tone = -1;
		for (let n = 0; n < glass.count; n++) {
			const k = glass.pourOrder[n];
			const here = this.pour >= 1 || glass.pourAt[k] + POUR_LENGTH <= this.pour;
			if (here && n === this.poured) this.poured = n + 1;
			this.inTop[k] = here && !this.gone[k] ? 1 : 0;
			if (!this.inTop[k]) continue;
			if (glass.tone[k] !== tone) rest.fillStyle = glass.palette[(tone = glass.tone[k])];
			rest.fillRect(glass.topX[k] - half, glass.topY[k] - half, cell, cell);
		}
		for (let seat = 0; seat < this.seats; seat++) {
			if (this.seatTone[seat] === 255) continue;
			if (this.seatTone[seat] !== tone) rest.fillStyle = glass.palette[(tone = this.seatTone[seat])];
			rest.fillRect(glass.heapX[seat] - half, glass.heapY[seat] - half, cell, cell);
		}
	}

	/** The next grain to leave the top; -1 when none is left. */
	private next(): number {
		while (this.head < this.glass.count && this.gone[this.head]) this.head++;
		return this.head < this.glass.count ? this.head : -1;
	}

	private leave(k: number) {
		const { glass } = this;
		this.gone[k] = 1;
		this.left++;
		if (this.inTop[k]) {
			this.inTop[k] = 0;
			this.rest.clearRect(glass.topX[k] - glass.cell / 2, glass.topY[k] - glass.cell / 2, glass.cell, glass.cell);
		}
	}

	private land(k: number, seat: number, draw: boolean) {
		const { glass } = this;
		this.seatTone[seat] = glass.tone[k];
		this.landed++;
		this.landedBy[glass.source[k]]++;
		if (!draw) return;
		this.rest.fillStyle = glass.palette[glass.tone[k]];
		this.rest.fillRect(glass.heapX[seat] - glass.cell / 2, glass.heapY[seat] - glass.cell / 2, glass.cell, glass.cell);
	}

	/** Sends `n` plain grains down, a stream that lasts `over` seconds. */
	send(n: number, over: number) {
		const more = Math.min(n, this.glass.count - this.left - this.trickle.left);
		if (more <= 0) return;
		if (!this.trickle.left) this.trickle.next = this.time;
		this.trickle.left += more;
		this.trickle.every = over / this.trickle.left;
	}

	/** Puts `n` plain grains in the heap at once, with nothing to see on the way. Call `paint` after. */
	settle(n: number) {
		for (let done = 0; done < n; done++) {
			const k = this.next();
			if (k < 0) return;
			this.gone[k] = 1;
			this.left++;
			this.seatTone[this.seats] = 255;
			this.land(k, this.seats++, false);
		}
	}

	/**
	 * Starts processing a save from `source`: its grain leaves the surface of the pile for the neck.
	 * The grain is the next one due to leave, whatever its colour was: it trades colours with the
	 * nearest grain of that source. False when the top is empty.
	 */
	feature(source: number): boolean {
		const { glass } = this;
		const k = this.next();
		if (k < 0) return false;
		if (glass.source[k] !== source) {
			for (let j = k + 1; j < glass.count; j++) {
				if (this.gone[j] || glass.source[j] !== source) continue;
				glass.source[j] = glass.source[k];
				const tone = glass.tone[j] % SHADES.length;
				glass.tone[j] = glass.source[k] * SHADES.length + tone;
				if (this.inTop[j]) {
					this.rest.fillStyle = glass.palette[glass.tone[j]];
					this.rest.fillRect(glass.topX[j] - glass.cell / 2, glass.topY[j] - glass.cell / 2, glass.cell, glass.cell);
				}
				break;
			}
			glass.source[k] = source;
			glass.tone[k] = source * SHADES.length + 1;
		}
		this.leave(k);
		this.k = k;
		this.seat = -1;
		this.stage = 'lift';
		this.along = 0;
		this.steps = 0;
		this.featuredSource = source;
		this.x = glass.topX[k];
		this.y = glass.topY[k];
		return true;
	}

	/** Moves everything on by `passed` seconds. */
	advance(passed: number) {
		const { glass, moving } = this;
		const { cell } = glass;
		const half = cell / 2;
		this.time += passed;
		const box = this.box;
		if (box) moving.clearRect(box[0] - 1, box[1] - 1, box[2] - box[0] + 2, box[3] - box[1] + 2);
		let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
		let tone = -1;
		const draw = (k: number, x: number, y: number) => {
			x = Math.round(x - half);
			y = Math.round(y - half);
			if (glass.tone[k] !== tone) moving.fillStyle = glass.palette[(tone = glass.tone[k])];
			moving.fillRect(x, y, cell, cell);
			if (x < x0) x0 = x;
			if (y < y0) y0 = y;
			if (x + cell > x1) x1 = x + cell;
			if (y + cell > y1) y1 = y + cell;
		};

		// The saves collecting in the top.
		if (this.pour < 1) {
			this.pour = this.instant ? 1 : Math.min(1, this.pour + this.pouring * passed);
			for (let n = this.poured; n < glass.count; n++) {
				const k = glass.pourOrder[n];
				const arriving = this.pour >= 1 ? 1 : (this.pour - glass.pourAt[k]) / POUR_LENGTH;
				if (arriving <= 0) break;
				if (this.gone[k] || this.inTop[k]) { if (n === this.poured) this.poured++; continue; }
				if (arriving >= 1) {
					this.inTop[k] = 1;
					this.rest.fillStyle = glass.palette[glass.tone[k]];
					this.rest.fillRect(glass.topX[k] - half, glass.topY[k] - half, cell, cell);
					if (n === this.poured) this.poured++;
				} else draw(k, glass.topX[k], -cell + (glass.topY[k] + cell) * arriving * arriving);
			}
		}

		// Plain grains setting off.
		while (this.trickle.left > 0 && this.trickle.next <= this.time) {
			const k = this.next();
			if (k < 0) { this.trickle.left = 0; break; }
			this.leave(k);
			this.trickle.left--;
			const seat = this.seats++;
			this.seatTone[seat] = 255;
			if (this.instant) this.land(k, seat, true);
			else this.movers.push({ k, seat, from: this.trickle.next, length: PLAIN * (0.9 + noise(k + 5) * 0.3) });
			this.trickle.next += this.trickle.every;
		}

		// And on their way.
		const head = this.next();
		const surface = head < 0 ? glass.neckTop : glass.craterY[head] + cell;
		let kept = 0;
		for (const one of this.movers) {
			const u = (this.time - one.from) / one.length;
			if (u >= 1) { this.land(one.k, one.seat, true); continue; }
			this.movers[kept++] = one;
			this.place(one.k, one.seat, u);
			// Under the surface of the pile it is out of sight, until it comes out at the neck.
			if (u >= TRIP.slide && u < TRIP.sink && this.at.y > surface) continue;
			draw(one.k, this.at.x, this.at.y);
		}
		this.movers.length = kept;
		this.box = x1 > x0 ? [x0, y0, x1, y1] : null;

		// The featured grain. It is not painted here: whoever shows the glass puts a mark at `x`, `y`.
		if (this.stage) {
			const k = this.k;
			const step = this.instant ? 1e3 : passed;
			if (this.stage === 'lift') {
				this.along += step / LIFT;
				if (this.along >= 1) { this.stage = 'neck'; this.along = 0; }
				else {
					const middle = glass.cx;
					const u = this.along;
					if (u < 0.6) {
						const t = ease(u / 0.6);
						this.x = glass.topX[k] + (middle - glass.topX[k]) * t;
						this.y = glass.topY[k] + (glass.craterY[k] - glass.topY[k]) * t;
					} else {
						this.x = middle;
						this.y = glass.craterY[k] + (glass.neckTop - glass.craterY[k]) * ease((u - 0.6) / 0.4);
					}
				}
			}
			if (this.stage === 'neck') {
				const out = glass.stations + 1;
				this.along = Math.min(Math.min(this.goal, out), this.along + step * this.rate);
				this.steps = Math.min(glass.stations, Math.floor(this.along + 1e-6));
				this.x = glass.cx;
				this.y = glass.neckTop + ((glass.neckBottom - glass.neckTop) * this.along) / out;
				if (this.along >= out) {
					this.stage = 'fall';
					this.along = 0;
					this.seat = this.seats++;
					this.seatTone[this.seat] = 255;
				}
			} else if (this.stage === 'fall') {
				this.along += step;
				const seat = this.seat;
				if (this.along >= DROP + SETTLE) {
					this.land(k, seat, true);
					this.stage = null;
					this.k = -1;
				} else if (this.along < DROP) {
					const t = this.along / DROP;
					this.x = glass.cx;
					this.y = glass.neckBottom + (glass.heapTop[seat] - glass.neckBottom) * t * t;
				} else {
					const t = (this.along - DROP) / SETTLE;
					const eased = 1 - (1 - t) * (1 - t);
					this.x = glass.cx + (glass.heapX[seat] - glass.cx) * eased;
					this.y = glass.heapTop[seat] + (glass.heapY[seat] - glass.heapTop[seat]) * eased;
				}
			}
		}
	}

	/** Where a plain grain is, `u` (0 to 1) of the way from its seat in the top to `seat` in the heap. */
	private place(k: number, seat: number, u: number) {
		const { glass, at } = this;
		const middle = glass.cx + glass.offset[k];
		if (u < TRIP.slide) {
			const t = ease(u / TRIP.slide);
			at.x = glass.topX[k] + (middle - glass.topX[k]) * t;
			at.y = glass.topY[k] + (glass.craterY[k] - glass.topY[k]) * t;
		} else if (u < TRIP.sink) {
			at.x = middle;
			at.y = glass.craterY[k] + (glass.neckTop - glass.craterY[k]) * ((u - TRIP.slide) / (TRIP.sink - TRIP.slide));
		} else if (u < TRIP.neck) {
			at.x = middle;
			at.y = glass.neckTop + (glass.neckBottom - glass.neckTop) * ((u - TRIP.sink) / (TRIP.neck - TRIP.sink));
		} else if (u < TRIP.drop) {
			const t = (u - TRIP.neck) / (TRIP.drop - TRIP.neck);
			at.x = middle;
			at.y = glass.neckBottom + (glass.heapTop[seat] - glass.neckBottom) * t * (0.5 + 0.5 * t);
		} else {
			const t = (u - TRIP.drop) / (1 - TRIP.drop);
			const eased = 1 - (1 - t) * (1 - t);
			at.x = middle + (glass.heapX[seat] - middle) * eased;
			at.y = glass.heapTop[seat] + (glass.heapY[seat] - glass.heapTop[seat]) * eased;
		}
	}
}
