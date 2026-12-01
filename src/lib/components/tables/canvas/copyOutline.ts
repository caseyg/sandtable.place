/**
 * Copying from a table puts an outline in Markdown on the clipboard as its plain text
 * (`$lib/table-outline`), beside tldraw's own copy of the shapes: pasted into a notes app, an
 * email or a Markdown file, a mind map comes out as a nested list, a block as a link to its page.
 * Pasted back onto a table, tldraw's copy wins and the shapes come back as they were.
 */
import lz from 'lz-string';
import { marked } from 'marked';
import type { Editor, TLArrowBinding, TLContent, TLFrameShape, TLImageShape, TLShape, TLShapeId } from 'tldraw';
import { BLOCK_SHAPE } from '$lib/tables';
import { outlineMarkdown, type OutlineNode } from '$lib/table-outline';
import { richMarkdownLines } from '$lib/markdown-tree';
import type { RichNode } from '$lib/voice-notes';
import { parseTranscript, transcriptMarkdown } from '$lib/transcript';

const short = (id: string) => id.replace(/^shape:/, '');

/** A shape's words as Markdown lines, or none for what has no words (a drawing, a line). */
function linesOf(editor: Editor, shape: TLShape, assets: TLContent['assets']): string[] {
	if (shape.type === 'frame') return [(shape as TLFrameShape).props.name?.trim() || 'Area'];
	if (shape.type === BLOCK_SHAPE) {
		const props = shape.props as { kind?: string; title?: string; url?: string; excerpt?: string; quote?: string };
		// A transcript is copied whole: every passage, with who said it and when.
		if (props.kind === 'transcript') return transcriptMarkdown((props.title ?? '').replace(/\s+/g, ' ').trim() || 'Transcript', parseTranscript(props.excerpt ?? '')).split('\n').filter(Boolean);
		const title = (props.title ?? '').replace(/\s+/g, ' ').trim() || props.url || '';
		const url = props.url ? (props.url.startsWith('/') ? new URL(props.url, location.origin).href : props.url) : '';
		const said = (props.quote || '').replace(/\s+/g, ' ').trim();
		return title ? [url && /^https?:/.test(url) ? `[${title}](${url})` : title, ...(said ? [`> ${said}`] : [])] : [];
	}
	if (shape.type === 'image') {
		const asset = assets.find((one) => one.id === (shape as TLImageShape).props.assetId) ?? (editor.getAsset((shape as TLImageShape).props.assetId!) as TLContent['assets'][number] | undefined);
		const src = (asset?.props as { src?: string } | undefined)?.src ?? '';
		const address = src.startsWith('/') ? new URL(src, location.origin).href : src;
		return /^https?:/.test(address) ? [`![${(asset?.props as { name?: string } | undefined)?.name ?? ''}](${address})`] : ['(picture)'];
	}
	const rich = (shape.props as { richText?: { content?: RichNode[] } }).richText;
	return rich ? richMarkdownLines(rich) : [];
}

/** What is copied as an outline: its things, the arrows between them and the areas they are in. */
export function contentOutline(editor: Editor, content: Pick<TLContent, 'shapes' | 'bindings' | 'assets'>): string {
	const inContent = new Set(content.shapes.map((shape) => shape.id));
	const nodes: OutlineNode[] = [];
	for (const shape of content.shapes) {
		if (shape.type === 'arrow' || shape.type === 'group') continue;
		const lines = linesOf(editor, shape, content.assets);
		if (!lines.length) continue;
		const bounds = editor.getShapePageBounds(shape.id);
		// Inside a group, what holds it is the group's area, if any.
		let holder = shape.parentId as string;
		while (holder.startsWith('shape:') && editor.getShape(holder as TLShapeId)?.type === 'group') holder = editor.getShape(holder as TLShapeId)!.parentId;
		nodes.push({ id: short(shape.id), lines, x: bounds?.x ?? shape.x, y: bounds?.y ?? shape.y, ...(holder.startsWith('shape:') && inContent.has(holder as TLShapeId) ? { within: short(holder) } : {}) });
	}
	const ends = new Map<string, { start?: string; end?: string }>();
	for (const binding of content.bindings ?? []) {
		if (binding.type !== 'arrow') continue;
		const arrow = binding as TLArrowBinding;
		const end = ends.get(arrow.fromId) ?? {};
		end[arrow.props.terminal] = short(arrow.toId);
		ends.set(arrow.fromId, end);
	}
	// An arrow drawn with its head at the start points the other way.
	const links = [...ends.entries()].flatMap(([id, end]) => {
		if (!end.start || !end.end) return [];
		const arrow = content.shapes.find((shape) => shape.id === id);
		const props = arrow?.props as { arrowheadStart?: string; arrowheadEnd?: string } | undefined;
		const backwards = props?.arrowheadStart !== 'none' && props?.arrowheadEnd === 'none';
		return [backwards ? { from: end.end, to: end.start } : { from: end.start, to: end.end }];
	});
	return outlineMarkdown(nodes, links);
}

/** The selection as an outline in Markdown, or nothing when nothing selected has words. */
export function selectionOutline(editor: Editor): string {
	const content = editor.getContentFromCurrentPage(editor.getSelectedShapeIds());
	return content ? contentOutline(editor, content) : '';
}

/** The outline as HTML, for apps that paste HTML. Words that look like markup are only words. */
export const outlineHtml = (markdown: string) => (marked.parse(markdown.replace(/&/g, '&amp;').replace(/</g, '&lt;'), { gfm: true, async: false }) as string).replace(/<\/?div\b[^>]*>/gi, '');

/**
 * tldraw's copy, written as tldraw writes it, with the outline as its plain text. Answers whether
 * it was written; when it wasn't, tldraw's own copy is left to go ahead.
 */
export async function writeCopy(editor: Editor, content: TLContent): Promise<boolean> {
	const markdown = contentOutline(editor, content);
	const nav = window.navigator;
	const Item = window.ClipboardItem;
	if (!markdown || !nav.clipboard?.write || !Item) return false;
	const { assets, ...other } = content;
	const data = JSON.stringify({ type: 'application/tldraw', kind: 'content', version: 3, data: { assets: assets ?? [], otherCompressed: lz.compressToBase64(JSON.stringify(other)) } });
	try {
		// Apps that paste HTML (a document, an email) take the outline drawn as a list, with tldraw's copy
		// hidden ahead of it; tldraw reads its copy from the first line and leaves the rest.
		const html = `<div data-tldraw style="display:none">${data}</div>\n${outlineHtml(markdown)}`;
		await nav.clipboard.write([new Item({ 'text/html': new Blob([html], { type: 'text/html' }), 'text/plain': new Blob([markdown], { type: 'text/plain' }) })]);
		return true;
	} catch {
		return false;
	}
}

/** The selection's outline alone on the clipboard, as plain text. Answers what was copied. */
export async function copyOutline(editor: Editor): Promise<string> {
	const markdown = selectionOutline(editor);
	if (!markdown) return '';
	await navigator.clipboard?.writeText(markdown);
	return markdown;
}
