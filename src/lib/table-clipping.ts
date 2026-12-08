/**
 * Clippings: a quote on a table drawn as its page prints it, the way LiquidText sets an excerpt
 * down. The passage is found on its page in a real browser and photographed there, in the page's
 * own type, colours and line spacing, cut to the shape of the words (`CLIP_IN_PAGE`, run by
 * `src/lib/server/clipping.ts`). A quote block with `form: 'clip'` shows that picture instead of
 * its words; nothing else about the block changes, so it still opens its page at the passage.
 */
import type { Block } from './tables';

/** The most words a clipping holds: what a quote block keeps of a passage. */
export const CLIP_MAX_TEXT = 600;
/** How wide the page is drawn, in CSS pixels: a phone's column, so the lines are short enough to read on a table. */
export const CLIP_VIEWPORT = 480;
/** Pixels per CSS pixel, so a clipping stays sharp zoomed in. */
export const CLIP_SCALE = 2;
/** Raised when clippings are drawn differently, so the ones kept before are taken again. */
export const CLIP_VERSION = 2;
/** The id of the box `CLIP_IN_PAGE` leaves around the passage, which the screenshot is taken of. */
export const CLIP_MARK = 'table-clipping-box';

const squash = (text: string) => text.replace(/­/g, '').replace(/\s+/g, ' ').trim();

/** Whether a block can be drawn as a clipping: a quote with words and a page they are on. */
/** A quote pulled out of a transcript (its address is the table it is on) has no page to be photographed on. */
export const canClip = (block: Pick<Block, 'kind' | 'excerpt' | 'image'> & { url?: string }) => block.kind === 'quote' && !!block.excerpt?.trim() && !block.image && !block.url?.startsWith('/tables/');
export const isClipping = (block: Pick<Block, 'kind' | 'excerpt' | 'image' | 'form'>) => block.form === 'clip' && canClip(block);

/** A quote as it is set down from a page: as a clipping, wherever it can be one. Its words stay with it, and show instead if the clipping can't be taken. */
export function clippedByDefault(block: Block): Block {
	return block.form || !canClip(block) ? block : { ...block, form: 'clip' };
}

/** The page a quote's words are on, without the passage its address points at: a site path or a whole address. */
export function clipPage(url: string): string {
	return url.replace(/#.*$/s, '');
}

/** Stands in for the site's clippings where there is no site to take them: stories, and tables tried out off the site. */
let pictures: ((block: Pick<Block, 'url' | 'excerpt'>) => string | undefined) | undefined;
export function useClippingPictures(find: typeof pictures) {
	pictures = find;
}

/** Where a block's clipping is served from. The words are part of the address, so each passage has its own picture. */
export function clippingSrc(block: Pick<Block, 'url' | 'excerpt'>): string {
	const stood = pictures?.(block);
	if (stood) return stood;
	return `/api/tables/clip?url=${encodeURIComponent(clipPage(block.url))}&text=${encodeURIComponent(squash(block.excerpt ?? '').slice(0, CLIP_MAX_TEXT))}&v=${CLIP_VERSION}`;
}

const fragment = (words: string) => encodeURIComponent(words).replace(/-/g, '%2D');

/**
 * A link to a page that scrolls to and highlights exactly these words: a text fragment, whole for a
 * short passage and by its first and last words (`start,end`) for a long one.
 */
export function clipUrl(page: string, text: string): string {
	const words = squash(text).split(' ').filter(Boolean);
	const directive = words.length <= 8 ? fragment(words.join(' ')) : `${fragment(words.slice(0, 5).join(' '))},${fragment(words.slice(-5).join(' '))}`;
	return `${clipPage(page)}#:~:text=${directive}`;
}

/**
 * The words selected inside a quote, as they can be clipped: squashed, and only if they are the
 * quote's own (a selection that strays outside it is not a passage of it).
 */
export function selectedPassage(selected: string, excerpt: string): string | null {
	const words = squash(selected);
	if (words.length < 2 || !squash(excerpt).includes(words)) return null;
	return words.slice(0, CLIP_MAX_TEXT);
}

/** Any words selected on a page, as they can be clipped: squashed, cut to what a clipping holds; null for less than two characters. */
export function anyPassage(selected: string): string | null {
	const words = squash(selected);
	return words.length < 2 ? null : words.slice(0, CLIP_MAX_TEXT);
}

/**
 * Which of some words (a page's, in order) a passage is: its first and last, counted from 0. A
 * passage that starts or ends inside a word takes the whole word; one that isn't there is all of them.
 */
export function wordRange(words: string[], passage: string): [number, number] {
	const all = words.join(' ');
	const wanted = squash(passage);
	const at = wanted ? all.indexOf(wanted) : -1;
	if (at < 0) return [0, Math.max(0, words.length - 1)];
	let first = 0, last = words.length - 1, seen = 0;
	for (const [index, word] of words.entries()) {
		if (seen <= at) first = index;
		if (seen < at + wanted.length) last = index;
		seen += word.length + 1;
	}
	return [first, last];
}

/** The block for a passage selected in a quote: a clipping of those words, from the same page. */
export function clippingOf(block: Pick<Block, 'url' | 'title' | 'meta'>, passage: string): Block {
	return { kind: 'quote', url: clipUrl(block.url, passage), title: block.title, ...(block.meta ? { meta: block.meta } : {}), excerpt: passage, form: 'clip' };
}

/** A clipping given other words from its page: the same block, at those words. */
export function reclipped<T extends Pick<Block, 'url' | 'excerpt'>>(block: T, passage: string): T {
	return { ...block, url: clipUrl(block.url, passage), excerpt: passage };
}

/**
 * The words around a clipping's own, for changing which of them it holds: of a page's paragraphs,
 * the one its words are in and the one on either side. Words found in none (cut short, or across
 * two paragraphs) come back alone.
 */
export function wordsAround(paragraphs: string[], words: string): string[] {
	const wanted = squash(words);
	const all = paragraphs.map(squash).filter(Boolean);
	const at = all.findIndex((paragraph) => paragraph.includes(wanted));
	return at < 0 ? [wanted] : all.slice(Math.max(0, at - 1), at + 2);
}

/** Reads a page's paragraphs for `clipContext`; the table page gives the way it reads pages, stories a stand-in. */
let paragraphs: ((block: Pick<Block, 'kind' | 'url'>) => Promise<string[]>) | undefined;
export function useClipContext(read: typeof paragraphs) {
	paragraphs = read;
}

/** The paragraphs a clipping's words can be chosen from again (`wordsAround`); its own words alone when its page can't be read. */
export async function clipContext(block: Pick<Block, 'kind' | 'url' | 'excerpt'>): Promise<string[]> {
	const words = block.excerpt ?? '';
	const read = await paragraphs?.({ kind: block.kind, url: clipPage(block.url) }).catch(() => []);
	return wordsAround(read ?? [], words);
}

/** A clipping's size on a table before its picture has arrived: a guess from how many words it holds, at the width the page is drawn. */
export function clippingSize(excerpt: string): { w: number; h: number } {
	const perLine = 40;
	const lines = Math.max(1, Math.ceil(excerpt.length / perLine));
	const w = lines > 1 ? 300 : Math.max(80, Math.min(300, Math.ceil((excerpt.length * 7.5 + 20) / 20) * 20));
	return { w, h: Math.max(40, Math.ceil((lines * 20 + 8) / 20) * 20) };
}

/** A PNG's width and height, from its header; null for anything else. */
export function pngSize(data: ArrayBuffer | Uint8Array): { width: number; height: number } | null {
	const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
	if (bytes.length < 24 || bytes[0] !== 0x89 || bytes[1] !== 0x50 || bytes[2] !== 0x4e || bytes[3] !== 0x47) return null;
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	return { width: view.getUint32(16), height: view.getUint32(20) };
}

/**
 * Finds a passage on the page it is run in and leaves the page showing only those words: everything
 * else is clipped away, and a box (`#mark`) is left around them to photograph. It is kept as text, not as a
 * function, because it runs in the page (`clipScript`): a bundler that renames or wraps a function's
 * insides would leave it calling things the page doesn't have. Resolves with the box, or null when
 * the words aren't on the page (and then leaves no box).
 *
 * The words are matched without their spacing, so a passage read out of a page by another reader
 * still finds its place. The page is scrolled to them and given a moment (`settle` milliseconds) to
 * finish arriving, since pictures that load as they come into view move the text; a page that draws
 * itself again meanwhile (an app taking over its own markup) is read once more. The shape is a
 * text selection's: the first line from the first word, the last line to the last, the lines between
 * as wide as the passage, each line's ground run into the next. The page's own ground is kept behind
 * the words and left out everywhere else.
 */
export const CLIP_IN_PAGE = String.raw`async function clipInPage(passage, mark, settle = 700, tries = 2) {
	const fold = (char) => (char === '\u2018' || char === '\u2019' ? "'" : char === '\u201c' || char === '\u201d' ? '"' : char === '\u2013' || char === '\u2014' ? '-' : char.toLowerCase());
	const skipped = (char) => /\s/.test(char) || char === '\u00ad' || char === '\u200b' || char === '\ufeff';
	let needle = '';
	for (const char of passage)
		if (!skipped(char))
			needle += fold(char);
	if (needle.length < 2 || !document.body)
		return null;
	// Every character of the page that isn't spacing, with the text node and place it is at.
	const nodes = [];
	const at = [];
	const offsets = [];
	let hay = '';
	const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
	for (let node = walker.nextNode(); node; node = walker.nextNode()) {
		const parent = node.parentElement;
		if (!parent || /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|TEXTAREA|TITLE|OPTION)$/.test(parent.tagName))
			continue;
		const data = node.data;
		const index = nodes.push(node) - 1;
		for (let offset = 0; offset < data.length; offset++) {
			const char = data[offset];
			if (skipped(char))
				continue;
			hay += fold(char);
			at.push(index);
			offsets.push(offset);
		}
	}
	/** The boxes of a range's words: only its text, never the blocks around it. */
	const boxesOf = (range) => {
		const found = [];
		const within = range.commonAncestorContainer;
		const texts = [];
		if (within.nodeType === Node.TEXT_NODE)
			texts.push(within);
		else {
			const inside = document.createTreeWalker(within, NodeFilter.SHOW_TEXT);
			for (let node = inside.nextNode(); node; node = inside.nextNode())
				if (range.intersectsNode(node))
					texts.push(node);
		}
		for (const text of texts) {
			const part = document.createRange();
			part.setStart(text, text === range.startContainer ? range.startOffset : 0);
			part.setEnd(text, text === range.endContainer ? range.endOffset : text.data.length);
			for (const rect of Array.from(part.getClientRects()))
				if (rect.width > 0.5 && rect.height > 0.5)
					found.push({ left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom });
		}
		return found;
	};
	// The first place the words are drawn: a page may also hold them in a menu or a hidden copy.
	let range = null;
	let before = 0;
	let after = 0;
	for (let from = hay.indexOf(needle); from >= 0 && !range; from = hay.indexOf(needle, from + 1)) {
		const to = from + needle.length - 1;
		const parent = nodes[at[from]].parentElement;
		if (parent && typeof parent.checkVisibility === 'function' && !parent.checkVisibility({ checkVisibilityCSS: true, checkOpacity: true }))
			continue;
		const found = document.createRange();
		found.setStart(nodes[at[from]], offsets[from]);
		found.setEnd(nodes[at[to]], offsets[to] + 1);
		if (!boxesOf(found).length)
			continue;
		range = found;
		before = at[from];
		after = at[to];
	}
	if (!range)
		return null;
	const first = range.startContainer.parentElement;
	const root = document.documentElement;
	const body = document.body;
	// Bars that stay put as the page scrolls would sit over the words: they are left out.
	for (const element of Array.from(document.querySelectorAll('body *'))) {
		const position = getComputedStyle(element).position;
		if ((position === 'fixed' || position === 'sticky') && !element.contains(first))
			element.style.setProperty('display', 'none', 'important');
	}
	// The words either side of the passage on its first and last lines would show in its margin: they keep their room and aren't drawn.
	const hide = (text) => {
		const span = document.createElement('span');
		span.style.setProperty('visibility', 'hidden', 'important');
		text.replaceWith(span);
		span.appendChild(text);
	};
	const head = range.startContainer;
	let tail = range.endContainer;
	let tailEnd = range.endOffset;
	if (range.startOffset > 0) {
		const before = range.startOffset;
		const rest = head.splitText(before);
		hide(head);
		if (tail === head) {
			tail = rest;
			tailEnd -= before;
		}
		range.setStart(rest, 0);
	}
	if (tailEnd < tail.data.length)
		hide(tail.splitText(tailEnd));
	range.setEnd(tail, tailEnd);
	// So do the few runs of text before and after it (the end of a link, say), which sit on those lines or beyond them.
	for (let step = 1; step <= 4; step++)
		for (const text of [nodes[before - step], nodes[after + step]])
			if (text && text.data.trim() && text.parentElement && !range.intersectsNode(text))
				hide(text);
	// The page is brought to the passage and left to finish arriving before anything is measured.
	root.style.setProperty('scroll-behavior', 'auto', 'important');
	first.scrollIntoView({ block: 'center' });
	await Promise.race([document.fonts ? document.fonts.ready : Promise.resolve(), new Promise((done) => setTimeout(done, 3000))]);
	await new Promise((done) => setTimeout(done, settle));
	const boxes = boxesOf(range);
	// Nothing where the words were: the page has drawn itself again, so it is read again.
	if (!boxes.length)
		return tries > 1 ? clipInPage(passage, mark, settle, tries - 1) : null;
	// Lines: boxes that share a height.
	boxes.sort((a, b) => a.top - b.top || a.left - b.left);
	const lines = [];
	for (const box of boxes) {
		const line = lines[lines.length - 1];
		const middle = (box.top + box.bottom) / 2;
		if (line && middle > line.top && middle < line.bottom) {
			line.left = Math.min(line.left, box.left);
			line.right = Math.max(line.right, box.right);
			line.top = Math.min(line.top, box.top);
			line.bottom = Math.max(line.bottom, box.bottom);
		}
		else
			lines.push({ ...box });
	}
	const style = getComputedStyle(range.startContainer.parentElement ?? first);
	const em = parseFloat(style.fontSize) || 16;
	const tall = lines[0].bottom - lines[0].top;
	const leading = lines.length > 1 ? Math.max(0, (lines[1].top - lines[0].bottom) / 2) : Math.max(0, ((parseFloat(style.lineHeight) || tall) - tall) / 2);
	const padX = Math.round(em * 0.6);
	const padY = Math.round(Math.min(leading, em * 0.5) + em * 0.3);
	const left = Math.min(...lines.map((line) => line.left));
	const right = Math.max(...lines.map((line) => line.right));
	const origin = root.getBoundingClientRect();
	const width = Math.max(root.scrollWidth, origin.width);
	const shapes = lines.map((line, index) => {
		const last = index === lines.length - 1;
		const x0 = Math.max(0, Math.floor((index === 0 ? line.left : left) - padX - origin.left));
		const x1 = Math.min(width, Math.ceil((last ? line.right : right) + padX - origin.left));
		// Each line's ground meets the next halfway between them.
		const y0 = Math.max(0, Math.floor((index === 0 ? line.top - padY : (lines[index - 1].bottom + line.top) / 2) - origin.top));
		const y1 = Math.ceil((last ? line.bottom + padY : (line.bottom + lines[index + 1].top) / 2) - origin.top);
		return { x0, x1, y0, y1 };
	});
	const box = { x: Math.min(...shapes.map((shape) => shape.x0)), y: shapes[0].y0, width: 0, height: 0 };
	box.width = Math.max(...shapes.map((shape) => shape.x1)) - box.x;
	box.height = shapes[shapes.length - 1].y1 - box.y;
	// The page's ground is the canvas's, which no clip reaches: it is taken off the page and put back behind the words alone.
	const clear = (colour) => colour === 'transparent' || colour === 'rgba(0, 0, 0, 0)';
	const ground = [root, body].map((element) => getComputedStyle(element)).find((styles) => styles.backgroundImage !== 'none' || !clear(styles.backgroundColor));
	const placed = 'position:absolute;left:' + box.x + 'px;top:' + box.y + 'px;width:' + box.width + 'px;height:' + box.height + 'px;pointer-events:none;margin:0;';
	const backdrop = document.createElement('div');
	// It covers the whole page, as the canvas did, so a picture in the ground stays where the page had it instead of starting again behind the words.
	backdrop.style.cssText = 'position:absolute;left:' + (origin.left + scrollX) + 'px;top:' + (origin.top + scrollY) + 'px;width:' + width + 'px;height:' + Math.max(root.scrollHeight, origin.height) + 'px;pointer-events:none;margin:0;z-index:-2147483647;';
	backdrop.style.backgroundColor = ground && !clear(ground.backgroundColor) ? ground.backgroundColor : ground ? 'transparent' : '#fff';
	if (ground && ground.backgroundImage !== 'none')
		for (const part of ['Image', 'Position', 'Size', 'Repeat', 'Origin', 'Clip', 'Attachment', 'BlendMode'])
			backdrop.style['background' + part] = ground['background' + part];
	root.style.setProperty('background', 'transparent', 'important');
	body.style.setProperty('background', 'transparent', 'important');
	root.appendChild(backdrop);
	root.style.setProperty('clip-path', 'path("' + shapes.map((shape) => 'M' + shape.x0 + ' ' + shape.y0 + 'H' + shape.x1 + 'V' + shape.y1 + 'H' + shape.x0 + 'Z').join('') + '")', 'important');
	const marker = document.createElement('div');
	marker.id = mark;
	marker.style.cssText = placed;
	root.appendChild(marker);
	return box;
}`;

/**
 * How the words lie on a page, for clipping many passages from one photograph of it
 * (`src/lib/server/clipping.ts`). Run in the page (`clipLayoutScript`): it fetches the pictures that
 * wait to be scrolled to in the part to be photographed (`from` to `to`, in CSS pixels), lets type
 * and pictures arrive, takes away the bars that stay put as the page scrolls, and then measures
 * every paragraph-like block: its words folded as `CLIP_IN_PAGE` folds them (`clipWords`), and the
 * box its text takes up on the page. The measurements are left in the page as JSON (`#mark`), so
 * they come back with its markup.
 */
export const CLIP_LAYOUT_IN_PAGE = String.raw`async function clipLayout(mark, from, to) {
	const fold = (char) => (char === '‘' || char === '’' ? "'" : char === '“' || char === '”' ? '"' : char === '–' || char === '—' ? '-' : char.toLowerCase());
	const skipped = (char) => /\s/.test(char) || char === '­' || char === '​' || char === '﻿';
	const needle = (text) => { let found = ''; for (const char of text) if (!skipped(char)) found += fold(char); return found; };
	const wait = (ms) => new Promise((done) => setTimeout(done, ms));
	const root = document.documentElement;
	if (!document.body) return;
	root.style.setProperty('scroll-behavior', 'auto', 'important');
	// Pictures that wait to be scrolled to are fetched now, and the part photographed is walked through once, so the words have stopped moving before they are measured.
	for (const img of Array.from(document.images)) if (img.loading === 'lazy') img.loading = 'eager';
	for (let y = from; y < Math.min(to, root.scrollHeight); y += innerHeight) { scrollTo(0, y); await wait(50); }
	scrollTo(0, from);
	const pending = Array.from(document.images).filter((img) => !img.complete).map((img) => new Promise((done) => { img.addEventListener('load', done); img.addEventListener('error', done); }));
	await Promise.race([Promise.all([document.fonts ? document.fonts.ready : null, ...pending]), wait(1500)]);
	// Bars that stay put as the page scrolls would sit over the words: they are left out.
	for (const element of Array.from(document.querySelectorAll('body *'))) {
		const position = getComputedStyle(element).position;
		if (position === 'fixed' || position === 'sticky') element.style.setProperty('display', 'none', 'important');
	}
	await wait(250);
	const origin = root.getBoundingClientRect();
	const blocks = [];
	for (const element of Array.from(document.querySelectorAll('p, li, blockquote, h1, h2, h3, h4, h5, h6, figcaption, dd, dt, pre, td'))) {
		if (typeof element.checkVisibility === 'function' && !element.checkVisibility({ checkVisibilityCSS: true, checkOpacity: true })) continue;
		const words = needle(element.textContent || '');
		if (words.length < 2) continue;
		// Its lines: the boxes of its text, gathered by height, as CLIP_IN_PAGE gathers them.
		const boxes = [];
		const inside = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
		for (let node = inside.nextNode(); node; node = inside.nextNode()) {
			const part = document.createRange();
			part.selectNodeContents(node);
			for (const rect of Array.from(part.getClientRects()))
				if (rect.width > 0.5 && rect.height > 0.5) boxes.push({ left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom });
		}
		if (!boxes.length) continue;
		boxes.sort((a, b) => a.top - b.top || a.left - b.left);
		const lines = [];
		for (const box of boxes) {
			const line = lines[lines.length - 1];
			const middle = (box.top + box.bottom) / 2;
			if (line && middle > line.top && middle < line.bottom) {
				line.left = Math.min(line.left, box.left);
				line.right = Math.max(line.right, box.right);
				line.top = Math.min(line.top, box.top);
				line.bottom = Math.max(line.bottom, box.bottom);
			} else lines.push({ ...box });
		}
		const left = Math.min(...lines.map((line) => line.left)), right = Math.max(...lines.map((line) => line.right));
		const first = lines[0], last = lines[lines.length - 1];
		const em = parseFloat(getComputedStyle(element).fontSize) || 16;
		const block = { t: words, x: Math.round(left - origin.left), y: Math.round(first.top - origin.top), w: Math.round(right - left), h: Math.round(last.bottom - first.top), em: Math.round(em) };
		// Where the first line starts and the last ends, and where they meet the lines beside them, so a cut can take the shape of a selection.
		if (lines.length > 1) {
			block.fl = Math.round(first.left - origin.left);
			block.fb = Math.round((first.bottom + lines[1].top) / 2 - origin.top);
			block.lr = Math.round(last.right - origin.left);
			block.lt = Math.round((lines[lines.length - 2].bottom + last.top) / 2 - origin.top);
		}
		blocks.push(block);
	}
	const out = document.createElement('script');
	out.type = 'application/json';
	out.id = mark;
	out.textContent = JSON.stringify({ width: Math.max(root.scrollWidth, origin.width), height: Math.max(root.scrollHeight, origin.height), blocks }).replace(/</g, '\\u003c');
	document.body.appendChild(out);
}`;

/** The id of the JSON `CLIP_LAYOUT_IN_PAGE` leaves. */
export const CLIP_LAYOUT_MARK = 'table-clip-layout';

/** `CLIP_LAYOUT_IN_PAGE` as a script for a page, measuring it and readying the part from `from` to `to` to be photographed. */
export function clipLayoutScript(from: number, to: number): string {
	return `void (${CLIP_LAYOUT_IN_PAGE})(${JSON.stringify(CLIP_LAYOUT_MARK)}, ${Math.round(from)}, ${Math.round(to)});`;
}

/** Words as `CLIP_IN_PAGE` and `CLIP_LAYOUT_IN_PAGE` match them: without spacing, lower case, curly quotes and dashes made plain. */
export function clipWords(text: string): string {
	let found = '';
	for (const char of text) {
		if (/\s/.test(char) || char === '\u00ad' || char === '\u200b' || char === '\ufeff') continue;
		found += char === '\u2018' || char === '\u2019' ? "'" : char === '\u201c' || char === '\u201d' ? '"' : char === '\u2013' || char === '\u2014' ? '-' : char.toLowerCase();
	}
	return found;
}

/** `CLIP_IN_PAGE` as a script for a page: it finds the passage and leaves `#CLIP_MARK` around it. */
export function clipScript(passage: string): string {
	// The words are only ever data: nothing in them can end the script or the string they are in.
	const words = JSON.stringify(passage).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
	return `void (${CLIP_IN_PAGE})(${words}, ${JSON.stringify(CLIP_MARK)});`;
}
