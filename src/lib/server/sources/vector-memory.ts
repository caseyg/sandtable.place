/**
 * Every vector of a person's copy held in memory, so finding what is near something is arithmetic
 * over one array instead of reading every vector out of the database again for each question.
 *
 * Each vector is kept as one byte a number (scaled to its own largest number), a quarter of the
 * memory of the stored copy. The closest few hundred by those bytes are then compared again with
 * the stored numbers, so the order of what is shown is exact.
 *
 * Kept up to date as vectors are saved and documents removed; forgotten (and read again when next
 * asked) when every vector is. Past `MOST_BYTES` it isn't held at all, and the database is read as before.
 */

/** The most memory the bytes may take: the object has 128 MB in all, and syncing needs room too. */
export const MOST_BYTES = 40_000_000;

interface Shelf {
	/** Numbers a vector. */
	dims: number;
	/** One byte a number, `dims` a vector, slot after slot. */
	bytes: Int8Array;
	/** What each byte stands for, a slot each. */
	scale: Float32Array;
	/** The document each slot is, and whether it is the words' vector or the picture's. */
	keys: string[];
	whats: string[];
	/** Slots whose document is gone. */
	gone: Uint8Array;
	count: number;
}

export interface Near { key: string; score: number; what: string }

export class VectorMemory {
	/**
	 * `most`: the bytes it may hold. `shorten`: each vector cut to its first this many numbers (and
	 * made unit length again) for comparing in memory, which the embedding models allow (their
	 * vectors are trained to be cut short); the stored numbers still put what is found in order.
	 */
	constructor(private readonly most = MOST_BYTES, private readonly shorten?: number) {}
	private shelves = new Map<number, Shelf>();
	private slots = new Map<string, { dims: number; slot: number }>();
	private size = 0;
	/** Too many to hold: the database is read for each question. */
	tooMany = false;

	get count(): number { return this.size; }

	/** Keeps a vector, unit length already, in place of the one it had. */
	put(key: string, what: string, whole: ArrayLike<number>): void {
		if (this.tooMany) return;
		const vector = this.short(whole);
		const dims = vector.length;
		const at = this.slots.get(`${key}\t${what}`);
		let shelf = this.shelves.get(dims);
		let slot: number;
		if (at && at.dims === dims) slot = at.slot;
		else {
			if (at) this.drop(key, what);
			if (this.bytesHeld() + dims > this.most) {
				this.tooMany = true;
				this.clear(true);
				return;
			}
			if (!shelf) this.shelves.set(dims, (shelf = { dims, bytes: new Int8Array(dims * 64), scale: new Float32Array(64), keys: [], whats: [], gone: new Uint8Array(64), count: 0 }));
			slot = shelf.count++;
			if (slot >= shelf.scale.length) grow(shelf);
			this.size++;
		}
		shelf = this.shelves.get(dims)!;
		let most = 0;
		for (let index = 0; index < dims; index++) most = Math.max(most, Math.abs(vector[index]));
		const scale = most / 127 || 1;
		const offset = slot * dims;
		for (let index = 0; index < dims; index++) shelf.bytes[offset + index] = Math.round(vector[index] / scale);
		shelf.scale[slot] = scale;
		shelf.keys[slot] = key;
		shelf.whats[slot] = what;
		shelf.gone[slot] = 0;
		this.slots.set(`${key}\t${what}`, { dims, slot });
	}

	/** A document's vectors are gone. */
	remove(key: string): void {
		for (const what of ['text', 'image', 'passage']) this.drop(key, what);
	}

	/** Every vector is gone, or will be read again. */
	clear(keepTooMany = false): void {
		this.shelves.clear();
		this.slots.clear();
		this.size = 0;
		if (!keepTooMany) this.tooMany = false;
	}

	/**
	 * The `count` slots nearest `query` by their bytes, best first: candidates for the stored numbers
	 * to put in their exact order. Only vectors as long as `query` are compared.
	 */
	candidates(query: ArrayLike<number>, options: { what?: string; not?: string; count: number }): { key: string; what: string; score: number }[] {
		const asked = this.short(query);
		const shelf = this.shelves.get(asked.length);
		if (!shelf || !shelf.count) return [];
		const dims = shelf.dims, count = options.count;
		// The best so far, kept as a small heap by score: the worst of them at the top, to be pushed out.
		const heapScore = new Float32Array(count), heapSlot = new Int32Array(count);
		let held = 0;
		for (let slot = 0; slot < shelf.count; slot++) {
			if (shelf.gone[slot]) continue;
			// Asked for no kind, a document's own vectors: passages only when asked for.
			if (options.what ? shelf.whats[slot] !== options.what : shelf.whats[slot] === 'passage') continue;
			const offset = slot * dims;
			let dot = 0;
			for (let index = 0; index < dims; index++) dot += shelf.bytes[offset + index] * asked[index];
			const score = dot * shelf.scale[slot];
			if (held < count) {
				heapScore[held] = score; heapSlot[held] = slot;
				up(heapScore, heapSlot, held++);
			} else if (score > heapScore[0]) {
				heapScore[0] = score; heapSlot[0] = slot;
				down(heapScore, heapSlot, held);
			}
		}
		const found: { key: string; what: string; score: number }[] = [];
		for (let index = 0; index < held; index++) {
			const slot = heapSlot[index];
			if (shelf.keys[slot] === options.not) continue;
			found.push({ key: shelf.keys[slot], what: shelf.whats[slot], score: heapScore[index] });
		}
		return found.sort((a, b) => b.score - a.score);
	}

	/** A vector as it is compared here: cut short and made unit length again, when this memory shortens them. */
	private short(vector: ArrayLike<number>): Float32Array {
		if (!this.shorten || vector.length <= this.shorten) return Float32Array.from(vector);
		const cut = Float32Array.from({ length: this.shorten }, (_, index) => vector[index]);
		let norm = 0;
		for (const value of cut) norm += value * value;
		norm = Math.sqrt(norm) || 1;
		for (let index = 0; index < cut.length; index++) cut[index] /= norm;
		return cut;
	}

	/** Bytes held, for the room left to another memory. */
	get bytes(): number { return this.bytesHeld(); }

	private drop(key: string, what: string): void {
		const at = this.slots.get(`${key}\t${what}`);
		if (!at) return;
		const shelf = this.shelves.get(at.dims);
		if (shelf) shelf.gone[at.slot] = 1;
		this.slots.delete(`${key}\t${what}`);
		this.size--;
	}

	private bytesHeld(): number {
		let bytes = 0;
		for (const shelf of this.shelves.values()) bytes += shelf.bytes.length;
		return bytes;
	}
}

function grow(shelf: Shelf): void {
	const slots = shelf.scale.length * 2;
	const bytes = new Int8Array(slots * shelf.dims); bytes.set(shelf.bytes); shelf.bytes = bytes;
	const scale = new Float32Array(slots); scale.set(shelf.scale); shelf.scale = scale;
	const gone = new Uint8Array(slots); gone.set(shelf.gone); shelf.gone = gone;
}

// A min-heap on score, slots alongside.
function up(score: Float32Array, slot: Int32Array, at: number): void {
	while (at > 0) {
		const parent = (at - 1) >> 1;
		if (score[parent] <= score[at]) return;
		swap(score, slot, parent, at);
		at = parent;
	}
}
function down(score: Float32Array, slot: Int32Array, size: number): void {
	let at = 0;
	for (;;) {
		const left = at * 2 + 1, right = left + 1;
		let least = at;
		if (left < size && score[left] < score[least]) least = left;
		if (right < size && score[right] < score[least]) least = right;
		if (least === at) return;
		swap(score, slot, least, at);
		at = least;
	}
}
function swap(score: Float32Array, slot: Int32Array, a: number, b: number): void {
	const s = score[a]; score[a] = score[b]; score[b] = s;
	const t = slot[a]; slot[a] = slot[b]; slot[b] = t;
}
