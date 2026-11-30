import { Box, type Editor, type TLFrameShape, type TLShape } from 'tldraw';
import { GRID } from '$lib/table-layout';
import { tablePictureSrc } from '$lib/table-picture';
import { BLOCK_SHAPE } from '$lib/tables';

/**
 * A table drawn to a picture, as it looks on screen. tldraw's own export draws a shape that has no
 * SVG of its own by putting its HTML inside the picture (a `foreignObject`), which Safari sets down
 * at the wrong size and place, and which loses any picture another site won't let a page read. So
 * blocks and areas are painted here, straight onto a canvas, from the cards as the page has laid
 * them out; tldraw draws only what it draws natively (arrows, notes, text, drawings), in between,
 * so everything keeps its order front to back.
 */
export interface TablePictureOptions {
	/** Room left around the table, in the table's units. */
	padding: number;
	/** Pixels to a table unit. */
	scale: number;
	/** The ground to draw on; without one, the table's own. */
	ground?: string;
	/** Draws the table's dot grid on the ground, where it would be large enough to see. */
	grid?: boolean;
}

/** The pictures of one drawing, each loaded once, in a form a canvas may be read back from. */
type Pictures = Map<string, Promise<CanvasImageSource | null>>;

const LOAD_WAIT = 8000;

function loadImage(src: string, cors: boolean): Promise<HTMLImageElement | null> {
	return new Promise((resolve) => {
		const image = new Image();
		if (cors) image.crossOrigin = 'anonymous';
		image.decoding = 'async';
		const give = (value: HTMLImageElement | null) => { clearTimeout(waited); resolve(value); };
		const waited = setTimeout(() => give(null), LOAD_WAIT);
		image.onload = () => give(image.naturalWidth ? image : null);
		image.onerror = () => give(null);
		image.src = src;
	});
}

/**
 * A picture a canvas can draw and still be saved: the site's own as they are, another site's by way
 * of the site (`/api/tables/picture`), and failing that straight from its host if the host allows it.
 */
function safePicture(pictures: Pictures, src: string): Promise<CanvasImageSource | null> {
	let made = pictures.get(src);
	if (!made) {
		let own = /^(data|blob):/.test(src);
		try { own ||= new URL(src, location.href).origin === location.origin; } catch { /* not an address */ }
		made = own ? loadImage(src, false) : loadImage(tablePictureSrc(src), false).then((image) => image ?? loadImage(src, true));
		pictures.set(src, made);
	}
	return made;
}

interface Stage { left: number; top: number; pictures: Pictures }

const px = (value: string) => parseFloat(value) || 0;
const clear = (color: string) => !color || color === 'transparent' || /,\s*0\)$|\/\s*0\)$/.test(color);

function corners(style: CSSStyleDeclaration, w: number, h: number, inset = 0): number[] {
	const one = (value: string) => {
		const first = value.split(' ')[0];
		const size = first.endsWith('%') ? (px(first) / 100) * Math.min(w, h) : px(first);
		return Math.max(0, Math.min(size, w / 2, h / 2) - inset);
	};
	return [one(style.borderTopLeftRadius), one(style.borderTopRightRadius), one(style.borderBottomRightRadius), one(style.borderBottomLeftRadius)];
}

function roundRect(context: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, radii: number[]) {
	context.beginPath();
	if (w <= 0 || h <= 0) return;
	if (radii.some(Boolean)) context.roundRect(x, y, w, h, radii);
	else context.rect(x, y, w, h);
}

/** A picture in its box as `object-fit` puts it. */
function drawFitted(context: CanvasRenderingContext2D, image: CanvasImageSource, natural: { w: number; h: number }, fit: string, x: number, y: number, w: number, h: number) {
	if (!natural.w || !natural.h || w <= 0 || h <= 0) return;
	if (fit === 'cover') {
		const scale = Math.max(w / natural.w, h / natural.h);
		const sw = w / scale, sh = h / scale;
		context.drawImage(image, (natural.w - sw) / 2, (natural.h - sh) / 2, sw, sh, x, y, w, h);
	} else if (fit === 'contain' || fit === 'scale-down') {
		const scale = Math.min(w / natural.w, h / natural.h, fit === 'scale-down' ? 1 : Infinity);
		const dw = natural.w * scale, dh = natural.h * scale;
		context.drawImage(image, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
	} else if (fit === 'none') {
		context.save();
		context.beginPath();
		context.rect(x, y, w, h);
		context.clip();
		context.drawImage(image, x + (w - natural.w) / 2, y + (h - natural.h) / 2);
		context.restore();
	} else {
		context.drawImage(image, x, y, w, h);
	}
}

const cased = (text: string, transform: string) =>
	transform === 'uppercase' ? text.toUpperCase() : transform === 'lowercase' ? text.toLowerCase() : transform === 'capitalize' ? text.replace(/(^|\s)\S/g, (letter) => letter.toUpperCase()) : text;

function setType(context: CanvasRenderingContext2D, style: CSSStyleDeclaration) {
	context.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
	context.fillStyle = style.color;
	context.textBaseline = 'alphabetic';
	context.textAlign = 'left';
	(context as unknown as { letterSpacing: string }).letterSpacing = style.letterSpacing === 'normal' ? '0px' : style.letterSpacing;
}

/** Where the baseline falls in a line box of this type. */
function baseline(context: CanvasRenderingContext2D, rect: DOMRect): number {
	const measured = context.measureText('Hg');
	const up = measured.fontBoundingBoxAscent ?? measured.actualBoundingBoxAscent, down = measured.fontBoundingBoxDescent ?? measured.actualBoundingBoxDescent;
	return rect.top + (rect.height * up) / (up + down || 1);
}

/** The words of a text node, each drawn where the page laid it out, so lines break as they do on screen. */
function paintText(context: CanvasRenderingContext2D, node: Text, style: CSSStyleDeclaration, parent: Element, stage: Stage) {
	const text = node.data;
	if (!text.trim()) return;
	setType(context, style);
	const underlined = style.textDecorationLine.includes('underline');
	// One line cut short with an ellipsis is cut short here too.
	const edge = style.textOverflow === 'ellipsis' && style.whiteSpace.includes('nowrap') ? parent.getBoundingClientRect().right - px(style.paddingRight) - px(style.borderRightWidth) : Infinity;
	const range = document.createRange();
	const draw = (piece: string, rect: DOMRect) => {
		const x = rect.left - stage.left, y = baseline(context, rect) - stage.top;
		context.fillText(cased(piece, style.textTransform), x, y);
		if (underlined) context.fillRect(x, y + 1.5, rect.width, Math.max(1, px(style.fontSize) / 14));
	};
	for (const word of text.matchAll(/\S+/g)) {
		range.setStart(node, word.index);
		range.setEnd(node, word.index + word[0].length);
		const rects = [...range.getClientRects()].filter((rect) => rect.width > 0);
		if (!rects.length) continue;
		if (rects.length === 1) {
			const rect = rects[0];
			if (rect.right > edge + 0.5) {
				if (rect.left >= edge) return;
				let kept = cased(word[0], style.textTransform);
				while (kept && rect.left + context.measureText(`${kept}…`).width > edge) kept = kept.slice(0, -1);
				context.fillText(`${kept}…`, rect.left - stage.left, baseline(context, rect) - stage.top);
				return;
			}
			draw(word[0], rect);
			continue;
		}
		// A word broken across lines: letter by letter.
		const letters = [...word[0]];
		let at = word.index;
		for (const letter of letters) {
			range.setStart(node, at);
			range.setEnd(node, (at += letter.length));
			const rect = range.getClientRects()[0];
			if (rect?.width) draw(letter, rect);
		}
	}
}

/** What `::before` or `::after` adds in words (a quote's marks), set beside the element's own. */
function paintPseudo(context: CanvasRenderingContext2D, element: Element, which: '::before' | '::after', stage: Stage) {
	const style = getComputedStyle(element, which);
	const content = /^"(.*)"$/.exec(style.content)?.[1];
	if (!content || style.display === 'none' || style.position === 'absolute') return;
	const range = document.createRange();
	range.selectNodeContents(element);
	const rects = [...range.getClientRects()].filter((rect) => rect.width > 0);
	const rect = which === '::before' ? rects[0] : rects[rects.length - 1];
	if (!rect) return;
	setType(context, style);
	const width = context.measureText(content).width;
	context.fillText(content, (which === '::before' ? rect.left - width : rect.right) - stage.left, baseline(context, rect) - stage.top);
}

async function paintSvg(context: CanvasRenderingContext2D, svg: SVGSVGElement, style: CSSStyleDeclaration, box: { x: number; y: number; w: number; h: number }) {
	const copy = svg.cloneNode(true) as SVGSVGElement;
	copy.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
	copy.setAttribute('width', String(box.w));
	copy.setAttribute('height', String(box.h));
	copy.style.color = style.color;
	if (!copy.getAttribute('fill') && style.fill) copy.style.fill = style.fill;
	if (!copy.getAttribute('stroke') && style.stroke) copy.style.stroke = style.stroke;
	const image = await loadImage(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(copy))}`, false);
	if (image) context.drawImage(image, box.x, box.y, box.w, box.h);
}

/** Paints an element and all inside it as the page has laid it out: grounds, borders, pictures and words. */
async function paintElement(context: CanvasRenderingContext2D, element: Element, stage: Stage): Promise<void> {
	const style = getComputedStyle(element);
	if (style.display === 'none' || style.visibility === 'hidden') return;
	const picture = element instanceof HTMLImageElement;
	// A picture fades in as it arrives; one never seen on screen (far off the view) hasn't yet, and is drawn all the same.
	const opacity = picture ? 1 : parseFloat(style.opacity);
	if (!opacity) return;
	const rect = element.getBoundingClientRect();
	const x = rect.left - stage.left, y = rect.top - stage.top, w = rect.width, h = rect.height;

	// What fades out toward its foot (a long excerpt) is drawn apart and faded the same way.
	const mask = /linear-gradient\(.*?(\d+)%/.exec(style.maskImage || (style as unknown as { webkitMaskImage?: string }).webkitMaskImage || '');
	let target = context, apart: HTMLCanvasElement | undefined;
	if ((mask || opacity < 1) && w > 0 && h > 0) {
		apart = document.createElement('canvas');
		apart.width = context.canvas.width;
		apart.height = context.canvas.height;
		target = apart.getContext('2d')!;
		target.setTransform(context.getTransform());
	}

	const box = style.display !== 'inline' && style.display !== 'contents';
	if (box && w > 0 && h > 0) {
		const radii = corners(style, w, h);
		if (!clear(style.backgroundColor)) {
			target.fillStyle = style.backgroundColor;
			roundRect(target, x, y, w, h, radii);
			target.fill();
		}
		const sides = [px(style.borderTopWidth), px(style.borderRightWidth), px(style.borderBottomWidth), px(style.borderLeftWidth)];
		const inner = { x: x + sides[3], y: y + sides[0], w: w - sides[1] - sides[3], h: h - sides[0] - sides[2] };

		if (element instanceof HTMLImageElement) {
			const src = element.currentSrc || element.src;
			const image = src ? await safePicture(stage.pictures, src) : null;
			if (image) {
				const natural = { w: (image as HTMLImageElement).naturalWidth, h: (image as HTMLImageElement).naturalHeight };
				target.save();
				roundRect(target, x, y, w, h, radii);
				target.clip();
				drawFitted(target, image, natural, style.objectFit, inner.x, inner.y, inner.w, inner.h);
				target.restore();
			}
		} else if (element instanceof SVGSVGElement) {
			await paintSvg(target, element, style, { x, y, w, h });
		} else if (!(element instanceof SVGElement)) {
			const clips = style.overflowX !== 'visible' || style.overflowY !== 'visible';
			if (clips) {
				target.save();
				roundRect(target, inner.x, inner.y, inner.w, inner.h, corners(style, w, h, Math.max(...sides)));
				target.clip();
			}
			paintPseudo(target, element, '::before', stage);
			for (const child of element.childNodes) {
				if (child instanceof Text) paintText(target, child, style, element, stage);
				else if (child instanceof Element) await paintElement(target, child, stage);
			}
			paintPseudo(target, element, '::after', stage);
			if (clips) target.restore();
		}

		// Borders last, over what they frame.
		if (sides.every((side) => side === sides[0]) && sides[0] > 0 && style.borderTopStyle !== 'none' && !clear(style.borderTopColor)) {
			const half = sides[0] / 2;
			target.strokeStyle = style.borderTopColor;
			target.lineWidth = sides[0];
			roundRect(target, x + half, y + half, w - sides[0], h - sides[0], corners(style, w, h, half));
			target.stroke();
		} else {
			const edges: [number, string, string, number, number, number, number][] = [
				[sides[0], style.borderTopStyle, style.borderTopColor, x, y, w, sides[0]],
				[sides[1], style.borderRightStyle, style.borderRightColor, x + w - sides[1], y, sides[1], h],
				[sides[2], style.borderBottomStyle, style.borderBottomColor, x, y + h - sides[2], w, sides[2]],
				[sides[3], style.borderLeftStyle, style.borderLeftColor, x, y, sides[3], h]
			];
			for (const [size, kind, color, ex, ey, ew, eh] of edges) {
				if (!size || kind === 'none' || clear(color)) continue;
				target.fillStyle = color;
				target.fillRect(ex, ey, ew, eh);
			}
		}
	} else if (!(element instanceof SVGElement)) {
		paintPseudo(target, element, '::before', stage);
		for (const child of element.childNodes) {
			if (child instanceof Text) paintText(target, child, style, element, stage);
			else if (child instanceof Element) await paintElement(target, child, stage);
		}
		paintPseudo(target, element, '::after', stage);
	}

	if (apart) {
		if (mask) {
			const fade = target.createLinearGradient(0, y, 0, y + h);
			fade.addColorStop(0, '#000');
			fade.addColorStop(Math.min(1, Number(mask[1]) / 100), '#000');
			fade.addColorStop(1, 'transparent');
			target.globalCompositeOperation = 'destination-in';
			target.fillStyle = fade;
			// Well past the box either side: only its height fades.
			target.fillRect(x - 1e5, y - 1e5, 2e5 + w, 2e5 + h);
		}
		context.save();
		context.resetTransform();
		context.globalAlpha = opacity;
		context.drawImage(apart, 0, 0);
		context.restore();
	}
}

/** Somewhere out of sight on the page where a copy of a block's card is laid out at its own size, whatever the zoom or whether the view has it. */
function stageFor(editor: Editor): HTMLDivElement {
	const stage = document.createElement('div');
	stage.setAttribute('aria-hidden', 'true');
	stage.inert = true;
	stage.style.cssText = 'position:absolute;left:0;top:0;opacity:0;pointer-events:none;z-index:-1;contain:layout style;';
	editor.getContainer().appendChild(stage);
	return stage;
}

async function paintBlock(context: CanvasRenderingContext2D, editor: Editor, shape: TLShape, room: HTMLDivElement, pictures: Pictures) {
	const live = editor.getContainer().querySelector(`.tl-shape[data-shape-id="${shape.id}"] .site-block`);
	if (!live) return;
	const { w, h } = shape.props as { w: number; h: number };
	const copy = live.cloneNode(true) as HTMLElement;
	copy.classList.remove('site-block--selecting');
	const holder = document.createElement('div');
	holder.style.cssText = `position:absolute;left:0;top:0;width:${w}px;height:${h}px;`;
	holder.appendChild(copy);
	room.replaceChildren(holder);
	// A card whose size follows its picture's needs the picture before it can be measured.
	await Promise.all([...copy.querySelectorAll('img')].map((image) => {
		image.loading = 'eager';
		return image.complete ? undefined : Promise.race([image.decode().catch(() => undefined), new Promise((resolve) => setTimeout(resolve, LOAD_WAIT))]);
	}));
	const box = holder.getBoundingClientRect();
	context.save();
	context.beginPath();
	context.rect(0, 0, w, h);
	context.clip();
	await paintElement(context, copy, { left: box.left, top: box.top, pictures });
	context.restore();
}

function paintArea(context: CanvasRenderingContext2D, editor: Editor, shape: TLFrameShape, look: CSSStyleDeclaration) {
	const { w, h, name } = shape.props;
	const fill = look.getPropertyValue('--surface-3').trim() || 'rgb(255 255 255 / 0.2)', line = look.getPropertyValue('--border-strong').trim() || 'rgb(255 255 255 / 0.4)';
	context.fillStyle = fill;
	context.strokeStyle = line;
	context.lineWidth = 1;
	roundRect(context, 0, 0, w, h, [1, 1, 1, 1]);
	context.fill();
	context.stroke();
	if (!name?.trim()) return;
	context.font = `12px ${look.getPropertyValue('--font-sans').trim() || 'sans-serif'}`;
	context.textBaseline = 'middle';
	context.textAlign = 'left';
	const label = name.trim(), tall = 22, pad = 6;
	const wide = Math.min(Math.max(w, 60), context.measureText(label).width + pad * 2);
	context.fillStyle = fill;
	roundRect(context, 0, -tall - 4, wide, tall, [4, 4, 4, 4]);
	context.fill();
	context.fillStyle = look.getPropertyValue('--text-primary').trim() || '#fff';
	context.save();
	context.beginPath();
	context.rect(0, -tall - 4, wide - pad, tall);
	context.clip();
	context.fillText(label, pad, -tall / 2 - 4 + 0.5);
	context.restore();
}

/**
 * Draws these shapes, and whatever sits inside them, to a canvas: `bounds` (in the table's units)
 * with `padding` around it. Blocks and areas are painted from the page; the shapes between them are
 * tldraw's export, a layer for each run of them.
 */
export async function drawTable(editor: Editor, shapes: TLShape[], bounds: Box, { padding, scale, ground, grid = false }: TablePictureOptions): Promise<HTMLCanvasElement> {
	const box = Box.From(bounds).expandBy(padding);
	const canvas = document.createElement('canvas');
	canvas.width = Math.max(1, Math.round(box.w * scale));
	canvas.height = Math.max(1, Math.round(box.h * scale));
	const context = canvas.getContext('2d')!;
	const look = getComputedStyle(editor.getContainer());
	context.fillStyle = ground ?? (look.getPropertyValue('--tl-color-background').trim() || '#808080');
	context.fillRect(0, 0, canvas.width, canvas.height);
	const onPage = () => context.setTransform(scale, 0, 0, scale, -box.x * scale, -box.y * scale);

	// The dot grid, where its dots would be far enough apart to read as dots.
	const dots = look.getPropertyValue('--tl-color-grid').trim();
	if (grid && dots && GRID * scale >= 8) {
		onPage();
		context.fillStyle = dots;
		const size = Math.max(1.5, 1 / scale);
		for (let gx = Math.ceil(box.minX / GRID) * GRID; gx <= box.maxX; gx += GRID) {
			for (let gy = Math.ceil(box.minY / GRID) * GRID; gy <= box.maxY; gy += GRID) context.fillRect(gx - size / 2, gy - size / 2, size, size);
		}
	}

	const wanted = editor.getShapeAndDescendantIds(shapes.map((shape) => shape.id));
	const ordered = editor.getCurrentPageShapesSorted().filter((shape) => wanted.has(shape.id));
	const painted = (shape: TLShape) => shape.type === BLOCK_SHAPE || shape.type === 'frame';
	await document.fonts?.ready;
	const room = stageFor(editor);
	const pictures: Pictures = new Map();
	try {
		for (let at = 0; at < ordered.length; ) {
			const shape = ordered[at];
			if (painted(shape)) {
				onPage();
				const { a, b, c, d, e, f } = editor.getShapePageTransform(shape);
				context.transform(a, b, c, d, e, f);
				if (shape.type === 'frame') paintArea(context, editor, shape as TLFrameShape, look);
				else await paintBlock(context, editor, shape, room, pictures).catch((error) => console.error('A block couldn’t be drawn:', error));
				at += 1;
				continue;
			}
			let end = at;
			while (end < ordered.length && !painted(ordered[end])) end += 1;
			const run = ordered.slice(at, end);
			at = end;
			try {
				const { blob } = await editor.toImage(run, { format: 'png', background: false, darkMode: true, bounds: box, padding: 0, scale, pixelRatio: 1 });
				const bitmap = await createImageBitmap(blob);
				context.resetTransform();
				context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
				bitmap.close();
			} catch (error) {
				console.error('Part of the table couldn’t be drawn:', error);
			}
		}
	} finally {
		room.remove();
		context.resetTransform();
	}
	return canvas;
}
