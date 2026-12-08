/**
 * Choosing words to clip (`$lib/table-clipping`). A quote block or a clipping that is double-clicked
 * has its words opened for choosing: the page lays `ClipChooser` over it, with the paragraphs around
 * the words and a handle at each end of the ones chosen. Nothing of that is the canvas's or the
 * device's own text selection, which phones don't give to words on a canvas. A text block being
 * written in is different: its words are selected as text is, and the ones selected can be clipped
 * when an arrow joins the block to a page.
 */
import { atom, getArrowBindings, react, renderPlaintextFromRichText, type Editor, type TLArrowShape, type TLRichText, type TLShape, type TLShapeId } from 'tldraw';
import { BLOCK_SHAPE, type Block } from '$lib/tables';
import { anyPassage, canClip, clipContext, selectedPassage } from '$lib/table-clipping';
import { isFullScreenshot } from '$lib/table-render';
import { blockOf, type SiteBlockShape } from './SiteBlockShapeUtil';

/** Words ready to clip, with where their block is in the window: the middle of its bottom edge, and its top and left. */
export interface ClipChoice {
	text: string;
	x: number;
	y: number;
	/** The block's top edge, for when there is no room under it. */
	top: number;
	/** The block's left edge. */
	left: number;
	/** A quote or clipping opened for choosing: the paragraphs to choose from, and the words it holds now. */
	words?: { paragraphs: string[]; selected: string };
}

/**
 * The page a shape's words are from, and the words themselves; null when it has no page to be
 * clipped from. A whole-page screenshot's words are any of its page's (`words` empty).
 */
export function clipSource(editor: Editor, shape: TLShape | undefined): { block: Pick<Block, 'url' | 'title' | 'meta'>; words: string } | null {
	if (!shape) return null;
	if (editor.isShapeOfType(shape, BLOCK_SHAPE)) {
		const block = blockOf((shape as SiteBlockShape).props);
		if (isFullScreenshot(block.image) && block.url) return { block: { url: block.url, title: block.title.replace(/^Screenshot of /, '') }, words: '' };
		return canClip(block) ? { block, words: block.excerpt! } : null;
	}
	const rich = (shape.props as { richText?: TLRichText }).richText;
	if (!rich) return null;
	// A text block set down from a page has an arrow from that page's block.
	for (const binding of editor.getBindingsToShape(shape.id, 'arrow')) {
		if ((binding.props as { terminal?: string }).terminal !== 'end') continue;
		const arrow = editor.getShape(binding.fromId);
		const from = arrow && editor.getShape(getArrowBindings(editor, arrow as TLArrowShape).start?.toId ?? ('' as never));
		if (!from || !editor.isShapeOfType(from, BLOCK_SHAPE)) continue;
		const block = blockOf((from as SiteBlockShape).props);
		if (block.kind === 'book' || !block.url) continue;
		return { block: { url: block.url, title: block.title }, words: renderPlaintextFromRichText(editor, rich) };
	}
	return null;
}

/** A whole-page screenshot whose words can be selected (`./screenshotText`): the one selected alone, drawn large enough to read. */
export function readableScreenshot(editor: Editor): TLShape | undefined {
	const shape = editor.getOnlySelectedShape();
	if (!shape || !editor.isShapeOfType(shape, BLOCK_SHAPE) || !isFullScreenshot((shape as SiteBlockShape).props.image)) return undefined;
	// A line of a page's text (about 20 of its 1280 pixels) at least 7 pixels tall on the screen.
	return editor.getZoomLevel() * ((shape as SiteBlockShape).props.w / 1280) * 20 >= 7 ? shape : undefined;
}

/** The shape whose words are being chosen: the one being edited, or a screenshot whose words can be selected. */
export function choosingIn(editor: Editor): TLShape | undefined {
	return editor.getEditingShape() ?? readableScreenshot(editor);
}

/** Follows the words being chosen in the shape being edited. Returns the choice to read (reactive), how the chooser reports it, and how to stop. */
export function installClipSelection(editor: Editor, onRelease?: () => void): { choice: () => ClipChoice | undefined; choose: (text: string) => void; stop: () => void } {
	const chosen = atom<ClipChoice | undefined>('clip choice', undefined);
	/** The block opened for choosing: the paragraphs read for it so far, and the words picked in the chooser. */
	const opened = atom<{ id: TLShapeId; paragraphs: string[]; selected: string; picked: string; shown: boolean } | undefined>('clip words', undefined);
	const same = (a: ClipChoice | undefined, b: ClipChoice | undefined) =>
		a === b || (!!a && !!b && a.text === b.text && Math.abs(a.x - b.x) < 1 && Math.abs(a.y - b.y) < 1 && Math.abs(a.left - b.left) < 1 && a.words?.paragraphs === b.words?.paragraphs && !a.words === !b.words);
	const read = () => {
		const next = selected();
		if (!same(chosen.get(), next)) chosen.set(next);
	};
	const rootOf = (id: TLShapeId) => editor.getContainer().querySelector(`.tl-shape[data-shape-id="${id}"]`);
	const placed = (root: Element) => {
		const box = root.getBoundingClientRect();
		return { x: box.left + box.width / 2, y: box.bottom, top: box.top, left: box.left };
	};
	const selected = (): ClipChoice | undefined => {
		const id = choosingIn(editor)?.id;
		const root = id && rootOf(id);
		if (!id || !root) return undefined;
		const open = opened.get();
		// Not while the press that opened it is still down: let go over the chooser, it would count as a press on a word.
		if (open?.id === id) return open.shown ? { text: open.picked, ...placed(root), words: { paragraphs: open.paragraphs, selected: open.selected } } : undefined;
		const selection = editor.getContainer().ownerDocument.getSelection();
		if (!selection || selection.isCollapsed || !selection.rangeCount) return undefined;
		if (!root.contains(selection.anchorNode) || !root.contains(selection.focusNode)) return undefined;
		const source = clipSource(editor, editor.getShape(id));
		const text = source && (source.words ? selectedPassage(selection.toString(), source.words) : anyPassage(selection.toString()));
		// Offered under the block, not under the words: clear of the lines still to be read, and still while the handles are dragged.
		return text ? { text, ...placed(root) } : undefined;
	};
	const document = editor.getContainer().ownerDocument;
	document.addEventListener('selectionchange', read);
	const later = (run: () => void, wait: number) => document.defaultView?.setTimeout(run, wait);
	const show = (id?: TLShapeId) => {
		const open = opened.get();
		if (open && !open.shown && (!id || open.id === id)) opened.set({ ...open, shown: true });
	};
	// The double-click that opens a block is acted on at its second press; the chooser waits for that press to end, and for the click a phone makes of it.
	const released = () => {
		if (opened.get() && !opened.get()!.shown) later(() => show(), 250);
		// Words selected over a screenshot are clipped the moment the press ends.
		if (onRelease && readableScreenshot(editor))
			later(() => { read(); if (chosen.get()?.text) onRelease(); }, 0);
	};
	for (const kind of ['pointerup', 'pointercancel', 'touchend', 'touchcancel'] as const) document.addEventListener(kind, released, true);
	// A quote or clipping opened: its own words at once, the paragraphs around them when its page has been read.
	const unopen = react('clip words follow the block opened', () => {
		const shape = editor.getEditingShape();
		const block = shape && editor.isShapeOfType(shape, BLOCK_SHAPE) ? blockOf((shape as SiteBlockShape).props) : null;
		if (!shape || !block || !canClip(block)) {
			if (opened.get()) opened.set(undefined);
			return;
		}
		if (opened.get()?.id === shape.id) return;
		const words = block.excerpt!;
		opened.set({ id: shape.id, paragraphs: [words], selected: words, picked: words, shown: false });
		// Shown anyway after a moment, should the release never be heard.
		later(() => show(shape.id), 1200);
		void clipContext(block).then((paragraphs) => {
			const open = opened.get();
			if (open?.id === shape.id && paragraphs.length) opened.set({ ...open, paragraphs });
		});
	});
	// The chooser follows its block as the table is moved under it, and goes when editing ends.
	const unwatch = react('clip choice follows the view', () => {
		editor.getCamera();
		editor.getEditingShapeId();
		editor.getSelectedShapeIds();
		opened.get();
		read();
	});
	return {
		choice: () => chosen.get(),
		choose: (text) => {
			const open = opened.get();
			if (open && open.picked !== text) opened.set({ ...open, picked: text });
		},
		stop: () => {
			document.removeEventListener('selectionchange', read);
			for (const kind of ['pointerup', 'pointercancel', 'touchend', 'touchcancel'] as const) document.removeEventListener(kind, released, true);
			unopen();
			unwatch();
		}
	};
}
