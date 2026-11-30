/**
 * Where a voice note's next words will land, drawn on the table while it listens: a ring round the
 * node it is building from (the one selected), and a dashed place beside it, joined by a dashed
 * line, where the next note will stand. The place says which way the map keeps growing: a list
 * under this node (↓) or a chain running deeper (→). While words are arriving the draft itself
 * stands in that place, so only the ring is drawn.
 *
 * The voice note says it is listening, and which way it grows, through `steerState`; the node is
 * whatever is selected, so a click moves it as surely as "up" or "left" does.
 */
import { atom, OverlayUtil, type Atom, type Editor, type TLOverlay, type TLShape } from 'tldraw';
import type { VoiceGrow } from '$lib/voice-notes';
import { childSlot } from './mindMap';

/** What the voice note tells the canvas: it is listening and grows this way, and whether a draft is being written. */
export interface SteerState { grow: VoiceGrow; drafting: boolean }

const states = new WeakMap<Editor, Atom<SteerState | undefined>>();

/** The voice note's steer for this editor, which the overlay draws from. */
export function steerState(editor: Editor): Atom<SteerState | undefined> {
	let state = states.get(editor);
	if (!state) states.set(editor, (state = atom<SteerState | undefined>('voice steer', undefined)));
	return state;
}

/** How large the place for the next note is drawn: about a short label's size, on the page. */
export const SLOT = { w: 200, h: 44 };
/** The ring's and the place's colour: the microphone's while it records. */
const INK = '#e8590c';

/** Something a note can hang from: anything that takes up room, but not an area, an arrow or a drawing. */
const anchorable = (shape: TLShape | null | undefined): shape is TLShape => !!shape && !['arrow', 'draw', 'line', 'highlight', 'frame'].includes(shape.type);

type Box = { x: number; y: number; w: number; h: number };
type SteerOverlay = TLOverlay<{ ring: Box; slot?: Box; grow: VoiceGrow }>;

/** The ring, and the place for the next note, for the node selected now; nothing while the voice note isn't listening. */
export function steerMarks(editor: Editor): SteerOverlay['props'] | undefined {
	const state = steerState(editor).get();
	if (!state || editor.getEditingShapeId()) return undefined;
	const node = editor.getOnlySelectedShape();
	const bounds = anchorable(node) ? editor.getShapePageBounds(node) : undefined;
	if (!node || !bounds) return undefined;
	const spot = state.drafting ? undefined : childSlot(editor, node.id, SLOT);
	return { ring: { x: bounds.x, y: bounds.y, w: bounds.w, h: bounds.h }, ...(spot ? { slot: { ...spot, ...SLOT } } : {}), grow: state.grow };
}

function rounded(ctx: CanvasRenderingContext2D, box: Box, radius: number) {
	ctx.beginPath();
	ctx.roundRect(box.x, box.y, box.w, box.h, radius);
}

export class VoiceSteerOverlayUtil extends OverlayUtil<SteerOverlay> {
	static override type = 'voice-steer';
	override options = { zIndex: 240 };

	override isActive(): boolean {
		return !!steerState(this.editor).get();
	}

	override getOverlays(): SteerOverlay[] {
		const marks = steerMarks(this.editor);
		return marks ? [{ id: 'voice-steer', type: 'voice-steer', props: marks }] : [];
	}

	override render(ctx: CanvasRenderingContext2D, overlays: SteerOverlay[]): void {
		const marks = overlays[0]?.props;
		if (!marks) return;
		const px = 1 / this.editor.getZoomLevel();
		const pad = 8 * px;
		const ring = { x: marks.ring.x - pad, y: marks.ring.y - pad, w: marks.ring.w + pad * 2, h: marks.ring.h + pad * 2 };
		ctx.save();
		// The node being built from: a soft wash and a ring in the microphone's colour.
		rounded(ctx, ring, 10 * px);
		ctx.fillStyle = 'rgb(232 89 12 / 0.07)';
		ctx.fill();
		ctx.strokeStyle = INK;
		ctx.lineWidth = 2.5 * px;
		ctx.stroke();
		// A small microphone tag on the ring's top edge: this is where the voice is.
		const tag = { x: ring.x + 12 * px, y: ring.y - 10 * px, w: 20 * px, h: 20 * px };
		ctx.beginPath();
		ctx.arc(tag.x + tag.w / 2, tag.y + tag.h / 2, tag.w / 2, 0, Math.PI * 2);
		ctx.fillStyle = INK;
		ctx.fill();
		ctx.fillStyle = '#fff';
		ctx.beginPath();
		ctx.roundRect(tag.x + 7.5 * px, tag.y + 4 * px, 5 * px, 8 * px, 2.5 * px);
		ctx.fill();
		ctx.strokeStyle = '#fff';
		ctx.lineWidth = 1.4 * px;
		ctx.beginPath();
		ctx.arc(tag.x + 10 * px, tag.y + 9.5 * px, 4.5 * px, 0.1 * Math.PI, 0.9 * Math.PI);
		ctx.moveTo(tag.x + 10 * px, tag.y + 14 * px);
		ctx.lineTo(tag.x + 10 * px, tag.y + 16.5 * px);
		ctx.stroke();
		const slot = marks.slot;
		if (slot) {
			// The line from the node to where the next note goes, as its arrow will run.
			const left = slot.x + slot.w / 2 < marks.ring.x + marks.ring.w / 2;
			const from = { x: left ? ring.x : ring.x + ring.w, y: ring.y + ring.h / 2 };
			const to = { x: left ? slot.x + slot.w : slot.x, y: slot.y + slot.h / 2 };
			const bend = (to.x - from.x) / 2;
			ctx.setLineDash([6 * px, 5 * px]);
			ctx.strokeStyle = INK;
			ctx.lineWidth = 2 * px;
			ctx.beginPath();
			ctx.moveTo(from.x, from.y);
			ctx.bezierCurveTo(from.x + bend, from.y, to.x - bend, to.y, to.x, to.y);
			ctx.stroke();
			// The place itself: dashed, faintly filled, with what goes there and which way it grows.
			rounded(ctx, slot, 8 * px);
			ctx.fillStyle = 'rgb(232 89 12 / 0.14)';
			ctx.fill();
			ctx.stroke();
			ctx.setLineDash([]);
			// On a dark table the words are lighter, to be read against it.
			ctx.fillStyle = this.editor.getColorMode() === 'dark' ? '#ffa94d' : INK;
			ctx.font = `600 ${14 * px}px system-ui, -apple-system, sans-serif`;
			ctx.textBaseline = 'middle';
			ctx.fillText(marks.grow === 'deeper' ? 'Next note  →  deeper' : 'Next note  ↓  list', slot.x + 12 * px, slot.y + slot.h / 2);
		}
		ctx.restore();
	}
}
