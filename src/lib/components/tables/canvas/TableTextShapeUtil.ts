/**
 * Text on a table. tldraw's text is either as wide as its words (`autoSize`) or a fixed width
 * (`w`) that it wraps at. Here `w` is where the lines wrap, not how wide the box is: a block whose
 * words stop short of it is only as wide as they are.
 *
 * The right edge sets where the lines wrap (tldraw's own edge resize, drawn here as a handle so it
 * can be found), and double-clicking it takes the wrap away, so the block is as wide as its text.
 *
 * A block being written starts as wide as its words, as tldraw's do, but once a line of it reaches
 * `TYPED_WRAP` it wraps there, as it is typed, so a note never runs off in one long line.
 */
import { SelectionForegroundOverlayUtil, TextShapeUtil, getDisplayValues, renderHtmlFromRichTextForMeasurement, type TLClickEventInfo, type TLSelectionForegroundOverlay, type TLShapePartial, type TLTextShape } from 'tldraw';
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

	/** Double-clicking a side takes the wrap away: the block is as wide as its text. */
	override onDoubleClickEdge(shape: TLTextShape, info: TLClickEventInfo): TLShapePartial<TLTextShape> | void {
		const handle = 'handle' in info ? info.handle : undefined;
		if (shape.props.autoSize || (handle !== 'right' && handle !== 'left')) return;
		return { id: shape.id, type: 'text', props: { autoSize: true } };
	}
}

/**
 * tldraw's selection, with a handle on the right edge of a selected text block. tldraw draws one
 * on each side for touch already; with a mouse the edge can be dragged but nothing shows it.
 * While the edge is dragged past the end of the words, a line marks where they would wrap.
 */
export class TableSelectionOverlayUtil extends SelectionForegroundOverlayUtil {
	override render(ctx: CanvasRenderingContext2D, overlays: TLSelectionForegroundOverlay[]): void {
		super.render(ctx, overlays);
		const editor = this.editor;
		const shape = editor.getOnlySelectedShape();
		if (!shape || !editor.isShapeOfType<TLTextShape>(shape, 'text') || editor.getIsReadonly() || editor.isShapeOrAncestorLocked(shape)) return;
		const resizing = editor.isIn('select.resizing');
		const state = editor.getInstanceState();
		if (state.isChangingStyle || (state.isCoarsePointer && !resizing)) return;
		if (!resizing && !editor.isInAny('select.idle', 'select.pointing_selection', 'select.pointing_shape', 'select.pointing_resize_handle')) return;
		const bounds = editor.getSelectionRotatedPageBounds();
		if (!bounds) return;
		const zoom = editor.getZoomLevel(), { width, height } = bounds;
		const tall = Math.min(28 / zoom, height - 6 / zoom);
		if (tall * zoom < 4) return;
		// Where the lines wrap, when that is past the end of the words.
		const wrap = !shape.props.autoSize && resizing ? shape.props.w * shape.props.scale : width;
		const at = Math.max(width, wrap);
		const thick = 6 / zoom;

		ctx.save();
		ctx.translate(bounds.x, bounds.y);
		ctx.rotate(editor.getSelectionRotation());
		const color = editor.getCurrentTheme().colors[editor.getColorMode()].selectionStroke;
		if (at > width + 1 / zoom) {
			ctx.strokeStyle = color;
			ctx.lineWidth = this.options.lineWidth / zoom;
			ctx.setLineDash([4 / zoom, 4 / zoom]);
			ctx.beginPath();
			ctx.moveTo(at, 0);
			ctx.lineTo(at, height);
			ctx.stroke();
		}
		ctx.fillStyle = color;
		ctx.beginPath();
		ctx.roundRect(at - thick / 2, height / 2 - tall / 2, thick, tall, thick / 2);
		ctx.fill();
		ctx.restore();
	}
}
