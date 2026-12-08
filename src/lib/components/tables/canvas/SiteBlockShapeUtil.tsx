import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { mount, unmount } from 'svelte';
import { atom, BaseBoxShapeUtil, HTMLContainer, ImageShapeUtil, Vec, getCropBox, useEditor, useIsEditing, useValue, type Editor, type TLCropInfo, type TLImageShape, type TLShapeId, type RecordProps, type TLShape } from 'tldraw';
import TableBlock from '../TableBlock.svelte';
import { layScreenshotText, screenshotText } from './screenshotText';
import { readableScreenshot } from './clipSelection';
import TranscriptCard from '../TranscriptCard.svelte';
import { blockState, liveProps } from './blockState.svelte';
import { parseTranscript, readTranscriptState } from '$lib/transcript';
import { cleanCrop, containedPicture, cropPlacement, croppedHeight, cropsAsPicture, uncropped, type PictureCrop } from '$lib/table-crop';
import { BLOCK_SHAPE, blockHref, isBlockKind, type Block } from '$lib/tables';
import { siteBlockMigrations, siteBlockProps } from '$lib/table-shape-schema';
import { arrivalMeta, blockProps, blockSize, fitsToPost, type SiteBlockProps } from '$lib/table-block-props';

export { arrivalMeta, blockProps, blockSize, fitsToPost, type SiteBlockProps };
import { quoteSize } from '$lib/table-pieces';
import { copyWidthFor, hasCopies, isFullScreenshot, SCREENSHOT_COPIES, sizedPicture } from '$lib/table-render';
import { canClip, CLIP_SCALE, isClipping } from '$lib/table-clipping';
import { cardSize, isCard } from '$lib/table-card';
import { isSocialPiece, isSourcePost, socialSize } from '$lib/table-post-source';
import { LiveStatusLine, useLiveStatus } from './liveStatus';

declare module 'tldraw' {
	export interface TLGlobalShapePropsMap {
		'site-block': SiteBlockProps;
	}
}

export type SiteBlockShape = TLShape<typeof BLOCK_SHAPE>;

/**
 * The picture blocks (by id, without `shape:`) whose pictures are being made right now: a PDF's
 * pages, set down before they are drawn. Kept here and not in the table, so a page that never
 * arrives (the tab was closed) isn't left shimmering for good.
 */
export const picturesArriving = atom('pictures arriving', new Set<string>());
/** The addresses on the table that aren't in any of the viewer's places, marked while they ask to see them (`TableApi.markUnplaced`). */
export const unplacedAddresses = atom('unplaced addresses', new Set<string>());
const hrefOf = (url: string) => { try { return new URL(url).href; } catch { return url; } };

export function blockOf(props: SiteBlockProps): Block {
	return {
		kind: isBlockKind(props.kind) ? props.kind : 'link',
		url: props.url,
		title: props.title,
		meta: props.meta || undefined,
		excerpt: props.excerpt || undefined,
		image: props.image || undefined,
		icon: props.icon || undefined,
		...(props.ref ? { ref: props.ref } : {}),
		...(props.form === 'card' ? { form: 'card' as const, ...(props.quote ? { quote: props.quote, ...(props.marked ? { marked: true } : {}) } : {}) } : {}),
		...(props.form === 'clip' ? { form: 'clip' as const } : {})
	};
}

/** Opens what a block shows in a new tab, so the table stays as it was. A cag.wiki page opens in the wiki browser. */
export function openBlock(shape: SiteBlockShape) {
	const block = blockOf(shape.props);
	window.open(new URL(blockHref(block, location.origin), location.origin).href, '_blank', 'noopener');
}


/** How long a new block keeps fitting itself to what it draws, as its post and pictures load. */
const FIT_FOR_MS = 6000;
const MAX_FIT = 720;


/**
 * Makes a box shape `by` taller and moves what sits below it, beside the same parent, down as far,
 * so a growing post doesn't land on the blocks under it. A frame it outgrows grows the same way.
 */
export function growShape(editor: Editor, id: TLShapeId, by: number) {
	const shape = editor.getShape(id);
	if (!shape || by <= 0 || !('h' in shape.props)) return;
	const box = editor.getShapePageBounds(shape);
	if (!box) return;
	const below = editor
		.getSortedChildIdsForParent(shape.parentId)
		.map((sibling) => editor.getShape(sibling))
		.filter((sibling): sibling is NonNullable<typeof sibling> => {
			if (!sibling || sibling.id === id) return false;
			const other = editor.getShapePageBounds(sibling);
			return !!other && other.minY >= box.maxY - 1 && other.minX < box.maxX && other.maxX > box.minX;
		});
	editor.run(() => {
		editor.updateShape({ id, type: shape.type, props: { h: (shape.props as { h: number }).h + by } } as Parameters<Editor['updateShape']>[0]);
		for (const sibling of below) editor.updateShape({ id: sibling.id, type: sibling.type, y: sibling.y + by });
	});
	const parent = editor.getShape(shape.parentId as TLShapeId);
	const frame = parent?.type === 'frame' ? editor.getShapePageBounds(parent) : undefined;
	const grown = editor.getShapePageBounds(id);
	if (parent && frame && grown && grown.maxY > frame.maxY) growShape(editor, parent.id, Math.ceil(grown.maxY - frame.maxY) + 20);
}

/**
 * How tall a post's card needs to be to show all it holds: down to the bottom of its last row, plus
 * its own padding. Its scroll height won't do: the card fills its block, so that is never less than
 * the block, and a block sized by it only ever grows.
 */
export function cardHeight(card: HTMLElement): number {
	const last = card.lastElementChild;
	if (!last) return card.scrollHeight;
	const box = card.getBoundingClientRect();
	// The canvas zooms by transform, which the boxes read here include.
	const scale = card.offsetHeight ? box.height / card.offsetHeight || 1 : 1;
	const style = getComputedStyle(card);
	return Math.ceil((last.getBoundingClientRect().bottom - box.top) / scale + (parseFloat(style.paddingBottom) || 0) + (parseFloat(style.borderBottomWidth) || 0));
}

/** Room under a post's last line, so it stays clear of the fade at the block's bottom edge. */
const FADE_ROOM = 16;

/**
 * The height a block needs to show all of itself at its width, or null when nothing in it is cut
 * off by its size: a post's whole card, or a cover or picture whole. Read from what the canvas drew.
 */
export function fullHeight(shape: SiteBlockShape, root: Element | null = document.querySelector(`.tl-shape[data-shape-id="${shape.id}"]`)): number | null {
	if (!root) return null;
	const card = root.querySelector<HTMLElement>('.social-card');
	if (card) return cardHeight(card) + FADE_ROOM;
	const picture = root.querySelector<HTMLImageElement>('.block-card .media img, .arena-block .square img');
	if (picture?.naturalWidth && picture.naturalHeight) {
		// The picture fills the block's width; whatever sits under it (a title, a caption) keeps its height.
		const box = picture.parentElement?.getBoundingClientRect();
		const block = root.querySelector<HTMLElement>('.block-card, .arena-block')?.getBoundingClientRect();
		const scale = block && block.width ? block.width / shape.props.w : 1;
		const rest = box && block ? (block.height - box.height) / scale : 0;
		// A cropped picture is whole when the part kept has its own proportions.
		return Math.ceil(croppedHeight(shape.props.w, { w: picture.naturalWidth, h: picture.naturalHeight }, shape.props.crop) + rest);
	}
	return null;
}

/**
 * A block's starting size is a guess (a post's from the length of its excerpt, a picture's a fixed
 * box), made before anything is drawn. Once a block set down in this session (`meta.fit`) has drawn,
 * it is given the size a corner's double-click would give it (`fullHeight`): taller at once, as its
 * post and pictures arrive; shorter only once its pictures are in, so it never dips on the way.
 * After that it keeps whatever size it is given.
 */
function useFitOnArrival(shape: SiteBlockShape, target: React.RefObject<HTMLDivElement | null>) {
	const editor = useEditor();
	const fit = shape.meta?.fit === true;
	useEffect(() => {
		const root = target.current;
		if (!fit || !root || editor.getIsReadonly()) return;
		let done: ReturnType<typeof setTimeout> | undefined;
		const measure = (last = false) => {
			const current = editor.getShape<SiteBlockShape>(shape.id);
			// A block out of view isn't laid out: it waits until it is.
			if (!current || !root.offsetHeight) return false;
			// A post is first drawn as a plain card, until the post itself has been fetched.
			const card = root.querySelector<HTMLElement>('.social-card');
			if (!card && fitsToPost(blockOf(current.props))) return false;
			const full = fullHeight(current, root);
			if (!full) return false;
			const needed = card ? Math.min(MAX_FIT, full) : full;
			if (needed > current.props.h + 1) growShape(editor, shape.id, needed - current.props.h);
			else if (needed < current.props.h - 1 && (last || [...root.querySelectorAll('img')].every((img) => img.complete))) editor.updateShape<SiteBlockShape>({ id: shape.id, type: BLOCK_SHAPE, props: { h: needed } });
			return true;
		};
		const settle = () => {
			if (!measure(true) && !root.offsetHeight) return void (done = undefined);
			const current = editor.getShape(shape.id);
			if (current) editor.updateShape({ id: shape.id, type: BLOCK_SHAPE, meta: { ...current.meta, fit: false } });
		};
		// The time to settle runs from when the block is first seen drawn, not from when it was made.
		const look = () => {
			measure();
			if (!done && root.offsetHeight) done = setTimeout(settle, FIT_FOR_MS);
		};
		const resize = new ResizeObserver(() => look());
		resize.observe(root);
		const watch = () => root.querySelectorAll('.social-post, img').forEach((element) => resize.observe(element));
		const mutations = new MutationObserver(() => {
			watch();
			look();
		});
		mutations.observe(root, { childList: true, subtree: true });
		// A picture's own proportions are known when it loads, which changes no box here.
		root.addEventListener('load', look, true);
		root.addEventListener('error', look, true);
		watch();
		look();
		return () => {
			clearTimeout(done);
			resize.disconnect();
			mutations.disconnect();
			root.removeEventListener('load', look, true);
			root.removeEventListener('error', look, true);
		};
	}, [editor, fit, shape.id, target]);
}

/**
 * Double-clicking a block's corner sets it to its full size: a cropped post shows all of itself, a
 * picture its whole frame. What sits below moves down as it grows (`growShape`).
 */
export function fitToContent(editor: Editor, shape: SiteBlockShape, root?: Element | null): boolean {
	const needed = fullHeight(shape, root);
	if (!needed || Math.abs(needed - shape.props.h) < 2) return false;
	editor.markHistoryStoppingPoint('fit block');
	if (needed > shape.props.h) growShape(editor, shape.id, needed - shape.props.h);
	else editor.updateShape<SiteBlockShape>({ id: shape.id, type: BLOCK_SHAPE, props: { h: needed } });
	return true;
}

/** The widest a clipping is set down: its picture is the page's phone column, a little wider than a block. */
const CLIP_WIDTH = 320;

/**
 * A clipping set down in this session (`meta.fitClip`) takes its picture's shape once the picture
 * has arrived: the page's lines at their own proportions, never stretched. After that it keeps
 * whatever size it is given (its sides stay in proportion, `isAspectRatioLocked`).
 */
function useFitToClipping(shape: SiteBlockShape, target: React.RefObject<HTMLDivElement | null>) {
	const editor = useEditor();
	const fit = shape.meta?.fitClip === true;
	useEffect(() => {
		const root = target.current;
		if (!fit || !root || editor.getIsReadonly()) return;
		const settle = (size?: { w: number; h: number; form?: '' }) => {
			const current = editor.getShape<SiteBlockShape>(shape.id);
			if (!current) return;
			editor.run(() => editor.updateShape<SiteBlockShape>({ id: shape.id, type: BLOCK_SHAPE, meta: { ...current.meta, fitClip: false }, ...(size ? { props: size } : {}) }), { history: 'ignore' });
		};
		const measure = (img: HTMLImageElement) => {
			if (!img.naturalWidth || !img.naturalHeight) return;
			const w = Math.max(40, Math.min(CLIP_WIDTH, Math.round(img.naturalWidth / CLIP_SCALE)));
			settle({ w, h: Math.max(20, Math.round((w * img.naturalHeight) / img.naturalWidth)) });
		};
		const picture = (event: Event) => (event.target instanceof HTMLImageElement && event.target.classList.contains('clipping-picture') ? event.target : null);
		const onLoad = (event: Event) => { const img = picture(event); if (img) measure(img); };
		// A clipping that can't be taken goes back to being the quote it was, at the size a quote has, so it isn't asked for again.
		const onError = (event: Event) => { if (picture(event)) settle({ form: '', ...quoteSize(shape.props.excerpt) }); };
		root.addEventListener('load', onLoad, true);
		root.addEventListener('error', onError, true);
		const held = root.querySelector<HTMLImageElement>('img.clipping-picture');
		if (held?.complete) measure(held);
		return () => {
			root.removeEventListener('load', onLoad, true);
			root.removeEventListener('error', onError, true);
		};
	}, [editor, fit, shape.id, target]);
}

const rootOf = (shape: SiteBlockShape) => document.querySelector(`.tl-shape[data-shape-id="${shape.id}"]`);

/** The height of what a picture block draws under its picture (its title and source line), which no crop touches. */
export function restHeight(root: Element | null): number {
	return root?.querySelector<HTMLElement>('.block-card .body')?.offsetHeight ?? 0;
}

/** A block as tldraw's crop sums need it: its picture's box alone, without what sits under it. */
const pictureOf = (shape: SiteBlockShape, rest: number): SiteBlockShape => ({ ...shape, props: { ...shape.props, h: Math.max(1, shape.props.h - rest) } });

/**
 * The table's grid moves crop handles a square at a time, too coarse to cut a picture by, so a
 * crop follows the pointer itself. With ⌘/Ctrl held tldraw's own snapping to other shapes stands.
 */
function freeCrop<S extends TLShape>(editor: Editor, info: TLCropInfo<S>): TLCropInfo<S> {
	if (!editor.getInstanceState().isGridMode || editor.inputs.getAccelKey()) return info;
	const change = Vec.Sub(editor.inputs.getCurrentPagePoint(), editor.inputs.getOriginPagePoint()).rot(-editor.getSelectionRotation());
	return { ...info, change };
}

/**
 * Before a block's first crop it is trimmed to its picture: a picture drawn whole in a box of other
 * proportions has bars beside it, and the crop's edges should be the picture's.
 */
export function trimToPicture(editor: Editor, shape: SiteBlockShape, root: Element | null = rootOf(shape)) {
	if (shape.props.crop) return;
	const picture = root?.querySelector<HTMLImageElement>('.block-card .media img');
	if (!picture?.naturalWidth || !picture.naturalHeight) return;
	const rest = restHeight(root);
	const box = { w: shape.props.w, h: shape.props.h - rest };
	const drawn = containedPicture(box, { w: picture.naturalWidth, h: picture.naturalHeight });
	if (Math.abs(drawn.w - box.w) < 1 && Math.abs(drawn.h - box.h) < 1) return;
	const moved = new Vec(drawn.x, drawn.y).rot(shape.rotation);
	editor.updateShape<SiteBlockShape>({ id: shape.id, type: BLOCK_SHAPE, x: shape.x + moved.x, y: shape.y + moved.y, props: { w: drawn.w, h: drawn.h + rest } });
}

/** Shows a cropped picture whole again, where it was: the block grows back around the part it kept. */
export function uncrop(editor: Editor, shape: TLShape) {
	const props = shape.props as { w: number; h: number; crop?: PictureCrop | null };
	if (!props.crop) return;
	const rest = editor.isShapeOfType<SiteBlockShape>(shape, BLOCK_SHAPE) ? restHeight(rootOf(shape)) : 0;
	const whole = uncropped({ w: props.w, h: props.h - rest }, props.crop);
	const moved = new Vec(props.crop.topLeft.x * whole.w, props.crop.topLeft.y * whole.h).rot(shape.rotation);
	editor.updateShape({ id: shape.id, type: shape.type, x: shape.x - moved.x, y: shape.y - moved.y, props: { w: whole.w, h: whole.h + rest, crop: null } } as Parameters<Editor['updateShape']>[0]);
}

/** While a block is being cropped, the whole picture shows faintly behind it, as tldraw draws its own images then. */
function CropGhost({ shape, target, pictureWidth }: { shape: SiteBlockShape; target: React.RefObject<HTMLDivElement | null>; pictureWidth?: number }) {
	const [rest, setRest] = useState(0);
	useLayoutEffect(() => {
		const measured = restHeight(target.current);
		if (measured !== rest) setRest(measured);
	});
	const crop = shape.props.crop;
	if (!crop) return null;
	const placed = cropPlacement(crop);
	const tall = `(100% - ${rest}px)`;
	return <img className="site-block-ghost" src={sizedPicture(shape.props.image, pictureWidth)} alt="" draggable={false} style={{ width: placed.width, left: placed.left, height: `calc(${tall} * ${parseFloat(placed.height) / 100})`, top: `calc(${tall} * ${parseFloat(placed.top) / 100})` }} />;
}

/** How long the zoom rests before a sharper copy is fetched: a zoom passes through sizes it doesn't stay at. */
const SHARPEN_AFTER = 300;

/**
 * The width of the copy of a whole-page screenshot a block shows: enough for how large it is drawn
 * (its width on the table, the zoom, the screen's density), and less on a touch screen, where the
 * whole capture is more than the browser will hold. It starts at the lightest copy (a table opens
 * at full size for a moment before it is fitted to the screen) and only steps up, once the zoom
 * has come to rest, so zooming out and in again doesn't fetch a picture twice. Other blocks have
 * no copies to choose from.
 */
function usePictureWidth(shape: SiteBlockShape): number | undefined {
	const editor = useEditor();
	const sized = hasCopies(shape.props.image);
	const needed = useValue('picture width', () => {
		if (!sized) return undefined;
		const current = editor.getShape<SiteBlockShape>(shape.id) ?? shape;
		const touch = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
		const drawn = current.props.w * editor.getZoomLevel() * (typeof devicePixelRatio === 'number' ? devicePixelRatio : 1);
		return copyWidthFor(current.props.image, drawn, current.props.h / current.props.w, touch);
	}, [editor, shape.id, sized]);
	const [shown, setShown] = useState<number>(SCREENSHOT_COPIES[0]);
	useEffect(() => {
		if (!needed || needed <= shown) return;
		const rested = setTimeout(() => setShown(needed), SHARPEN_AFTER);
		return () => clearTimeout(rested);
	}, [needed, shown]);
	return sized ? shown : undefined;
}

/** While a whole-page screenshot is opened, its words lie over it to be selected (`./screenshotText`). */
function useScreenshotText(src: string | undefined, target: React.RefObject<HTMLDivElement | null>) {
	useEffect(() => {
		const media = target.current?.querySelector<HTMLElement>('.media');
		const img = media?.querySelector<HTMLImageElement>('img');
		if (!src || !media || !img) return;
		let gone = false;
		let take = layScreenshotText(media, img, null);
		void screenshotText(src).then((text) => {
			if (gone) return;
			take();
			take = text ? layScreenshotText(media, img, text) : () => {};
		});
		return () => {
			gone = true;
			take();
		};
	}, [src, target]);
}

/** Renders the design system's `BlockCard` (Svelte, inside `TableBlock`, which adds its tags) in the canvas, so a block looks the same everywhere. */
function BlockCardView({ shape }: { shape: SiteBlockShape }) {
	const props = shape.props;
	const target = useRef<HTMLDivElement>(null);
	useFitOnArrival(shape, target);
	// Double-clicked, a quote's words are opened for choosing (`ClipChooser`, laid over it by the page): it is outlined meanwhile.
	const editor = useEditor();
	const selecting = useIsEditing(shape.id);
	const { kind, url, title, meta, excerpt, image, icon, hideMeta, ref, form, quote, marked, crop } = props;
	const live = useRef<ReturnType<typeof blockState> | null>(null);
	const pictureWidth = usePictureWidth(shape);
	const status = useLiveStatus(shape.id);
	// Its picture being made, or its source still making it (live mode, `./liveStatus`): it breathes until it has one.
	const arriving = useValue('picture arriving', () => picturesArriving.get().has(shape.id.replace(/^shape:/, '')), [shape.id]) || status?.stage === 'received';
	const unplaced = useValue('unplaced', () => !props.ref && unplacedAddresses.get().has(hrefOf(props.url)), [props.url, props.ref]);
	useEffect(() => {
		if (!target.current) return;
		const state = blockState({ block: blockOf({ ...props }), details: !hideMeta, crop, pictureWidth, arriving });
		live.current = state;
		const component = mount(TableBlock, { target: target.current, props: state });
		return () => {
			live.current = null;
			void unmount(component);
		};
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [kind, url, title, meta, excerpt, image, icon, hideMeta, ref, form, quote, marked]);
	useFitToClipping(shape, target);
	const readable = useValue('screenshot words readable', () => readableScreenshot(editor)?.id === shape.id, [editor, shape.id]);
	useScreenshotText(readable && isFullScreenshot(image) ? image : undefined, target);
	// A crop changes with every move of its handles, so the card is told rather than drawn again.
	useEffect(() => {
		if (live.current) live.current.crop = crop;
	}, [crop]);
	useEffect(() => {
		if (live.current) live.current.pictureWidth = pictureWidth;
	}, [pictureWidth]);
	useEffect(() => {
		if (live.current) live.current.arriving = arriving;
	}, [arriving]);
	const cropping = useValue('cropping', () => editor.getCroppingShapeId() === shape.id && editor.isIn('select.crop'), [editor, shape.id]);
	// Between drags the block is as tall as the part kept plus what sits under it: a title that wraps
	// differently as the block narrows changes that, and the picture must not be squeezed for it.
	const resting = useValue('crop resting', () => editor.getCroppingShapeId() === shape.id && editor.isIn('select.crop.idle'), [editor, shape.id]);
	useEffect(() => {
		const root = target.current;
		if (!resting || !root) return;
		const settle = () => {
			const current = editor.getShape<SiteBlockShape>(shape.id);
			const needed = current && fullHeight(current, root);
			if (current && needed && Math.abs(needed - current.props.h) >= 1) editor.updateShape<SiteBlockShape>({ id: current.id, type: BLOCK_SHAPE, props: { h: needed } });
		};
		settle();
		const body = root.querySelector('.block-card .body');
		if (!body) return;
		const watch = new ResizeObserver(settle);
		watch.observe(body);
		return () => watch.disconnect();
	}, [editor, resting, shape.id]);
	return (
		<>
			{cropping && <CropGhost shape={shape} target={target} pictureWidth={pictureWidth} />}
			<div ref={target} className={['site-block', selecting && 'site-block--selecting', unplaced && 'site-block--unplaced'].filter(Boolean).join(' ')} title={unplaced ? 'Not in any of your places yet' : undefined} />
			{status && <LiveStatusLine status={status} />}
		</>
	);
}

/** A transcript (`$lib/transcript`): drawn by `TranscriptCard`, told of each new word rather than drawn again, since words arrive many times a second. */
function TranscriptView({ shape }: { shape: SiteBlockShape }) {
	const target = useRef<HTMLDivElement>(null);
	const live = useRef<Record<string, unknown> | null>(null);
	const selecting = useIsEditing(shape.id);
	const { title, meta, icon, excerpt, hideMeta } = shape.props;
	const state = shape.meta.transcript;
	const props = () => ({ title, meta, icon, lines: parseTranscript(excerpt), standing: readTranscriptState(shape.meta), details: !hideMeta });
	useEffect(() => {
		if (!target.current) return;
		const made = liveProps(props());
		live.current = made;
		const component = mount(TranscriptCard, { target: target.current, props: made as never });
		return () => {
			live.current = null;
			void unmount(component);
		};
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, []);
	useEffect(() => {
		if (live.current) Object.assign(live.current, props());
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [title, meta, icon, excerpt, hideMeta, JSON.stringify(state ?? null)]);
	return <div ref={target} className={selecting ? 'site-block site-block--selecting' : 'site-block'} />;
}

export class SiteBlockShapeUtil extends BaseBoxShapeUtil<SiteBlockShape> {
	static override type = BLOCK_SHAPE;
	static override migrations = siteBlockMigrations;
	static override props: RecordProps<SiteBlockShape> = siteBlockProps as RecordProps<SiteBlockShape>;

	override getDefaultProps(): SiteBlockProps {
		return { w: 240, h: 240, kind: 'link', url: '/', title: 'Untitled', meta: '', excerpt: '', image: '', icon: '', hideMeta: false, ref: '', form: '', quote: '', marked: false, crop: null };
	}

	/** A picture drawn as itself can be cropped with tldraw's crop tool (`select.crop`); cards and posts can't. */
	override canCrop(shape: SiteBlockShape) {
		return cropsAsPicture(shape.props);
	}

	private rests = new WeakMap<object, number>();

	/**
	 * tldraw's crop, worked on the picture's box alone: what the block draws under its picture keeps
	 * its height. The height is read once a drag, from the block as it was when the drag began.
	 */
	override onCrop(shape: SiteBlockShape, info: TLCropInfo<SiteBlockShape>) {
		let rest = this.rests.get(info.initialShape);
		if (rest === undefined) this.rests.set(info.initialShape, (rest = restHeight(rootOf(shape))));
		const picture = pictureOf(shape, rest);
		const made = getCropBox(picture, { ...freeCrop(this.editor, info), uncroppedSize: uncropped(picture.props, info.crop) });
		if (!made) return;
		return { x: made.x, y: made.y, props: { w: made.props.w, h: made.props.h + rest, crop: cleanCrop(made.props.crop) } };
	}

	/** A quote's words can be chosen from, to clip some of them, and a clipping's chosen again; nothing about a block is typed into. */
	override canEdit(shape: SiteBlockShape) {
		return canClip(blockOf(shape.props)) || shape.props.kind === 'transcript';
	}

	/** A clipping is a picture of its page: it keeps the page's proportions. */
	override isAspectRatioLocked(shape: SiteBlockShape) {
		return isClipping(blockOf(shape.props));
	}

	/**
	 * Opens the block; the empty change tells tldraw it was handled, so no text box is made. A quote
	 * instead has its words opened for selecting (tldraw's editing, which this leaves it to start).
	 */
	override onDoubleClick(shape: SiteBlockShape) {
		if (this.canEdit(shape) && !this.editor.getIsReadonly()) return;
		// A transcript is opened on the table (its panel), not in another tab; read-only, there is nothing to open it for.
		if (shape.props.kind === 'transcript') return { id: shape.id, type: shape.type };
		openBlock(shape);
		return { id: shape.id, type: shape.type };
	}

	/** A corner's double-click fits the block to all it shows (`fitToContent`), rather than leaving it cropped. */
	override onDoubleClickCorner(shape: SiteBlockShape) {
		fitToContent(this.editor, shape);
		return { id: shape.id, type: shape.type };
	}

	/** An edge's double-click does the same; while the block is being cropped, it shows the whole picture again, as on tldraw's images. */
	override onDoubleClickEdge(shape: SiteBlockShape) {
		if (this.editor.getCroppingShapeId() === shape.id) {
			uncrop(this.editor, shape);
			return { id: shape.id, type: shape.type };
		}
		return this.onDoubleClickCorner(shape);
	}

	override getShapeName(shape: SiteBlockShape) {
		return shape.props.title;
	}

	override component(shape: SiteBlockShape) {
		return (
			<HTMLContainer style={{ width: shape.props.w, height: shape.props.h }}>
				{shape.props.kind === 'transcript' ? <TranscriptView shape={shape} /> : <BlockCardView shape={shape} />}
			</HTMLContainer>
		);
	}

	override getIndicatorPath(shape: SiteBlockShape) {
		const path = new Path2D();
		path.roundRect(0, 0, shape.props.w, shape.props.h, 4);
		return path;
	}
}

/** tldraw's image shape (a picture set down from this device), with crops that follow the pointer rather than the grid. */
export class TableImageShapeUtil extends ImageShapeUtil {
	override onCrop(shape: TLImageShape, info: TLCropInfo<TLImageShape>) {
		return getCropBox(shape, freeCrop(this.editor, info));
	}
}
