/**
 * A whole table as Markdown, read from its saved canvas without opening it: what "Copy as
 * Markdown" puts on the clipboard from the list of tables. It is the same outline as copying
 * everything on the open table (`canvas/copyOutline.ts`), under the table's name as a heading.
 *
 * Pure: it reads a tldraw snapshot's records, so it runs anywhere, with no editor.
 */
import { BLOCK_SHAPE } from './tables';
import { outlineMarkdown, type OutlineNode } from './table-outline';
import { richMarkdownLines } from './markdown-tree';
import type { RichNode } from './voice-notes';
import { parseTranscript, transcriptMarkdown } from './transcript';

/** A shape as it is saved: what the outline reads of it. */
export interface ShapeRecord {
	id: string;
	type: string;
	x?: number;
	y?: number;
	parentId?: string;
	props?: Record<string, unknown>;
}

/** A picture's address and file name, from its asset. */
export type AssetLookup = (id: string) => { src?: string; name?: string } | undefined;

const short = (id: string) => id.replace(/^shape:/, '');
const absolute = (address: string, origin: string) => (address.startsWith('/') ? new URL(address, origin).href : address);

/** A shape's words as Markdown lines, or none for what has no words (a drawing, a line). */
export function shapeLines(shape: ShapeRecord, asset: AssetLookup, origin: string): string[] {
	const props = (shape.props ?? {}) as { name?: string; kind?: string; title?: string; url?: string; excerpt?: string; quote?: string; assetId?: string; richText?: { content?: RichNode[] } };
	if (shape.type === 'frame') return [props.name?.trim() || 'Area'];
	if (shape.type === BLOCK_SHAPE) {
		// A transcript is copied whole: every passage, with who said it and when.
		if (props.kind === 'transcript') return transcriptMarkdown((props.title ?? '').replace(/\s+/g, ' ').trim() || 'Transcript', parseTranscript(props.excerpt ?? '')).split('\n').filter(Boolean);
		const title = (props.title ?? '').replace(/\s+/g, ' ').trim() || props.url || '';
		const url = props.url ? absolute(props.url, origin) : '';
		const said = (props.quote || '').replace(/\s+/g, ' ').trim();
		return title ? [url && /^https?:/.test(url) ? `[${title}](${url})` : title, ...(said ? [`> ${said}`] : [])] : [];
	}
	if (shape.type === 'image') {
		const found = props.assetId ? asset(props.assetId) : undefined;
		const address = absolute(found?.src ?? '', origin);
		return /^https?:/.test(address) ? [`![${found?.name ?? ''}](${address})`] : ['(picture)'];
	}
	return props.richText ? richMarkdownLines(props.richText) : [];
}

/** The table's name as a heading, then everything on it as an outline. */
export function documentMarkdown(name: string, document: unknown, origin: string): string {
	const heading = `# ${name.replace(/\s+/g, ' ').trim() || 'Untitled table'}`;
	const store = (document as { store?: Record<string, unknown> } | null)?.store;
	if (!store || typeof store !== 'object') return heading;
	const records = Object.values(store) as { typeName?: string; id?: string }[];
	const shapes = new Map<string, ShapeRecord>();
	const assets = new Map<string, { src?: string; name?: string }>();
	const bindings: { type?: string; fromId?: string; toId?: string; props?: { terminal?: string } }[] = [];
	for (const record of records) {
		if (!record || typeof record !== 'object' || typeof record.id !== 'string') continue;
		if (record.typeName === 'shape') shapes.set(record.id, record as unknown as ShapeRecord);
		else if (record.typeName === 'asset') assets.set(record.id, ((record as { props?: { src?: string; name?: string } }).props) ?? {});
		else if (record.typeName === 'binding') bindings.push(record as (typeof bindings)[number]);
	}

	// Where a shape is on the page: inside an area or a group, its place is counted from theirs.
	const place = (shape: ShapeRecord) => {
		let x = Number(shape.x) || 0;
		let y = Number(shape.y) || 0;
		for (let at = shapes.get(shape.parentId ?? ''), steps = 0; at && steps < 50; at = shapes.get(at.parentId ?? ''), steps++) {
			x += Number(at.x) || 0;
			y += Number(at.y) || 0;
		}
		return { x, y };
	};

	const nodes: OutlineNode[] = [];
	for (const shape of shapes.values()) {
		if (shape.type === 'arrow' || shape.type === 'group') continue;
		const lines = shapeLines(shape, (id) => assets.get(id), origin);
		if (!lines.length) continue;
		// Inside a group, what holds it is the group's area, if any.
		let holder = shape.parentId ?? '';
		while (shapes.get(holder)?.type === 'group') holder = shapes.get(holder)!.parentId ?? '';
		nodes.push({ id: short(shape.id), lines, ...place(shape), ...(shapes.get(holder)?.type === 'frame' ? { within: short(holder) } : {}) });
	}

	const ends = new Map<string, { start?: string; end?: string }>();
	for (const binding of bindings) {
		if (binding.type !== 'arrow' || !binding.fromId || !binding.toId) continue;
		const terminal = binding.props?.terminal;
		if (terminal !== 'start' && terminal !== 'end') continue;
		const end = ends.get(binding.fromId) ?? {};
		end[terminal] = short(binding.toId);
		ends.set(binding.fromId, end);
	}
	// An arrow drawn with its head at the start points the other way.
	const links = [...ends.entries()].flatMap(([id, end]) => {
		if (!end.start || !end.end) return [];
		const props = shapes.get(id)?.props as { arrowheadStart?: string; arrowheadEnd?: string } | undefined;
		const backwards = (props?.arrowheadStart ?? 'none') !== 'none' && (props?.arrowheadEnd ?? 'arrow') === 'none';
		return [backwards ? { from: end.end, to: end.start } : { from: end.start, to: end.end }];
	});

	const outline = outlineMarkdown(nodes, links);
	return outline ? `${heading}\n\n${outline}` : heading;
}
