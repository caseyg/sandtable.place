/**
 * Text on a table. tldraw's text is either as wide as its words (`autoSize`) or a fixed width
 * (`w`) that it wraps at. Here `w` is where the lines wrap, not how wide the box is: a block whose
 * words stop short of it is only as wide as they are.
 *
 * Text is not resized by hand: a selected block has no handles to drag. Where it wraps is set as it
 * is typed (below), or by the table and its layouts.
 *
 * A block being written starts as wide as its words, as tldraw's do, but once a line of it reaches
 * `TYPED_WRAP` it wraps there, as it is typed, so a note never runs off in one long line.
 */
import { SelectionForegroundOverlayUtil, TextShapeUtil, getDisplayValues, renderHtmlFromRichTextForMeasurement, type TLTextShape } from 'tldraw';
import { fittedWidth } from '$lib/table-document';

type Size = { width: number; height: number };

/** Where a block being typed starts to wrap: a note's width, or a mind map node's (`./mindMap`). */
export const TYPED_WRAP = 360;
export const MIND_WRAP = 280;

export class TableTextShapeUtil extends TextShapeUtil {
	private sizes?: { get(id: TLTextShape['id']): Size | undefined };

	override getMinDimensions(shape: TLTextShape): Size {
		if (shape.props.autoSize) return super.getMinDimensions(shape);
		this.sizes ??= this.editor.store.createComputedCache<Size, TLTextShape>('table text size', (record) => this.measure(record), { areRecordsEqual: (a, b) => a.props === b.props });
		return this.sizes.get(shape.id) ?? this.measure(shape);
	}

	/**
	 * While a block is typed in, one that is as wide as its words wraps once they reach
	 * `TYPED_WRAP`. Only the block this person is writing: a change arriving from someone else, or
	 * made by the table, never sets a wrap.
	 */
	override onBeforeUpdate(prev: TLTextShape, next: TLTextShape): TLTextShape | undefined {
		const updated = super.onBeforeUpdate(prev, next) ?? next;
		if (!updated.props.autoSize || this.editor.getEditingShapeId() !== next.id || prev.props.richText === next.props.richText) return updated;
		const wrap = next.meta.mind ? MIND_WRAP : TYPED_WRAP;
		if (this.measure(updated, null).width <= wrap) return updated;
		return { ...updated, props: { ...updated.props, autoSize: false, w: wrap } };
	}

	/** A wrapped block's size: its words set at the wrap width (`null`: on one line), and no wider than they come to. */
	private measure(shape: TLTextShape, at: number | null = shape.props.w): Size {
		// Measured again when the face it is set in has loaded.
		this.editor.fonts.trackFontsForShape(shape);
		const values = getDisplayValues(this, shape);
		const wrap = at === null ? null : Math.max(16, Math.floor(at));
		const measured = this.editor.textMeasure.measureHtml(renderHtmlFromRichTextForMeasurement(this.editor, shape.props.richText), {
			lineHeight: values.lineHeight,
			fontWeight: values.fontWeight,
			fontStyle: values.fontStyle,
			fontFamily: values.fontFamily,
			fontSize: values.fontSize,
			padding: '0px',
			maxWidth: wrap
		});
		return { width: wrap === null ? Math.max(16, measured.w + 1) : fittedWidth(measured.w, wrap), height: Math.max(values.fontSize, measured.h) };
	}

	/** No handles to drag on text: dragging to resize it made more to think about than it was worth. */
	override hideResizeHandles(): boolean {
		return true;
	}
}

/**
 * tldraw's selection without its rotate handles: blocks on a table are not turned by hand. The
 * handles are worked out in one private step of tldraw's that every other part reads, so that is
 * the step changed here.
 */
export class TableSelectionOverlayUtil extends SelectionForegroundOverlayUtil {}
const selectionState = (SelectionForegroundOverlayUtil.prototype as unknown as { _computeSelectionState(): object | null })._computeSelectionState;
(TableSelectionOverlayUtil.prototype as unknown as { _computeSelectionState(): object | null })._computeSelectionState = function (this: TableSelectionOverlayUtil) {
	const state = selectionState.call(this);
	return state && { ...state, showCornerRotateHandles: false, showMobileRotateHandle: false };
};
