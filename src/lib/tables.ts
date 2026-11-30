/**
 * Tables: canvases of blocks taken from the site (posts, books, wiki pages), Casey's Are.na, and the web (links).
 * Shared by the browser and the server; the canvas itself is a tldraw document.
 */

/**
 * `image` and `quote` are pieces taken out of a page: one of its pictures, or one of its paragraphs. `arena` is Casey's Are.na.
 * `transcript` is a voice note or a call kept as one block, its passages in its excerpt (`$lib/transcript`).
 */
export type BlockKind = 'post' | 'book' | 'wiki' | 'arena' | 'raindrop' | 'link' | 'image' | 'quote' | 'transcript';

/** What a block shows, saved with it so a table reads the same if the source moves or changes. */
export interface Block {
	kind: BlockKind;
	/** Opened on double-click. Site pages are root-relative; others are absolute. */
	url: string;
	/** A quote's title is the page it comes from; its words are the excerpt. */
	title: string;
	/** A short line under the title: post type and date, a book's author, a link's host. */
	meta?: string;
	excerpt?: string;
	image?: string;
	/** An emoji for the corner tile; defaults to the kind's. */
	icon?: string;
	/**
	 * What the block is where it was saved, so its tags can be read and changed there:
	 * `raindrop:<id>` or `readwise:document|highlight|book:<id>` (see `src/lib/tag-edits.ts`).
	 */
	ref?: string;
	/**
	 * `card`: drawn as a source card (`SourceCard`), the form a saved page takes on a map: its
	 * picture or a title tile, its title, a quote and where it is from (see `src/lib/table-card.ts`).
	 *
	 * `clip`: a quote drawn as a clipping, its words photographed on their page in the page's own
	 * type (see `src/lib/table-clipping.ts`).
	 */
	form?: 'card' | 'clip';
	/** A source card's quote: words taken from the page exactly as written there. */
	quote?: string;
	/** The quote is Casey's own highlight. */
	marked?: boolean;
}

/** A table as the browse page lists it. */
export interface TableSummary {
	id: string;
	/** The id of the person whose table it is. Only they change its settings, publish it or invite others. */
	owner: string;
	/** Their name and handle, where the summary was read with them (the browse page, a table's page). */
	ownerName?: string;
	ownerHandle?: string | null;
	name: string;
	/** ISO timestamps. */
	created: string;
	updated: string;
	/** How many blocks are on it. */
	count: number;
	/** The first few blocks, for a card whose picture doesn't load. */
	preview: Block[];
	/**
	 * Whether visitors can see it. New tables start as drafts (false), seen only by the owner; tables
	 * from before drafts have no flag and stay public.
	 */
	published?: boolean;
}

/** A table with its canvas: a tldraw store snapshot's document (`{ store, schema }`). */
export interface Table extends TableSummary {
	document: unknown;
	/** ISO time the canvas was last looked at for its history (`$lib/table-history`): versions are kept a little apart. */
	versioned?: string;
}

export const BLOCK_SHAPE = 'site-block';

/**
 * How something added from the Add menu is joined to what it was found by. A `piece` comes of the
 * block's own page and gets a solid line, with 🔗 on it when it is a page the block links out to;
 * something `alike` is no direct link and gets a dashed line.
 */
export type LinkAs = 'piece' | 'alike';
export const isLinkAs = (value: unknown): value is LinkAs => value === 'piece' || value === 'alike';
/** A piece that is another page, one its block links out to; a picture or a passage is part of the block's own page. */
export const linksOut = (block: Pick<Block, 'kind'>) => block.kind !== 'image' && block.kind !== 'quote' && block.kind !== 'transcript';
export const LINK_MARK = '🔗';
export const KIND_ICON: Record<BlockKind, string> = { post: '📡', book: '📚', wiki: '🌱', arena: '✳️', raindrop: '💧', link: '🔗', image: '🖼️', quote: '✂️', transcript: '🎙️' };
export const KIND_LABEL: Record<BlockKind, string> = { post: 'Post', book: 'Book', wiki: 'Wiki', arena: 'Are.na', raindrop: 'Raindrop', link: 'Link', image: 'Image', quote: 'Excerpt', transcript: 'Transcript' };
/** Are.na blocks' emoji by their type; channels have their own. */
export const ARENA_ICON: Record<string, string> = { channel: '✳️', image: '🖼️', link: '🔗', text: '📝', embed: '🎬', attachment: '📎' };
/** Post types' emoji, as in the posts feed. */
export const POST_ICON: Record<string, string> = { note: '📝', article: '📄', photo: '📷', video: '🎬', bookmark: '🔖', like: '⭐', repost: '🔁', reply: '💬', checkin: '📍', rsvp: '📅' };

export const MAX_NAME = 120;
export const MAX_TABLES = 500;
export const MAX_DOCUMENT_BYTES = 2_000_000;
const MAX_TEXT = 600;
const PREVIEW_COUNT = 4;

export const isBlockKind = (value: unknown): value is BlockKind => typeof value === 'string' && Object.hasOwn(KIND_ICON, value);

/** What tells blocks apart: their address, and their picture for pictures taken from the same page. */
export const blockKey = (block: Pick<Block, 'url' | 'image'>) => (block.image ? `${block.url} ${block.image}` : block.url);
/** A piece taken out of a page (one of its pictures or paragraphs), which shares the page's address. */
const isPiece = (block: Pick<Block, 'kind'>) => block.kind === 'image' || block.kind === 'quote';

const TRACKERS = /^(utm_\w+|fbclid|gclid|mc_cid|mc_eid|igshid)$/i;

/**
 * An address as the thing it leads to, so the same page saved in two places reads as one: without
 * its scheme, `www.`, fragment, campaign tags or closing slash, its host in lower case.
 */
export function linkKey(url: string): string {
	try {
		const local = url.startsWith('/');
		const parsed = new URL(url, 'https://site.invalid');
		const query = [...parsed.searchParams].filter(([name]) => !TRACKERS.test(name)).toSorted(([a], [b]) => a.localeCompare(b));
		const search = query.length ? `?${new URLSearchParams(query)}` : '';
		const path = parsed.pathname.replace(/\/+$/, '');
		return `${local ? '' : parsed.host.toLowerCase().replace(/^www\./, '')}${path || (local ? '/' : '')}${search}`;
	} catch {
		return url.trim();
	}
}

/** What tells one thing in a list from another: a whole thing by where it leads, whichever source it came from, a piece by itself. */
export const sameKey = (block: Pick<Block, 'kind' | 'url' | 'image'>) => (isPiece(block) ? blockKey(block) : `= ${linkKey(block.url)}`);

/** A block on a table, as the Add menu looks for it: itself (`blockKey`), and for a whole thing where it leads. */
export const placedKeys = (block: Pick<Block, 'kind' | 'url' | 'image'>) => [...new Set([blockKey(block), sameKey(block)])];

/** Whether a block is on a table already, given the table's `placedKeys`: the block itself, or the same link from another source. */
export function placedTest(placed: Iterable<string>): (block: Pick<Block, 'kind' | 'url' | 'image'>) => boolean {
	const there = new Set(placed);
	return (block) => there.has(blockKey(block)) || there.has(sameKey(block));
}

/** Somewhere a block stands on a table: its id, and its middle on the page. */
export interface PlacedSpot {
	id: string;
	x: number;
	y: number;
}

/**
 * Which of a block's places on a table to go to: the one nearest the middle of the view, or, when
 * one of them is what is selected, the next after it (in the order given), so that going again
 * walks through them all.
 */
export function nextPlaced<Spot extends PlacedSpot>(spots: Spot[], selected: string | undefined, middle: { x: number; y: number }): Spot | undefined {
	const at = spots.findIndex((spot) => spot.id === selected);
	if (at >= 0) return spots[(at + 1) % spots.length];
	const far = (spot: Spot) => Math.hypot(spot.x - middle.x, spot.y - middle.y);
	return spots.toSorted((a, b) => far(a) - far(b))[0];
}

/** The names a saved thing's line starts with: where it was saved. */
const SOURCE_NAMES = ['Are.na', 'Raindrop', 'Readwise'];
const SEP = ' · ';

/** A block's line naming every source the same link was found in: "Readwise, Raindrop · site · date". */
function withSources(block: Block, other: Block): Block {
	const parts = block.meta?.split(SEP) ?? [];
	const at = parts.findIndex((part) => part.split(', ').some((name) => SOURCE_NAMES.includes(name)));
	if (at < 0) return block;
	const have = parts[at].split(', ');
	const more = (other.meta?.split(SEP) ?? []).flatMap((part) => part.split(', ')).filter((name) => SOURCE_NAMES.includes(name) && !have.includes(name));
	if (!more.length) return block;
	return { ...block, meta: parts.with(at, [...have, ...more].join(', ')).join(SEP) };
}

/**
 * A list with the same link listed once: where two sources saved one page, the first line stays
 * and names both, and takes the other's picture or excerpt if it has none.
 */
export function mergeSame<T>(things: T[], blockOf: (thing: T) => Block, merged: (kept: T, block: Block, other: T) => T): T[] {
	const out: T[] = [], where = new Map<string, number>();
	for (const thing of things) {
		const block = blockOf(thing), key = sameKey(block), at = where.get(key);
		if (at === undefined) {
			where.set(key, out.length);
			out.push(thing);
			continue;
		}
		const kept = blockOf(out[at]);
		const filled = { ...kept, ...(!kept.image && block.image ? { image: block.image } : {}), ...(!kept.excerpt && block.excerpt ? { excerpt: block.excerpt } : {}) };
		out[at] = merged(out[at], withSources(filled, block), thing);
	}
	return out;
}

/** Blocks with the same link listed once (`mergeSame`). */
export const mergeBlocks = (blocks: Block[]): Block[] => mergeSame(blocks, (block) => block, (_kept, block) => block);

export const validId = (value: unknown): value is string => typeof value === 'string' && /^[a-z0-9-]{4,40}$/.test(value);

export function newTableId(): string {
	const bytes = crypto.getRandomValues(new Uint8Array(6));
	return Array.from(bytes, (byte) => byte.toString(36).padStart(2, '0')).join('').slice(0, 10);
}

export function cleanName(value: unknown): string | null {
	if (typeof value !== 'string') return null;
	const name = value.replace(/\s+/g, ' ').trim().slice(0, MAX_NAME);
	return name || null;
}

const text = (value: unknown, max = MAX_TEXT) => (typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : undefined);

/** A link a block may open: http(s), or a path on this site. */
export function blockUrl(value: unknown): string | null {
	if (typeof value !== 'string') return null;
	const url = value.trim();
	if (/^\/(?!\/)/.test(url)) return url.slice(0, 2000);
	try {
		const parsed = new URL(url);
		return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.href.slice(0, 2000) : null;
	} catch {
		return null;
	}
}

/** Imagery may come from this site or https only. */
function imageUrl(value: unknown): string | undefined {
	const url = blockUrl(value);
	return url && (url.startsWith('/') || url.startsWith('https:')) ? url : undefined;
}

/** A block's `ref`: a saved thing's source and id, nothing else. */
const BLOCK_REF = /^(?:raindrop|readwise)(?::[0-9a-z]{1,40}){1,2}$/;

export function cleanBlock(value: unknown): Block | null {
	if (!value || typeof value !== 'object') return null;
	const raw = value as Record<string, unknown>;
	const url = blockUrl(raw.url);
	const title = text(raw.title, 300);
	if (!isBlockKind(raw.kind) || !url || !title) return null;
	const ref = typeof raw.ref === 'string' && BLOCK_REF.test(raw.ref) ? raw.ref : undefined;
	const card = raw.form === 'card' ? { form: 'card' as const, ...(text(raw.quote, 400) ? { quote: text(raw.quote, 400), ...(raw.marked === true ? { marked: true } : {}) } : {}) } : {};
	const clip = raw.form === 'clip' && raw.kind === 'quote' ? { form: 'clip' as const } : {};
	return { kind: raw.kind, url, title, meta: text(raw.meta, 200), excerpt: text(raw.excerpt), image: imageUrl(raw.image), icon: text(raw.icon, 16), ...(ref ? { ref } : {}), ...card, ...clip };
}

/** The block a kind of shape stands for, or null for drawings, notes and arrows. */
function shapeBlock(record: unknown): { block: Block; y: number; x: number } | null {
	if (!record || typeof record !== 'object') return null;
	const shape = record as { typeName?: string; type?: string; x?: number; y?: number; props?: unknown };
	if (shape.typeName !== 'shape' || shape.type !== BLOCK_SHAPE) return null;
	const block = cleanBlock(shape.props);
	return block ? { block, x: Number(shape.x) || 0, y: Number(shape.y) || 0 } : null;
}

/** Counts a document's blocks and picks the top-left few, reading order, for the browse card. */
export function summarizeDocument(document: unknown): { count: number; preview: Block[] } {
	const store = (document as { store?: Record<string, unknown> } | null)?.store;
	if (!store || typeof store !== 'object') return { count: 0, preview: [] };
	const blocks = Object.values(store).map(shapeBlock).filter((entry) => entry !== null);
	blocks.sort((a, b) => a.y - b.y || a.x - b.x);
	return { count: blocks.length, preview: blocks.slice(0, PREVIEW_COUNT).map((entry) => entry.block) };
}

/** A saved document must be a tldraw snapshot document and small enough to keep. */
export function validDocument(value: unknown): boolean {
	if (!value || typeof value !== 'object') return false;
	const { store, schema } = value as { store?: unknown; schema?: unknown };
	if (!store || typeof store !== 'object' || !schema || typeof schema !== 'object') return false;
	return JSON.stringify(value).length <= MAX_DOCUMENT_BYTES;
}

export function emptyTable(name: string, owner: string, id = newTableId(), now = new Date().toISOString()): Table {
	return { id, owner, name, created: now, updated: now, count: 0, preview: [], document: null, published: false };
}

/** Whether visitors may see a table: every table but a draft. */
export const isPublished = (table: Pick<TableSummary, 'published'>) => table.published !== false;

export function toSummary({ document: _document, versioned: _versioned, ownerName: _name, ownerHandle: _handle, ...summary }: Table): TableSummary {
	return summary;
}

/** Newest change first. */
export const byUpdated = (a: TableSummary, b: TableSummary) => b.updated.localeCompare(a.updated);

/** The emoji in a block's corner. */
export const blockIcon = (block: Pick<Block, 'kind' | 'icon'>) => block.icon || KIND_ICON[block.kind];

/** Where double-clicking a block goes; site paths resolve against this origin. */
export function blockHref(block: Pick<Block, 'url'>, origin: string): string {
	return new URL(block.url, origin).href;
}

const SITE_HOSTS = new Set(['sandtable.place', 'www.sandtable.place']);

/** A link pasted or typed in: this site's own pages keep a site path; the rest stay links. */
export function linkBlock(input: string, origin?: string): Block | null {
	const raw = input.trim();
	if (!raw) return null;
	let url: URL;
	try {
		url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : `https://${raw}`);
	} catch {
		return null;
	}
	if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
	const host = url.hostname.replace(/^www\./, '');
	const local = SITE_HOSTS.has(url.hostname) || (origin !== undefined && url.origin === origin);
	const path = decodeURIComponent(url.pathname.replace(/\/+$/, ''));
	const title = path && path !== '' ? `${host}${path}` : host;
	if (local) return { kind: 'link', url: `${url.pathname}${url.search}${url.hash}`, title: path || 'Sandtable', meta: 'sandtable.place', icon: '🏠' };
	return { kind: 'link', url: url.href, title, meta: host, image: `/api/screenshot?url=${encodeURIComponent(url.href)}` };
}

/**
 * Whether what was typed in a search box reads as a web address rather than words to search for:
 * one run with no spaces that starts `http(s)://` or has a dotted host (`example.com/page`).
 */
export function typedLink(input: string): boolean {
	const raw = input.trim();
	if (!raw || /\s/.test(raw)) return false;
	if (!/^https?:\/\//i.test(raw) && !/^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}([/?#]\S*)?$/i.test(raw)) return false;
	return linkBlock(raw) !== null;
}

/** Whose Are.na a channel is, as its card says. */
export const ARENA_USER_NAME = 'Casey Gollan';

/**
 * What an Are.na block is, read from its line (`Channel · 12 blocks`, `Image · site.com`, `Private · Text`):
 * its type in lower case, whether only Casey can see it, and the rest of the line.
 */
export function arenaKind(block: Pick<Block, 'meta'>): { type: string; private: boolean; detail: string } {
	const parts = (block.meta ?? '').split(' · ').map((part) => part.trim()).filter(Boolean);
	const hidden = parts[0] === 'Private';
	if (hidden) parts.shift();
	const type = parts.shift()?.toLowerCase() || 'block';
	return { type, private: hidden, detail: parts.join(' · ') };
}
