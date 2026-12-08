/**
 * A whole-page screenshot's words, laid unseen over its picture while it is selected and drawn large
 * enough to read (`readableScreenshot`), so they can be selected as if the picture were the page, the way Live Text lets words in a photo
 * be selected. The words and their places come from the site (`/api/screenshot?…&full=1&text=1`,
 * `$lib/server/screenshot-text`); letting go of a selection clips those words (`clipSelection`).
 */
import { containedPicture } from '$lib/table-crop';

export interface ScreenshotText { width: number; height: number; lines: { s: string; x: number; y: number; w: number; h: number }[] }

const asked = new Map<string, Promise<ScreenshotText | null>>();

/** The words of a whole-page screenshot (its `src`), asked of the site once per page. */
export function screenshotText(src: string): Promise<ScreenshotText | null> {
	const address = new URL(src, 'https://sandtable.place').searchParams.get('url');
	if (!address) return Promise.resolve(null);
	let found = asked.get(address);
	if (!found) {
		found = fetch(`/api/screenshot?url=${encodeURIComponent(address)}&full=1&text=1`, { credentials: 'same-origin' })
			.then((response) => (response.ok ? (response.json() as Promise<ScreenshotText>) : null))
			.catch(() => null);
		found.then((text) => { if (!text) asked.delete(address); });
		asked.set(address, found);
	}
	return found;
}

const STYLE = `
.screenshot-text { position: absolute; white-space: pre; pointer-events: none; user-select: text; -webkit-user-select: text; overflow: hidden; z-index: 1; }
.screenshot-text span { position: absolute; white-space: pre; color: transparent; transform-origin: 0 0; font-family: system-ui, sans-serif; pointer-events: all; cursor: text; user-select: text !important; -webkit-user-select: text !important; }
.screenshot-text span::selection { background: rgb(0 0 255 / 0.28); color: transparent; }
.screenshot-text.loading::after { content: ''; position: absolute; inset: 0; background: rgb(255 255 255 / 0.12); animation: screenshot-text-reading 1.2s ease-in-out infinite alternate; }
@keyframes screenshot-text-reading { to { background: rgb(255 255 255 / 0.28); } }
`;

function styled(document: Document) {
	if (document.getElementById('screenshot-text-style')) return;
	const style = document.createElement('style');
	style.id = 'screenshot-text-style';
	style.textContent = STYLE;
	document.head.appendChild(style);
}

/**
 * Lays the words over the picture `img` (inside `media`), each line at its place and stretched to
 * its width; answers how to take them away. Presses on words stay theirs, so dragging from a word
 * selects words; a press anywhere else still moves the block.
 */
export function layScreenshotText(media: HTMLElement, img: HTMLImageElement, text: ScreenshotText | null): () => void {
	const document = media.ownerDocument;
	styled(document);
	const layer = document.createElement('div');
	layer.className = 'screenshot-text';
	const place = () => {
		const box = containedPicture({ w: img.offsetWidth, h: img.offsetHeight }, { w: img.naturalWidth || text?.width || 1, h: img.naturalHeight || 1 });
		Object.assign(layer.style, { left: `${img.offsetLeft + box.x}px`, top: `${img.offsetTop + box.y}px`, width: `${box.w}px`, height: `${box.h}px` });
		return box.w / (text?.width || box.w || 1);
	};
	const scale = place();
	if (!text) layer.classList.add('loading');
	else
		for (const line of text.lines) {
			const span = document.createElement('span');
			span.textContent = line.s;
			Object.assign(span.style, { left: `${line.x * scale}px`, top: `${line.y * scale}px`, fontSize: `${line.h * scale * 0.86}px`, lineHeight: `${line.h * scale}px` });
			layer.appendChild(span);
			// Lines end in a break, so words selected across them keep their spaces.
			layer.appendChild(document.createTextNode('\n'));
		}
	media.appendChild(layer);
	// Each line stretched to the width its words take in the picture.
	if (text)
		text.lines.forEach((line, at) => {
			const span = layer.children[at] as HTMLElement;
			const wide = span.offsetWidth;
			if (wide > 0) span.style.transform = `scaleX(${(line.w * scale) / wide})`;
		});
	const keep = (event: Event) => event.stopPropagation();
	for (const kind of ['pointerdown', 'pointermove', 'pointerup', 'touchstart', 'touchmove', 'mousedown'] as const) layer.addEventListener(kind, keep);
	return () => layer.remove();
}
