/**
 * Where a voice note's next words will land, drawn on the table while it listens: a ring round the
 * node it is building from, and a dashed place where the next note will stand, joined to it by a
 * dashed line.
 *
 * Nothing of it goes away while words arrive. The draft being spoken stands in its place, joined to
 * the ringed node by the line its arrow will take, and the place moves on below it, where the note
 * after it will go: so it is always plain where the words now, and the ones after, will land.
 *
 * The voice note says it is listening, and what it is drafting from where,
 * through `steerState`; otherwise the node is whatever is selected, so a click moves it as surely
 * as "up" or "left" does.
 */
import { atom, OverlayUtil, type Atom, type Editor, type TLOverlay, type TLShape } from 'tldraw';
import { childSlot, clearOf } from './mindMap';
import { GRID } from '$lib/table-layout';

/** What the voice note tells the canvas: it is listening and grows this way, and the draft being spoken, with the node it will hang from. */
export interface SteerState { draft?: string; from?: string }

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
type SteerOverlay = TLOverlay<{ ring: Box; draft?: Box; slot?: Box }>;

const box = (bounds: { x: number; y: number; w: number; h: number }): Box => ({ x: bounds.x, y: bounds.y, w: bounds.w, h: bounds.h });
const shapeId = (id: string) => (id.startsWith('shape:') ? id : `shape:${id}`) as TLShape['id'];

/**
 * The ring, the draft being spoken (if any) and the place for the next note; nothing while the
 * voice note isn't listening. While a draft is spoken the ring is on the node it will hang from, and
 * the place is where the note after it goes: under it going deeper, below it in the list otherwise.
 */
export function steerMarks(editor: Editor): SteerOverlay['props'] | undefined {
	const state = steerState(editor).get();
	if (!state || editor.getEditingShapeId()) return undefined;
	const drafted = state.draft ? editor.getShape(shapeId(state.draft)) : undefined;
	const draft = drafted ? editor.getShapePageBounds(drafted) : undefined;
	const node = state.from && draft ? editor.getShape(shapeId(state.from)) : editor.getOnlySelectedShape();
	const bounds = anchorable(node) ? editor.getShapePageBounds(node) : undefined;
	if (!node || !bounds) return undefined;
	const spot = draft && drafted ? clearOf(editor, drafted.parentId, { x: draft.x, y: draft.maxY + GRID }, SLOT, [drafted.id]) : childSlot(editor, node.id, SLOT);
	return { ring: box(bounds), ...(draft ? { draft: box(draft) } : {}), ...(spot ? { slot: { ...spot, ...SLOT } } : {}) };
}

/** A dashed line from one box's side to another's, bending as the arrow between them will. */
function joint(ctx: CanvasRenderingContext2D, from: Box, to: Box) {
	const left = to.x + to.w / 2 < from.x + from.w / 2;
	const a = { x: left ? from.x : from.x + from.w, y: from.y + from.h / 2 };
	const b = { x: left ? to.x + to.w : to.x, y: to.y + to.h / 2 };
	const bend = (b.x - a.x) / 2;
	ctx.beginPath();
	ctx.moveTo(a.x, a.y);
	ctx.bezierCurveTo(a.x + bend, a.y, b.x - bend, b.y, b.x, b.y);
	ctx.stroke();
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
		ctx.setLineDash([6 * px, 5 * px]);
		ctx.strokeStyle = INK;
		ctx.lineWidth = 2 * px;
		// The draft being spoken, already where it will stand, joined as its arrow will join it.
		const draft = marks.draft;
		if (draft) {
			joint(ctx, ring, draft);
			ctx.lineWidth = 1.5 * px;
			rounded(ctx, { x: draft.x - 4 * px, y: draft.y - 4 * px, w: draft.w + 8 * px, h: draft.h + 8 * px }, 6 * px);
			ctx.stroke();
			ctx.lineWidth = 2 * px;
		}
		const slot = marks.slot;
		if (slot) {
			// Where the note after this one goes: beside it, from the same ringed node.
			if (!draft) joint(ctx, ring, slot);
			// The place itself: dashed, faintly filled, with what goes there and which way it grows.
			// While a draft is spoken it is fainter: it is the place after the one being filled.
			ctx.globalAlpha = draft ? 0.55 : 1;
			rounded(ctx, slot, 8 * px);
			ctx.fillStyle = 'rgb(232 89 12 / 0.14)';
			ctx.fill();
			ctx.stroke();
			// On a dark table the words are lighter, to be read against it.
			ctx.fillStyle = this.editor.getColorMode() === 'dark' ? '#ffa94d' : INK;
			ctx.font = `600 ${14 * px}px system-ui, -apple-system, sans-serif`;
			ctx.textBaseline = 'middle';
			ctx.fillText('Next note', slot.x + 12 * px, slot.y + slot.h / 2);
			ctx.globalAlpha = 1;
		}
		ctx.setLineDash([]);
		ctx.restore();
	}
}

/**
 * The words being spoken follow the ring: select another node mid-sentence (a click, an arrow key)
 * and the draft moves at once into the place a new child of that node takes, and is hung from it
 * at the pause. The target can be moved around for as long as the words keep coming.
 */
export function installVoiceFollow(editor: Editor): () => void {
	return editor.sideEffects.registerAfterChangeHandler('instance_page_state', (prev, next) => {
		if (prev.selectedShapeIds === next.selectedShapeIds || next.selectedShapeIds.length !== 1) return;
		const state = steerState(editor).get();
		if (!state?.draft) return;
		const draft = editor.getShape(shapeId(state.draft));
		const target = editor.getShape(next.selectedShapeIds[0]);
		if (!draft || !anchorable(target) || target.id === draft.id || (state.from && target.id === shapeId(state.from))) return;
		const size = editor.getShapePageBounds(draft);
		const spot = size && childSlot(editor, target.id, { w: size.w, h: SLOT.h }, [draft.id]);
		if (!size || !spot) return;
		editor.updateShape({ id: draft.id, type: draft.type, x: draft.x + Math.round(spot.x) - size.x, y: draft.y + Math.round(spot.y) - size.y });
		steerState(editor).set({ ...state, from: target.id.replace(/^shape:/, '') });
	});
}
