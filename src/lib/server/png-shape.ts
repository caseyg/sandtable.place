/**
 * A PNG made see-through in two corners: what turns a rectangle cut from a page (`cutFromPage`)
 * into a selection's shape, the first line starting where its words start and the last ending
 * where they end. `IMAGES` can cut but not clear, so the few pixels are read and written here,
 * with the platform's own deflate. Only 8-bit RGB and RGBA without interlacing are read: what
 * `IMAGES` gives back.
 */

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

async function through(bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
	const out = new Response(new Blob([bytes as Uint8Array<ArrayBuffer>]).stream().pipeThrough(stream));
	return new Uint8Array(await out.arrayBuffer());
}

export interface Pixels { width: number; height: number; rgba: Uint8Array }

/** A PNG's pixels as RGBA, or null for one this doesn't read. */
export async function readPng(data: ArrayBuffer | Uint8Array): Promise<Pixels | null> {
	const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
	if (bytes.length < 33 || SIGNATURE.some((byte, at) => bytes[at] !== byte)) return null;
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	let width = 0, height = 0, channels = 0;
	const parts: Uint8Array[] = [];
	for (let at = 8; at + 8 <= bytes.length; ) {
		const length = view.getUint32(at);
		const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
		const body = bytes.subarray(at + 8, at + 8 + length);
		if (type === 'IHDR') {
			width = view.getUint32(at + 8);
			height = view.getUint32(at + 12);
			const depth = body[8], colour = body[9], interlaced = body[12];
			if (depth !== 8 || interlaced || (colour !== 2 && colour !== 6)) return null;
			channels = colour === 6 ? 4 : 3;
		} else if (type === 'IDAT') parts.push(body);
		else if (type === 'IEND') break;
		at += 12 + length;
	}
	if (!width || !height || !channels || !parts.length) return null;
	const packed = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
	let filled = 0;
	for (const part of parts) { packed.set(part, filled); filled += part.length; }
	const raw = await through(packed, new DecompressionStream('deflate'));
	const stride = width * channels;
	if (raw.length < height * (stride + 1)) return null;
	const rows = new Uint8Array(height * stride);
	for (let y = 0; y < height; y++) {
		const filter = raw[y * (stride + 1)];
		const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
		const out = y * stride, above = out - stride;
		for (let x = 0; x < stride; x++) {
			const a = x >= channels ? rows[out + x - channels] : 0;
			const b = y ? rows[above + x] : 0;
			const c = y && x >= channels ? rows[above + x - channels] : 0;
			let value = line[x];
			if (filter === 1) value += a;
			else if (filter === 2) value += b;
			else if (filter === 3) value += (a + b) >> 1;
			else if (filter === 4) {
				const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
				value += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
			}
			rows[out + x] = value & 0xff;
		}
	}
	if (channels === 4) return { width, height, rgba: rows };
	const rgba = new Uint8Array(width * height * 4);
	for (let at = 0, to = 0; at < rows.length; at += 3, to += 4) {
		rgba[to] = rows[at]; rgba[to + 1] = rows[at + 1]; rgba[to + 2] = rows[at + 2]; rgba[to + 3] = 255;
	}
	return { width, height, rgba };
}

const CRC_TABLE = (() => {
	const table = new Uint32Array(256);
	for (let n = 0; n < 256; n++) {
		let c = n;
		for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
		table[n] = c >>> 0;
	}
	return table;
})();

function crc(bytes: Uint8Array): number {
	let c = 0xffffffff;
	for (const byte of bytes) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
	return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, body: Uint8Array): Uint8Array {
	const out = new Uint8Array(12 + body.length);
	const view = new DataView(out.buffer);
	view.setUint32(0, body.length);
	for (let at = 0; at < 4; at++) out[4 + at] = type.charCodeAt(at);
	out.set(body, 8);
	view.setUint32(8 + body.length, crc(out.subarray(4, 8 + body.length)));
	return out;
}

/** RGBA pixels as a PNG. */
export async function writePng({ width, height, rgba }: Pixels): Promise<Uint8Array> {
	const header = new Uint8Array(13);
	const view = new DataView(header.buffer);
	view.setUint32(0, width);
	view.setUint32(4, height);
	header.set([8, 6, 0, 0, 0], 8);
	const stride = width * 4;
	const raw = new Uint8Array(height * (stride + 1));
	for (let y = 0; y < height; y++) raw.set(rgba.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
	const parts = [new Uint8Array(SIGNATURE), chunk('IHDR', header), chunk('IDAT', await through(raw, new CompressionStream('deflate'))), chunk('IEND', new Uint8Array())];
	const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
	let at = 0;
	for (const part of parts) { out.set(part, at); at += part.length; }
	return out;
}

/** The corners left out of a selection's shape, in the picture's pixels: before the first line's start, above where it meets the next; past the last line's end, below where it meets the one before. */
export interface SelectionShape { firstLeft: number; firstBottom: number; lastRight: number; lastTop: number }

/** A PNG with the corners outside a selection's shape made see-through; the PNG as it was when there is nothing to clear or it can't be read. */
export async function shapePng(data: ArrayBuffer, shape: SelectionShape): Promise<ArrayBuffer> {
	const pixels = await readPng(data);
	if (!pixels) return data;
	const { width, height, rgba } = pixels;
	const clear = (x0: number, x1: number, y0: number, y1: number) => {
		for (let y = Math.max(0, y0); y < Math.min(height, y1); y++)
			for (let x = Math.max(0, x0); x < Math.min(width, x1); x++) rgba[(y * width + x) * 4 + 3] = 0;
	};
	const firstLeft = Math.round(shape.firstLeft), firstBottom = Math.round(shape.firstBottom), lastRight = Math.round(shape.lastRight), lastTop = Math.round(shape.lastTop);
	if (firstLeft <= 0 && lastRight >= width) return data;
	clear(0, firstLeft, 0, firstBottom);
	clear(lastRight, width, lastTop, height);
	const out = await writePng(pixels);
	return out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength) as ArrayBuffer;
}
