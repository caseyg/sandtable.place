import { useCallback, useMemo, useRef } from 'react';
import { attend, attending, bring, bringLast, cameraOf, setCamera } from './camera';
import type { TableCamera } from '$lib/table-camera';
import {
	AssetRecordType,
	defaultHandleExternalTextContent,
	ArrowShapeArrowheadEndStyle,
	ArrowShapeArrowheadStartStyle,
	DefaultColorStyle,
	DefaultFontStyle,
	GeoShapeGeoStyle,
	Tldraw,
	b64Vecs,
	computed,
	createShapeId,
	fitFrameToContent,
	getArrowBindings,
	getSnapshot,
	loadSnapshot,
	react,
	renderPlaintextFromRichText,
	startEditingShapeWithRichText,
	toRichText,
	type Editor,
	type TLArrowShape,
	type TLNoteShape,
	type TLAssetId,
	type TLEditorSnapshot,
	type TLShape,
	type TLBinding,
	type TLBindingUpdate,
	type TLShapePartial,
	type TLEventInfo,
	type TLGeoShapeGeoStyle,
	type TLImageShape,
	type TLTextShape,
	type TLShapeId,
	type TldrawOptions
} from 'tldraw';
import 'tldraw/tldraw.css';
import { linesOf, type LinkedJoin, type LinkLine } from '$lib/page-links';
import { linkPreview, LinkPreviewOverlayUtil } from './linkPreview';
import { CanvasCommands, canvasCommandOverrides, canvasCommandsOpen, setCanvasCommands } from './canvasCommands';
import { BLOCK_SHAPE, LINK_MARK, blockKey, linkBlock, linksOut, nextPlaced, placedKeys, placedTest, type Block, type LinkAs } from '$lib/tables';
import { linkedBlock, richerBlock } from '$lib/table-sources';
/** A selected thing as the page describes it: its id, kind, and title or first words. */
export interface SelectionItem { id: string; type: string; title?: string }
import type { LikeThing } from '$lib/table-feed';
import { TABLE_PICTURE_MAX_BYTES, TABLE_PICTURE_MAX_SIDE, TABLE_PICTURE_MAX_SIDE_TOUCH } from '$lib/table-picture';
import { drawTable } from './tablePicture';
import { LOOK_MAX_SIDE, type TableItem, type TableLayout, type TableLink, type TableLook, type TableMapCard, type TableMapLink, type TableNote, type TableOp, type TablePlace, type TableStroke } from '$lib/table-agent';
import type { ScreenBox } from '$lib/anchor-place';
import { AUTO_LAYOUT, autoLayoutOf, layoutOp, type LineChange, type LineStyle, type SelectionAction, type SelectionArrange } from '$lib/table-menus';
import { MIND_MAP, mindMapOf } from '$lib/table-mindmap';
import { arrange, clustersBy, labelIssues, routeArrows, usesArrows, type ArrangeResult, type Edge } from '$lib/table-arrange';
import { GRID, onGrid, arrowCrossings, columnLayout, columnsLayout, gridLayout, layoutIssues, rowLayout, tidyLayout, tidyGroups, type Box, type Placement } from '$lib/table-layout';
import { tagRef } from '$lib/tag-edits';
import { canClip, clippingOf, reclipped, isClipping } from '$lib/table-clipping';
import { quoteSize } from '$lib/table-pieces';
import { choosingIn, clipSource, installClipSelection, type ClipChoice } from './clipSelection';
import { SiteBlockShapeUtil, TableImageShapeUtil, unplacedAddresses, arrivalMeta, blockOf, blockProps, growShape, openBlock, picturesArriving, trimToPicture, uncrop, type SiteBlockShape } from './SiteBlockShapeUtil';
import { addMarkdownTree, addOutline, installTextBlocks, reveal, voiceCanvas, writeOver, type VoiceCanvas } from './textBlocks';
import { isTranscript, readTranscript, transcriptCanvas, watchTranscript, type TranscriptCanvas, type TranscriptView } from './transcriptBlocks';
import { quoteBlocks, type TranscriptLine } from '$lib/transcript';
import { installMindMap, setOutTreeOf } from './mindMap';
import { applySection, readSection, readTree, reorganizable } from './reorganize';
import type { ReorganizeLine, ReorganizeRequest } from '$lib/reorganize';
import { MindSproutOverlayUtil, sproutGrow } from './mindSprout';
import { MindDragOverlayUtil, mindDragVisibility } from './mindDrag';
import { VoiceSteerOverlayUtil, installVoiceFollow } from './voiceSteer';
import { dropOnto, dropTarget, installDropLinks, type DropLinkDeps } from './dropLinks';
import { homeArrows, installArrowHomes } from './arrowHomes';
import { tableChanged } from './tableChanges';
import { tableSync, type TableSyncOptions } from './tableSync';
import { followingOf, followPerson, setPeople, tablePoint, watchView } from './follow';
import { TableCursor } from './TableCursor';
import { setLiveStatus } from './liveStatus';
import { installBackgroundTap, type BackgroundTap } from './backgroundTap';
import type { LiveStatus } from '$lib/live-progress';
import type { Cursor, CursorView, TablePoint } from '$lib/cursors';
import { keepInlineFiles, noteKeptFiles, tableAssetStore, type AssetKeeper } from './tableAssets';
import { AreaDropOverlayUtil, installAreaStacks, selectedAreaLayout, setAreaLayout, stacks } from './areaStacks';
import type { AreaLayout } from '$lib/table-stack';
import { TableSelectionOverlayUtil, TableTextShapeUtil } from './TableTextShapeUtil';
import { isMarkdownFile, looksLikeMarkdown, plainOutline } from '$lib/markdown-tree';
import { cardBlock, linkCard, pastedLinks, pictureLink, plainLink } from '$lib/link-cards';
import { allBookmarks, bookmarkLines, firstBookmarks, bookmarkNodes, hasFolders, isBookmarkFile, mayBeBookmarkFile, readBookmarks, type Bookmark, type BookmarkFolder } from '$lib/bookmarks';
import { copyOutline, writeCopy } from './copyOutline';
import { markdownRich, richMarkdown, type RichDoc } from '$lib/voice-notes';

/** The tools the table's toolbar offers, by tldraw tool id. */
export type TableTool = 'select' | 'hand' | 'note' | 'text' | 'draw' | 'arrow' | 'eraser' | 'frame' | 'geo' | 'line' | 'highlight' | 'laser';

export interface TableState {
	tool: TableTool | string;
	/** The shape the geo tool draws next (`rectangle`, `ellipse`…). */
	geo?: string;
	/** The layout the table is kept in as things are added (a Layout menu value); unset when auto layout is off. */
	autoLayout?: string;
	/** Mind map mode: the keyboard builds and walks a tree, set out as an outline after each change. */
	mindMap: boolean;
	canUndo: boolean;
	canRedo: boolean;
	empty: boolean;
	/** The blocks on the table, by `placedKeys`, so the picker can show them as there already. */
	placed: string[];
	/** The block selected on its own, whose page's pieces the picker offers. */
	selected?: Block;
	/** Whether the selected blocks show their details (source line and kind tile); unset when none are selected. */
	details?: 'shown' | 'hidden' | 'mixed';
	/** Whether the selected quotes are drawn as clippings (their words as their page prints them); unset when no quote is selected. */
	clipping?: 'on' | 'off' | 'mixed';
	/** Words selected inside a quote, which can be clipped on their own, and where on the screen they are. */
	clip?: ClipChoice;
	/** Whether the one picture selected is being cropped; unset when what is selected can't be cropped. */
	crop?: 'off' | 'on';
	/** Whether that picture has a crop to take off. */
	cropped?: boolean;
	/** How the selected areas (or the one area holding everything selected) set out what they hold; unset when the selection speaks for no area. */
	area?: AreaLayout | 'mixed';
	/** How the selected lines are drawn (arrowheads, solid or dashed); unset unless lines alone are selected. */
	line?: LineStyle;
	/** Which grouping applies to what is selected: Group with two or more things, Ungroup with a group among them. */
	arrange?: SelectionArrange;
	/** Everything selected, briefly (id, kind, title or first words), for the chat to act on. */
	selection: SelectionItem[];
	/** Every block whose tags can be read and changed (`tagRef`), in reading order, with whether it is selected. */
	taggable: TaggableBlock[];
	/** Whose view the canvas is following (`./follow`), by their connection to the page's room. */
	following?: string;
	/** A transcript double-clicked open, to be read, searched and taken apart (`./transcriptBlocks`). */
	transcript?: string;
}

/** A block with tags somewhere: one of the site's posts, a Raindrop bookmark, something in Readwise. */
export interface TaggableBlock {
	/** Its id on the table, without `shape:`. */
	id: string;
	ref: string;
	title: string;
	selected: boolean;
	/** Whether its details show; tags are details. */
	details: boolean;
}

/** What the Svelte page drives the canvas with. */
export interface TableApi {
	/**
	 * Adds blocks with their top-left at a screen point, or around the middle of the view (or beside
	 * the block they were taken from, `near`), in a row or wrapped into `columns`. `sizes` gives a block
	 * its own size (a rendered page is as tall as its picture); `plain` sets them down with details hidden.
	 * `linkFrom` (ids of things on the table) draws a line to each new block from what it was found by:
	 * from the one thing, or from an area put around several. `linkAs` says how they are joined: a
	 * `piece` by a solid line (🔗 on it when the piece is a page linked to), something `alike` by a dashed one.
	 */
	/** `cards`: plain links among them then take their page's title, line and picture (`fillLinkCards`). */
	addBlocks(blocks: Block[], at?: { x: number; y: number }, options?: { columns?: number; select?: boolean; near?: Block; page?: boolean; sizes?: ({ w: number; h: number } | null | undefined)[]; plain?: boolean; linkFrom?: string[]; linkAs?: LinkAs; cards?: boolean }): string[];
	/** The pages on the table, by id and address: every block that is a whole page, not a piece taken from one. */
	pagesOnTable(): { id: string; url: string }[];
	/**
	 * Joins a block to others whose pages link with its own (`$lib/page-links`): an arrow from the page
	 * that links to the page linked to, with an arrowhead at both ends when each links to the other,
	 * and 🔗 on it. Pairs already joined by a line are left as they are. Answers the arrows' ids.
	 */
	joinLinked(id: string, joins: LinkedJoin[]): string[];
	/** Draws these lines as arrows, as `joinLinked` does: pairs already joined by a line, and blocks no longer there, are left out. Answers the arrows' ids. */
	joinLines(lines: LinkLine[]): string[];
	/** Of these lines, the ones that would be drawn now: both blocks still there and not joined yet. */
	newLines(lines: LinkLine[]): LinkLine[];
	/** Shows these lines faintly over the table, here only, until called again (empty takes them away). */
	previewLines(lines: LinkLine[]): void;
	/** What the chat assistant asks of the canvas (`TableOp`s the canvas itself handles); returns what it reports back. */
	perform(op: Exclude<TableOp, { op: 'add_from_search' | 'add_links' | 'add_pieces' | 'add_pdf_pages' | 'relink' | 'rename' | 'tag' }>): Promise<unknown>;
	/** What a voice note writes with: blocks whose words arrive as they are heard (`$lib/voice-session.svelte`). */
	voice: VoiceCanvas;
	/** What a voice note or a call writes one transcript block with (`./transcriptBlocks`). */
	transcript: TranscriptCanvas;
	/** Tells `listener` how a transcript reads, now and as it changes; undefined once it is gone. Returns how to stop. */
	watchTranscript(id: string, listener: (view: TranscriptView | undefined) => void): () => void;
	/** Passages of a transcript set down beside it as quotes, each joined to it by a line. Answers their ids. */
	pullQuotes(id: string, lines: TranscriptLine[]): string[];
	/** A summary (Markdown) of a transcript set down beside it as an outline, joined to it by an arrow. Answers the ids made. */
	addSummary(id: string, markdown: string): Promise<string[]>;
	/** Closes a transcript opened by double-click. */
	closeTranscript(): void;
	/** Opens or closes tldraw's own command palette on the canvas (`./canvasCommands`); answers whether it is open. */
	canvasCommands(open?: boolean): boolean;
	/** Keeps the table in step with everyone else changing it, until the function returned is called (`./tableSync`). */
	sync(options: TableSyncOptions): () => void;
	/** Says who else is on the table and what each sees (`./follow`), so their views can be followed. */
	setPeople(people: Record<string, Cursor>): void;
	/** Follows that person's view until the view here is moved by hand; null lets go. `TableState.following` says whose. */
	follow(id: string | null): void;
	/** Tells `listener` what this canvas sees, now and at each change, for the others to follow. */
	watchView(listener: (view: CursorView) => void): () => void;
	/** Where a point in the window falls on the table, in page space; null off the canvas (`./follow`). */
	tablePoint(x: number, y: number): TablePoint | null;
	/** Takes up a tool; `geo` is the shape the geo tool draws. */
	setTool(tool: TableTool, geo?: string): void;
	/**
	 * Sets down an empty text or sticky note at a point in the window (the quick-add ring's tap) and
	 * opens it for writing. A text starts where the point is; a note is centred on it.
	 */
	write(kind: 'text' | 'note', at: { x: number; y: number }): void;
	/**
	 * The next node after a thing on the table (a selected link's 📝 or 🟨): an empty text or sticky
	 * note set down just right of it, where there is room, joined to it by a line, and opened for
	 * writing. In mind map mode a text is its child, as a tap on its "+" makes one.
	 */
	writeNext(kind: 'text' | 'note', from: string): void;
	/** Sets pictures or videos from this device down in the middle of the view. */
	addMedia(files: File[]): Promise<void>;
	/** Sets Markdown down as a tree of text blocks (`addMarkdownTree`), at a place on the page or where there is room. Resolves with the blocks' ids. */
	addMarkdown(markdown: string, at?: { x: number; y: number }): Promise<string[]>;
	/**
	 * Auto layout: keeps the whole table in this layout (a Layout menu value), laying it out again
	 * each time something is added; null turns it off. Saved with the table, in its document's meta.
	 */
	setAutoLayout(layout: string | null): void;
	/**
	 * Mind map mode (`$lib/table-mindmap`, `./mindMap`): while on, the keyboard builds and walks a tree
	 * of text blocks and arrows. Saved with the table, in its document's meta.
	 */
	setMindMap(on: boolean): void;
	/** Shows or hides the selected blocks' details, for everyone who sees the table. */
	setDetails(shown: boolean): void;
	/** Draws the selected quotes as clippings, or as plain text again, for everyone who sees the table. */
	setClipping(on: boolean): void;
	/** Sets the words selected inside a quote (`TableState.clip`) down beside it as a clipping of their own, joined to it by an arrow. */
	clipSelection(): string[];
	/** Says which words are chosen in the quote or clipping opened for choosing (`TableState.clip.words`), as its chooser's handles are moved. */
	chooseClipWords(words: string): void;
	/** Starts or ends cropping the one picture selected, with tldraw's crop tool (`select.crop`). */
	setCrop(on: boolean): void;
	/** Shows the selected picture whole again. */
	resetCrop(): void;
	/** Sets how the selected areas set out what they hold: freeform, or stacked in a row or a column (`./areaStacks`). */
	setAreaLayout(layout: AreaLayout): void;
	/** Sets the selected lines' arrowheads, or how they are drawn (solid, dashed, dotted). */
	setLine(change: LineChange): void;
	/**
	 * Does one of the things that can be done to any selection: a copy beside it (selected in its
	 * place), removing it, putting it in front of or behind the rest, grouping or ungrouping it, or
	 * copying it as an outline in Markdown (`./copyOutline`).
	 */
	selectionAction(action: SelectionAction): void;
	/** The selected part of a mind map (with what hangs from it) as notes and lines, to be reorganized; null with fewer than two notes or too many (`./reorganize`). */
	readSection(options?: { all?: boolean }): ReorganizeRequest | null;
	/** The tree that hangs from one note, read the same way: a part of a whole table reorganized in parts. */
	readTree(id: string): ReorganizeRequest | null;
	/** A place in the table's history to go back to: what a reorganize shown for review is undone to. */
	mark(name: string): string;
	/** Takes back everything since that place (and nothing before it), as one undo would. */
	revertTo(mark: string): void;
	/** A model's outline of that part applied as one change to undo; answers the headings made, or null when the part changed meanwhile. */
	applySection(request: ReorganizeRequest, lines: ReorganizeLine[], options?: { mark?: boolean }): string[] | null;
	/**
	 * Everything selected, to find the like of: blocks as they are, stickies, text boxes, shapes and
	 * areas by their words, pictures set down from this device by their address.
	 */
	selectedThings(): LikeThing[];
	/** The ids of the same things, in the same order: what blocks added as like them are linked from. */
	selectedIds(): string[];
	/** Clears the selection. */
	deselect(): void;
	/** Every block on the page, as it is. */
	blocks(): Block[];
	/** Marks the blocks at these addresses as in none of the viewer's places (`$lib/table-send`); an empty set marks none. Only this canvas sees it. */
	markUnplaced(addresses: Set<string>): void;
	/**
	 * Says which picture blocks are waiting for pictures being made (a PDF's pages as they are drawn):
	 * they are drawn as empty pages that shimmer until `setPicture` or `arriving(ids, false)`.
	 */
	arriving(ids: string[], on: boolean): void;
	/**
	 * Gives a picture block its picture once made. With the picture's `size`, the block keeps its
	 * width and takes the picture's proportions, moving what is under it down if it grows.
	 */
	setPicture(id: string, image: string, size?: { w: number; h: number }, ease?: boolean): void;
	/** Draws a place at a picture's proportions before the picture is here, easing to them. */
	resizePlace(id: string, size: { w: number; h: number }): void;
	/** Takes away places whose pictures never came (the drawing was stopped, or failed); an area left larger than what it still holds is fitted to it. */
	dropPlaces(ids: string[]): void;
	/**
	 * Goes to a block that is on the table already: selects it and brings it to the middle of the
	 * view, zooming only as far as it takes to see it whole. On the table more than once, it is the
	 * nearest to the middle of the view, or the next one when one of them is selected (`nextPlaced`).
	 * False when it isn't on the table.
	 */
	goToBlock(block: Block): boolean;
	undo(): void;
	redo(): void;
	zoomToFit(): void;
	/** What the view does while the chat or a voice note works on the table (`TableCamera`); it follows unless told. */
	setCamera(camera: TableCamera): void;
	/** Selects one thing on the table and goes to it, whatever the camera is set to: the person asked to see it. */
	goTo(id: string): void;
	/** The canvas's document, as saved. While an old version is shown, the document it stands in for. */
	document(): unknown;
	/**
	 * History: shows an old version of the canvas in place of the table, to be looked at and not
	 * changed, and nothing of it is saved. `null` puts the table back as it was.
	 */
	showVersion(document: unknown | null): void;
	/** Makes a version the table: it takes the canvas's place, and is saved as any change is. */
	adoptVersion(document: unknown): void;
	/** The whole table as a PNG, as it looks now; null when nothing is on it. */
	picture(): Promise<Blob | null>;
	subscribe(listener: (state: TableState) => void): () => void;
	/**
	 * Where the selection is in the window, as the view moves and it changes; null with nothing
	 * selected and while it is being dragged, resized, turned or cropped. Apart from `subscribe`,
	 * so that panning doesn't redo the whole state.
	 */
	subscribeSelectionBox(listener: (box: ScreenBox | null) => void): () => void;
	/** Shows how far a block live mode set down has got, over its top edge (`./liveStatus`); null takes the line away. Only this canvas sees it. */
	setLiveStatus(id: string, status: LiveStatus | null): void;
	/**
	 * Gives a block live mode set down what its source has filled in since (its title, picture, words),
	 * if it still reads as `was`: one changed meanwhile, by hand or by someone else, keeps theirs. Kept
	 * out of undo, as a pasted link's title is. Answers whether it was changed.
	 */
	fillBlock(id: string, block: Block, was: Block): boolean;
}

/** Canvases showing an old version (`TableApi.showVersion`): the table each stands in for, and whether it could be changed. */
const versionViews = new WeakMap<Editor, { live: unknown; readonly: boolean }>();

export interface TableEditorProps {
	/** A saved document (`{ store, schema }`), or null for a new table. */
	document: unknown;
	editable: boolean;
	/** Framed in a post: scrolling passes to the page, and dragging pans. */
	embedded?: boolean;
	licenseKey?: string;
	/** Called with the document after each change a person makes. */
	/** Lets files set down on the table be kept on the site (the owner's); without it they stay inside the table. */
	keeper?: AssetKeeper;
	/** Told at each change the person makes; `document` reads the canvas as it then is, when it is wanted (to save it). */
	onChange?: (document: () => unknown) => void;
	onReady?: (api: TableApi) => void;
	/** Whether tldraw itself found the licence wanting on this host, so it will hide the canvas after a few seconds. */
	onLicense?: (unlicensed: boolean) => void;
	/** A finger was held on an editable canvas: where, in the viewport. A right-click reaches the page by itself. */
	onMenu?: (point: { x: number; y: number }) => void;
	/** A tap on the bare table with nothing selected (`./backgroundTap`): where, in the window; null closes what it opened. */
	onTap?: (tap: BackgroundTap) => void;
}

const shapeUtils = [SiteBlockShapeUtil, TableTextShapeUtil, TableImageShapeUtil];
const overlayUtils = [TableSelectionOverlayUtil, AreaDropOverlayUtil, VoiceSteerOverlayUtil, LinkPreviewOverlayUtil, MindSproutOverlayUtil, MindDragOverlayUtil];
/** The dot grid's spacing; blocks snap to it, and are set out a grid step apart. */
export { GRID };
const GAP = GRID;

/**
 * Where a block added without a drop point goes: the middle of the view, or just right of the block
 * it was taken from, or the nearest free place around there, so it isn't set down on top of another.
 */
function openSpot(editor: Editor, size: { w: number; h: number }, near?: Block | TLShapeId, ignore: TLShapeId[] = []): { x: number; y: number } {
	const viewport = editor.getViewportPageBounds();
	const key = near && typeof near !== 'string' && blockKey(near);
	const source = typeof near === 'string' ? editor.getShape(near) : key ? editor.getCurrentPageShapes().find((shape) => editor.isShapeOfType(shape, BLOCK_SHAPE) && blockKey((shape as SiteBlockShape).props) === key) : undefined;
	const beside = source && editor.getShapePageBounds(source);
	const start = beside ? { x: onGrid(beside.maxX + GAP), y: onGrid(beside.minY) } : { x: onGrid(viewport.center.x - size.w / 2), y: onGrid(viewport.center.y - size.h / 2) };
	const taken = editor.getCurrentPageShapes().filter((shape) => !ignore.includes(shape.id)).map((shape) => editor.getShapePageBounds(shape)).filter((bounds) => bounds !== undefined);
	const free = (x: number, y: number) => !taken.some((b) => x < b.maxX + GAP && x + size.w + GAP > b.minX && y < b.maxY + GAP && y + size.h + GAP > b.minY);
	const step = GRID * 2;
	for (let ring = 0; ring <= 20; ring++) {
		for (let dx = -ring; dx <= ring; dx++) {
			for (let dy = -ring; dy <= ring; dy++) {
				if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
				const x = start.x + dx * step;
				const y = start.y + dy * step;
				if (free(x, y)) return { x, y };
			}
		}
	}
	return start;
}

const selectedBlocks = (editor: Editor) => editor.getSelectedShapes().filter((shape) => editor.isShapeOfType(shape, BLOCK_SHAPE)) as SiteBlockShape[];

/**
 * What a block's props say of it, worked out once: a block's props are replaced when it changes,
 * never changed, so on a large table only the blocks that changed are read again.
 */
const blockFacts = new WeakMap<SiteBlockShape['props'], { keys: string[]; ref: string | undefined; title: string }>();
function factsOf(props: SiteBlockShape['props']) {
	let facts = blockFacts.get(props);
	if (!facts) {
		const block = blockOf(props);
		facts = { keys: placedKeys(block), ref: tagRef(block) ?? undefined, title: (props.kind === 'quote' && props.excerpt ? props.excerpt : props.title).slice(0, 120) };
		blockFacts.set(props, facts);
	}
	return facts;
}

function taggableBlocks(editor: Editor): TaggableBlock[] {
	const selected = new Set<string>(editor.getSelectedShapeIds());
	const blocks: TaggableBlock[] = [];
	for (const shape of editor.getCurrentPageShapesSorted()) {
		if (!editor.isShapeOfType(shape, BLOCK_SHAPE)) continue;
		const props = (shape as SiteBlockShape).props;
		const { ref, title } = factsOf(props);
		if (ref) blocks.push({ id: shape.id.replace(/^shape:/, ''), ref, title, selected: selected.has(shape.id), details: !props.hideMeta });
	}
	return blocks;
}

const sameStrings = (a: string[], b: string[]) => a.length === b.length && a.every((value, at) => value === b[at]);
const sameTaggable = (a: TaggableBlock[], b: TaggableBlock[]) =>
	a.length === b.length && a.every((one, at) => { const other = b[at]; return one.id === other.id && one.ref === other.ref && one.title === other.title && one.selected === other.selected && one.details === other.details; });

function clippingState(blocks: SiteBlockShape[]): TableState['clipping'] {
	const quotes = blocks.filter((shape) => canClip(blockOf(shape.props)));
	if (!quotes.length) return undefined;
	const clipped = quotes.filter((shape) => shape.props.form === 'clip').length;
	return clipped === quotes.length ? 'on' : clipped === 0 ? 'off' : 'mixed';
}

/**
 * tldraw's own menu is left out: the table has the site's. tldraw wraps the canvas in its menu to hear
 * a right-click or a long press, so without it the canvas is drawn bare, a right-click reaches the page
 * as any other does, and a long press is heard here (`installLongPressMenu`). The others' pointers are
 * tldraw's collaborator cursors, in the site's look (`./TableCursor`). tldraw's command palette goes with
 * its hidden interface, so the table puts it back in front of the canvas (`./canvasCommands`).
 */
const components = { ContextMenu: null, CollaboratorCursor: TableCursor, InFrontOfTheCanvas: CanvasCommands };

/**
 * A finger held still on the canvas asks for the menu, as a right-click does: a phone sends no
 * right-click of its own (iOS), or sends one tldraw's handling of the touch may swallow. tldraw times
 * the press and drops it for a drag or a pinch. By the time it is told here the press has begun moving
 * what was under it, or is waiting on the bare canvas; either is called off, so the finger doesn't drag
 * things about under the open menu. Whatever was pressed is selected by then.
 *
 * Not while a block's words are being chosen: the second tap of the double-tap that opens them is held
 * long enough to count, and the menu would take the place of the chooser.
 */
function installLongPressMenu(editor: Editor, open: (point: { x: number; y: number }) => void) {
	const heard = (info: TLEventInfo) => {
		if (info.type !== 'pointer' || info.name !== 'long_press') return;
		if (!editor.getInstanceState().isCoarsePointer || editor.getIsReadonly()) return;
		if (!editor.isInAny('select.translating', 'select.pointing_canvas')) return;
		const editing = editor.getEditingShape();
		if (editing && editor.isShapeOfType(editing, BLOCK_SHAPE)) return;
		editor.cancel();
		// `point` is in the page's viewport, as a right-click's is.
		open({ x: info.point.x, y: info.point.y });
	};
	editor.on('event', heard);
	return () => { editor.off('event', heard); };
}


/** The words being selected on each canvas (`installClipSelection`), started with it and stopped as it goes. */
const clipChoices = new WeakMap<Editor, ReturnType<typeof installClipSelection>>();

/** The one thing selected, when it is a picture that can be cropped here. */
function croppable(editor: Editor): TLShape | undefined {
	const only = editor.getOnlySelectedShape();
	return only && !editor.getIsReadonly() && editor.canCropShape(only) ? only : undefined;
}

function detailsOf(blocks: SiteBlockShape[]): TableState['details'] {
	if (!blocks.length) return undefined;
	const hidden = blocks.filter((shape) => shape.props.hideMeta).length;
	return hidden === 0 ? 'shown' : hidden === blocks.length ? 'hidden' : 'mixed';
}

/** Whatever a shape lies on is moved down (and on down its column), not covered. */
function pushAside(editor: Editor, id: TLShapeId) {
	const moves = tidyLayout(boxesOf(editor, shapesFor(editor, undefined).filter(SOLID)), GAP, short(id));
	if (moves.length) place(editor, moves);
}

/** What becomes of things dropped on a block (`./dropLinks`): an area of it, or in mind map mode an arrow from a sticky. */
const dropLinks: DropLinkDeps = {
	connect: (editor, from, to) => void connect(editor, [{ from: short(from), to: short(to) }]),
	glide: (editor, from) => { landing?.(); landing = glide(editor, from); },
	// Mind map mode sets the tree the note is in out again, with what was dropped in it.
	layOut: (editor, target) => mindMapOf(editor.getDocumentSettings().meta) && setOutTreeOf(editor, target, layOutTree),
	joins: (editor) => mindMapOf(editor.getDocumentSettings().meta)
};

function apiFor(editor: Editor): TableApi {
	/** Who else is on the table, as last told, for after sync has cleared them (`sync`). */
	let people: Record<string, Cursor> = {};
	const api: TableApi = {
		addBlocks(blocks, at, { columns = blocks.length, select = true, near, page = false, sizes, plain = false, linkFrom, linkAs, cards = false } = {}) {
			if (!blocks.length) return [];
			const dropped = at && (page ? at : editor.screenToPage(at));
			const sized = (block: Block, index: number) => ({ ...blockProps(block), ...(sizes?.[index] ? { w: Math.max(40, Math.round(sizes[index]!.w)), h: Math.max(40, Math.round(sizes[index]!.h)) } : {}), ...(plain ? { hideMeta: true } : {}) });
			editor.markHistoryStoppingPoint('add blocks');
			// What the new blocks are linked from is settled first (several things get their area), so they are set down clear of it.
			const anchor = linkFrom?.length ? linkAnchor(editor, linkFrom) : undefined;
			// Blocks let go over a block make an area of it (or join a sticky, in mind map mode), as things dragged onto one do.
			const onto = dropped && !anchor && !editor.getIsReadonly() ? dropTarget(editor, dropped, [], dropLinks)?.id : undefined;
			const origin = dropped ? { x: onGrid(dropped.x), y: onGrid(dropped.y) } : openSpot(editor, sized(blocks[0], 0), anchor ?? near);
			const ids: TLShapeId[] = [];
			let x = origin.x;
			let y = origin.y;
			let rowHeight = 0;
			editor.run(() => {
				blocks.forEach((block, index) => {
					if (index && index % columns === 0) {
						x = origin.x;
						y += rowHeight + GAP;
						rowHeight = 0;
					}
					const id = createShapeId();
					const props = sized(block, index);
					editor.createShape<SiteBlockShape>({ id, type: BLOCK_SHAPE, x, y, props, meta: arrivalMeta(block, !!sizes?.[index]) });
					ids.push(id);
					x += props.w + GAP;
					rowHeight = Math.max(rowHeight, props.h);
				});
				if (anchor) connect(editor, ids.map((id, index) => ({ from: short(anchor), to: short(id), ...(linkAs === 'alike' ? { dash: 'dashed' as const } : linkAs === 'piece' && linksOut(blocks[index]) ? { label: LINK_MARK } : {}) })));
			});
			if (onto) dropOnto(editor, ids, onto, dropLinks);
			if (select) editor.select(...ids);
			editor.setCurrentTool('select');
			// A block set down out of sight is brought into view.
			const added = editor.getShapePageBounds(ids[0]);
			if (!attending(editor) && (!at || page) && added && !editor.getViewportPageBounds().contains(added)) editor.centerOnPoint(added.center, { animation: { duration: 220 } });
			if (cards) void fillLinkCards(editor, ids);
			return ids;
		},
		pagesOnTable() {
			return editor.getCurrentPageShapes().filter((shape): shape is SiteBlockShape => shape.type === BLOCK_SHAPE)
				.filter((shape) => linksOut(shape.props as Pick<Block, 'kind'>) && /^https?:\/\//i.test(shape.props.url))
				.map((shape) => ({ id: short(shape.id), url: shape.props.url }));
		},
		joinLinked(id, joins) {
			return api.joinLines(linesOf(short(id), joins));
		},
		newLines(lines) {
			return lines.filter((line) => {
				const from = shapeOf(editor, line.from), to = shapeOf(editor, line.to);
				return !!from && !!to && from.id !== to.id && !joinedTo(editor, from.id).has(to.id);
			});
		},
		joinLines(lines) {
			const fresh = api.newLines(lines);
			linkPreview(editor).set([]);
			if (!fresh.length) return [];
			editor.markHistoryStoppingPoint('join linked pages');
			return connect(editor, fresh.map((line) => ({ from: short(line.from), to: short(line.to), arrow: true, both_ends: line.both, label: LINK_MARK }))).added;
		},
		previewLines(lines) {
			linkPreview(editor).set(lines.length ? api.newLines(lines) : []);
		},
		perform(op) {
			// Reading moves nothing; a selection sees to the view itself.
			if (op.op === 'read' || op.op === 'look' || op.op === 'select') return performOp(editor, op, this);
			return attend(editor, 'zoom' in op && op.zoom === false, () => performOp(editor, op, this));
		},
		// Connecting, tldraw's sync clears every presence record, the others' cursors among them: they are put back.
		sync: (options) => tableSync(editor, { ...options, onstatus: (status) => { options.onstatus?.(status); if (status === 'live') setPeople(editor, people); } }),
		setPeople: (next) => setPeople(editor, (people = next)),
		follow: (id) => followPerson(editor, id),
		watchView: (listener) => watchView(editor, listener),
		tablePoint: (x, y) => tablePoint(editor, x, y),
		voice: voiceCanvas(editor, { openSpot, pushAside, layOutTree, join: (editor, links) => void connect(editor, links), perform: (op, quiet) => (quiet ? quietly(() => api.perform(op)) : api.perform(op)) }),
		transcript: transcriptCanvas(editor, { openSpot }),
		watchTranscript: (id, listener) => watchTranscript(editor, id, listener),
		pullQuotes(id, lines) {
			const view = readTranscript(editor, id);
			if (!view || !lines.length) return [];
			const blocks = quoteBlocks({ title: view.title, url: `${view.url}#item=${encodeURIComponent(view.id)}` }, lines);
			return api.addBlocks(blocks, undefined, { columns: 1, near: undefined, linkFrom: [view.id], linkAs: 'piece', select: false }).map(short);
		},
		async addSummary(id, markdown) {
			const box = editor.getShapePageBounds(`shape:${id.replace(/^shape:/, '')}` as TLShapeId);
			if (!box || !markdown.trim()) return [];
			// Set down clear of what already stands beside it (quotes pulled out of it), level with its top.
			const right = editor.getCurrentPageShapes().map((shape) => editor.getShapePageBounds(shape)).filter((other) => !!other && other.minX >= box.minX && other.maxY > box.minY && other.minY < box.maxY).reduce((most, other) => Math.max(most, other!.maxX), box.maxX);
			const made = await api.addMarkdown(markdown, { x: right + GAP * 4, y: box.minY });
			if (made[0]) await api.perform({ op: 'connect', links: [{ from: id.replace(/^shape:/, ''), to: made[0] }] });
			return made;
		},
		closeTranscript() {
			if (isTranscript(editor, editor.getEditingShapeId())) editor.setEditingShape(null);
		},
		canvasCommands(open) {
			if (open !== undefined) setCanvasCommands(editor, open);
			return canvasCommandsOpen(editor);
		},
		write(kind, at) {
			if (editor.getIsReadonly()) return;
			const point = editor.screenToPage(at);
			editor.markHistoryStoppingPoint(`add ${kind}`);
			const id = createShapeId();
			if (kind === 'note') {
				// tldraw's note is 200 square; the tap is its middle, on the grid as everything else is.
				editor.createShape({ id, type: 'note', x: onGrid(point.x - 100), y: onGrid(point.y - 100), props: { richText: toRichText('') } });
			} else {
				// The line's middle is at the tap, as tldraw's text tool sets one down.
				editor.createShape({ id, type: 'text', x: point.x, y: point.y - 16, props: { richText: toRichText(''), autoSize: true } });
			}
			editor.select(id);
			const shape = editor.getShape(id);
			if (shape && editor.canEditShape(shape)) startEditingShapeWithRichText(editor, id);
		},
		writeNext(kind, from) {
			if (editor.getIsReadonly()) return;
			const source = shapeOf(editor, from);
			if (!source) return;
			if (kind === 'text' && sproutGrow(editor, source.id)) return;
			editor.markHistoryStoppingPoint(`add next ${kind}`);
			const id = createShapeId();
			const size = kind === 'note' ? { w: 200, h: 200 } : { w: 200, h: 40 };
			// Just right of it, a little further than blocks set side by side so the line between shows, or the nearest free place around there.
			const spot = openSpot(editor, { w: size.w + GAP * 2, h: size.h }, source.id);
			const level = { x: spot.x + GAP * 2, y: spot.y };
			editor.run(() => {
				if (kind === 'note') editor.createShape({ id, type: 'note', x: level.x, y: level.y, props: { richText: toRichText('') } });
				else editor.createShape({ id, type: 'text', x: level.x, y: level.y, props: { richText: toRichText(''), autoSize: true } });
				connect(editor, [{ from: short(source.id), to: short(id) }]);
			});
			// Left empty, it goes when its edit ends (tldraw removes an empty text; a sticky note goes the same way), its line with it, and what it followed is selected again.
			const line = editor.getBindingsToShape(id, 'arrow').map((binding) => binding.fromId);
			const off = editor.sideEffects.registerAfterChangeHandler('instance_page_state', (prev, next) => {
				if (prev.editingShapeId !== id || next.editingShapeId === id) return;
				off();
				setTimeout(() => {
					const left = editor.getShape(id);
					const blank = left?.type === 'note' && !renderPlaintextFromRichText(editor, (left as TLNoteShape).props.richText).trim();
					if (left && !blank) return;
					editor.run(() => editor.deleteShapes([...(blank ? [id] : []), ...line.filter((arrow) => editor.getShape(arrow))]));
					if (!editor.getSelectedShapeIds().length && editor.getShape(source.id)) editor.select(source.id);
				}, 0);
			});
			editor.select(id);
			const shape = editor.getShape(id);
			const made = editor.getShapePageBounds(id);
			if (made && !editor.getViewportPageBounds().contains(made)) editor.centerOnPoint(made.center, { animation: { duration: 220 } });
			if (shape && editor.canEditShape(shape)) startEditingShapeWithRichText(editor, id);
		},
		setTool(tool, geo) {
			if (tool === 'geo' && geo) editor.setStyleForNextShapes(GeoShapeGeoStyle, geo as TLGeoShapeGeoStyle);
			editor.setCurrentTool(tool);
		},
		addMarkdown(markdown, at) {
			return addMarkdownTree(editor, { openSpot, perform: (op) => api.perform(op) }, markdown, at);
		},
		async addMedia(files) {
			if (!files.length) return;
			editor.markHistoryStoppingPoint('add media');
			await editor.putExternalContent({ type: 'files', files, point: editor.getViewportPageBounds().center });
			editor.setCurrentTool('select');
		},
		setDetails(shown) {
			const blocks = selectedBlocks(editor).filter((shape) => shape.props.hideMeta === shown);
			if (!blocks.length) return;
			editor.markHistoryStoppingPoint('toggle details');
			editor.updateShapes(blocks.map((shape) => ({ id: shape.id, type: BLOCK_SHAPE, props: { hideMeta: !shown } })));
		},
		setClipping(on) {
			const quotes = selectedBlocks(editor).filter((shape) => canClip(blockOf(shape.props)) && (shape.props.form === 'clip') !== on);
			if (!quotes.length) return;
			editor.markHistoryStoppingPoint('toggle clipping');
			// A clipping takes its picture's shape as it arrives; plain again, a quote is the size its words need.
			editor.updateShapes(quotes.map((shape) => (on ? { id: shape.id, type: BLOCK_SHAPE, props: { form: 'clip' }, meta: { ...shape.meta, fitClip: true } } : { id: shape.id, type: BLOCK_SHAPE, props: { form: '', ...quoteSize(shape.props.excerpt) }, meta: { ...shape.meta, fitClip: false } })));
		},
		clipSelection() {
			const choice = clipChoices.get(editor)?.choice();
			const from = choosingIn(editor);
			const source = clipSource(editor, from);
			if (!choice || !from || !source) return [];
			editor.getContainer().ownerDocument.getSelection()?.removeAllRanges();
			editor.setEditingShape(null);
			// A clipping's own words chosen again: the same block, photographed at the new words.
			if (editor.isShapeOfType<SiteBlockShape>(from, BLOCK_SHAPE) && from.props.form === 'clip') {
				if (choice.text === from.props.excerpt) return [short(from.id)];
				editor.markHistoryStoppingPoint('change clipping');
				editor.updateShape<SiteBlockShape>({ id: from.id, type: BLOCK_SHAPE, props: reclipped({ url: from.props.url, excerpt: from.props.excerpt }, choice.text), meta: { ...from.meta, fitClip: true } });
				return [short(from.id)];
			}
			return api.addBlocks([clippingOf(source.block, choice.text)], undefined, { linkFrom: [short(from.id)] });
		},
		chooseClipWords(words) {
			clipChoices.get(editor)?.choose(words);
		},
		setCrop(on) {
			if (!on) {
				if (!editor.isIn('select.crop')) return;
				editor.setCroppingShape(null);
				editor.setCurrentTool('select.idle');
				return;
			}
			const only = croppable(editor);
			if (!only || editor.isIn('select.crop')) return;
			// One undo takes back the trim and the crop together.
			editor.markHistoryStoppingPoint('crop picture');
			if (editor.isShapeOfType<SiteBlockShape>(only, BLOCK_SHAPE)) trimToPicture(editor, only);
			editor.setCurrentTool('select.crop.idle');
			editor.focus();
		},
		setLine(change) {
			const lines = editor.getSelectedShapes().filter((shape): shape is TLArrowShape => shape.type === 'arrow');
			if (!lines.length) return;
			editor.markHistoryStoppingPoint('line style');
			// Solid is the table's own hand-drawn stroke, as every line is drawn unless it is dashed or dotted.
			const props = 'dash' in change
				? { dash: change.dash === 'solid' ? ('draw' as const) : change.dash }
				: { arrowheadStart: change.heads === 'start' || change.heads === 'both' ? ('arrow' as const) : ('none' as const), arrowheadEnd: change.heads === 'end' || change.heads === 'both' ? ('arrow' as const) : ('none' as const) };
			editor.updateShapes(lines.map((line) => ({ id: line.id, type: 'arrow' as const, props })));
		},
		readSection: (options) => readSection(editor, options),
		readTree: (id) => readTree(editor, id),
		mark: (name) => editor.markHistoryStoppingPoint(name),
		revertTo(mark) {
			// What is still gliding lands first, so going back finds it where it was going.
			landing?.();
			editor.bailToMark(mark);
		},
		applySection: (request, lines, options) => applySection(editor, request, lines, {
			tie: (editor, from, to) => void connect(editor, [{ from: short(from), to: short(to) }]),
			setOut: (editor, id) => void setOutTreeOf(editor, id, layOutTree),
			settle: () => landing?.()
		}, options),
		selectionAction(action) {
			const ids = editor.getSelectedShapeIds();
			if (!ids.length) return;
			if (action === 'markdown') return void copyOutline(editor).catch((error) => console.error('Outline not copied:', error));
			// Each is tldraw's own, as its menus and keys do them; a crop in progress is ended first.
			if (editor.isIn('select.crop')) api.setCrop(false);
			editor.markHistoryStoppingPoint(`${action} selection`);
			if (action === 'delete') editor.deleteShapes(ids);
			else if (action === 'front') editor.bringToFront(ids);
			else if (action === 'back') editor.sendToBack(ids);
			else if (action === 'group') {
				if (ids.length > 1) editor.groupShapes(ids);
			} else if (action === 'ungroup') editor.ungroupShapes(ids);
			else {
				// The copy lands beside what it copies, a grid step away, and takes the selection.
				const bounds = editor.getSelectionPageBounds();
				editor.duplicateShapes(ids, { x: (bounds?.width ?? 0) + GAP, y: 0 });
				// A sticky note's copy is there to say something else: it opens with its words selected.
				const made = editor.getOnlySelectedShape();
				if (made?.type === 'note' && !ids.includes(made.id)) writeOver(editor, made.id);
			}
		},
		resetCrop() {
			const only = croppable(editor);
			if (!only) return;
			editor.markHistoryStoppingPoint('reset crop');
			uncrop(editor, only);
		},
		setAreaLayout: (layout) => setAreaLayout(editor, layout),
		setAutoLayout(layout) {
			const { [AUTO_LAYOUT]: _was, ...meta } = editor.getDocumentSettings().meta;
			editor.updateDocumentSettings({ meta: layout ? { ...meta, [AUTO_LAYOUT]: layout } : meta });
		},
		setMindMap(on) {
			const { [MIND_MAP]: _was, ...meta } = editor.getDocumentSettings().meta;
			editor.updateDocumentSettings({ meta: on ? { ...meta, [MIND_MAP]: true } : meta });
			// The keys are the canvas's from here on, not the button's that was pressed.
			if (on) { editor.setCurrentTool('select'); editor.focus(); }
		},
		selectedThings: () => editor.getSelectedShapes().flatMap((shape) => likeThing(editor, shape) ?? []),
		selectedIds: () => editor.getSelectedShapes().filter((shape) => likeThing(editor, shape)).map((shape) => short(shape.id)),
		arriving(ids, on) {
			picturesArriving.update((waiting) => {
				const next = new Set(waiting);
				for (const id of ids) on ? next.add(short(id)) : next.delete(short(id));
				return next;
			});
		},
		setPicture(id, image, size, ease = false) {
			const shape = shapeOf(editor, id);
			if (shape && editor.isShapeOfType<SiteBlockShape>(shape, BLOCK_SHAPE)) {
				// No stopping point: the picture belongs to the step that set its block down, so one undo takes both.
				const h = size && size.w > 0 ? Math.max(40, Math.round((shape.props.w * size.h) / size.w)) : shape.props.h;
				if (ease) {
					editor.updateShape<SiteBlockShape>({ id: shape.id, type: BLOCK_SHAPE, props: { image } });
					easeHeight(editor, shape.id, h);
				} else
					editor.run(() => {
						editor.updateShape<SiteBlockShape>({ id: shape.id, type: BLOCK_SHAPE, props: { image, ...(h < shape.props.h ? { h } : {}) } });
						if (h > shape.props.h + 1) growShape(editor, shape.id, h - shape.props.h);
					});
			}
			api.arriving([id], false);
		},
		resizePlace(id, size) {
			const shape = shapeOf(editor, id);
			if (!shape || !editor.isShapeOfType<SiteBlockShape>(shape, BLOCK_SHAPE) || shape.props.image || size.w <= 0) return;
			easeHeight(editor, shape.id, Math.max(40, Math.round((shape.props.w * size.h) / size.w)));
		},
		setLiveStatus: (id, status) => setLiveStatus(id, status),
		fillBlock(id, block, was) {
			const shape = shapeOf(editor, id);
			if (!shape || !editor.isShapeOfType<SiteBlockShape>(shape, BLOCK_SHAPE)) return false;
			const now = blockOf(shape.props);
			const same = (a: Block, b: Block) => a.url === b.url && a.title === b.title && (a.meta ?? '') === (b.meta ?? '') && (a.excerpt ?? '') === (b.excerpt ?? '') && (a.image ?? '') === (b.image ?? '');
			if (!same(now, was) || same(now, block)) return false;
			editor.run(() => editor.updateShape<SiteBlockShape>({
				id: shape.id, type: BLOCK_SHAPE, props: { kind: block.kind, url: block.url, title: block.title, meta: block.meta ?? '', excerpt: block.excerpt ?? '', image: block.image ?? '' }, meta: { ...shape.meta, fit: true }
			}), { history: 'ignore' });
			return true;
		},
		dropPlaces(ids) {
			const shapes = ids.map((id) => shapeOf(editor, id)).filter((shape): shape is TLShape => !!shape);
			api.arriving(ids, false);
			if (!shapes.length) return;
			const areas = [...new Set(shapes.map((shape) => shape.parentId))].map((id) => editor.getShape(id as TLShapeId)).filter((shape): shape is TLShape => shape?.type === 'frame' && !stacks(shape));
			editor.run(() => {
				editor.deleteShapes(shapes.map((shape) => shape.id));
				for (const area of areas) if (editor.getSortedChildIdsForParent(area.id).length) fitFrameToContent(editor, area.id, { padding: FRAME_PAD });
			});
		},
		deselect: () => editor.selectNone(),
		blocks: () => editor.getCurrentPageShapes().filter((shape): shape is SiteBlockShape => editor.isShapeOfType<SiteBlockShape>(shape, BLOCK_SHAPE)).map((shape) => blockOf(shape.props)),
		markUnplaced: (addresses) => unplacedAddresses.set(new Set(addresses)),
		goToBlock(block) {
			const same = placedTest(placedKeys(block));
			const spots = editor
				.getCurrentPageShapesSorted()
				.filter((shape) => editor.isShapeOfType(shape, BLOCK_SHAPE) && same(blockOf((shape as SiteBlockShape).props)))
				.flatMap((shape) => {
					const bounds = editor.getShapePageBounds(shape);
					return bounds ? [{ id: shape.id, x: bounds.midX, y: bounds.midY, bounds }] : [];
				});
			const spot = nextPlaced(spots, editor.getOnlySelectedShapeId() ?? undefined, editor.getViewportPageBounds().center);
			if (!spot) return false;
			editor.setCurrentTool('select');
			editor.select(spot.id);
			// At the zoom the table is at, unless that is too far out to make the block out or too close to see it whole.
			editor.zoomToBounds(spot.bounds, { inset: 120, targetZoom: Math.max(editor.getZoomLevel(), 0.6), animation: { duration: 320 } });
			return true;
		},
		undo: () => editor.undo(),
		redo: () => editor.redo(),
		zoomToFit: () => editor.zoomToFit({ animation: { duration: 220 } }),
		setCamera: (camera) => setCamera(editor, camera),
		goTo(id) {
			const shape = shapeOf(editor, id);
			if (!shape) return;
			editor.select(shape.id);
			editor.zoomToSelection({ animation: { duration: 320 } });
		},
		document: () => versionViews.get(editor)?.live ?? getSnapshot(editor.store).document,
		showVersion(document) {
			let view = versionViews.get(editor);
			if (!view) {
				if (document === null) return;
				view = { live: getSnapshot(editor.store).document, readonly: editor.getIsReadonly() };
				versionViews.set(editor, view);
				editor.selectNone();
				editor.setCurrentTool('hand');
			}
			// As a change from outside: nothing here is the person's own, so nothing listens to it as one.
			editor.store.mergeRemoteChanges(() => loadSnapshot(editor.store, { document: (document ?? view.live) as TLEditorSnapshot['document'] }));
			tableChanged(editor);
			if (document === null) {
				versionViews.delete(editor);
				editor.setCurrentTool('select');
			}
			editor.updateInstanceState({ isReadonly: document === null ? view.readonly : true });
		},
		adoptVersion(document) {
			const view = versionViews.get(editor);
			versionViews.delete(editor);
			loadSnapshot(editor.store, { document: document as TLEditorSnapshot['document'] });
			tableChanged(editor);
			editor.updateInstanceState({ isReadonly: view?.readonly ?? editor.getIsReadonly() });
			editor.setCurrentTool('select');
		},
		async picture() {
			const shapes = editor.getCurrentPageShapesSorted();
			const bounds = shapes.length ? editor.getShapesPageBounds(shapes.map((shape) => shape.id)) : undefined;
			if (!bounds) return null;
			const padding = 48;
			const touch = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
			// Twice its size on the table where that fits, so its words stay sharp.
			let scale = Math.min(2, (touch ? TABLE_PICTURE_MAX_SIDE_TOUCH : TABLE_PICTURE_MAX_SIDE) / (Math.max(bounds.w, bounds.h) + padding * 2));
			let blob: Blob | null = null;
			// A table full of photographs can come out heavier than a post takes: it is drawn again, smaller.
			for (let tries = 0; tries < 3; tries += 1, scale *= 0.7) {
				const canvas = await drawTable(editor, shapes, bounds, { padding, scale, grid: true });
				blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
				if (!blob || blob.size <= TABLE_PICTURE_MAX_BYTES) break;
			}
			return blob;
		},
		subscribeSelectionBox(listener) {
			let last = '';
			return react('table selection box', () => {
				const bounds = editor.getSelectedShapeIds().length ? editor.getSelectionRotatedPageBounds() : undefined;
				const busy = editor.isInAny('select.translating', 'select.resizing', 'select.rotating', 'select.brushing', 'select.scribble_brushing', 'select.dragging_handle', 'select.crop.cropping', 'select.crop.translating_crop');
				let box: ScreenBox | null = null;
				if (bounds && !busy) {
					const corner = editor.pageToScreen({ x: bounds.x, y: bounds.y });
					const zoom = editor.getZoomLevel();
					box = { x: Math.round(corner.x), y: Math.round(corner.y), w: Math.round(bounds.w * zoom), h: Math.round(bounds.h * zoom) };
				}
				const key = JSON.stringify(box);
				if (key === last) return;
				last = key;
				listener(box);
			});
		},
		subscribe(listener) {
			// The lists that name every block are kept until a block changes: the rest of the state changes far more often.
			const placed = computed('table placed', () => editor.getCurrentPageShapes().filter((shape) => editor.isShapeOfType(shape, BLOCK_SHAPE)).flatMap((shape) => factsOf((shape as SiteBlockShape).props).keys), { isEqual: sameStrings });
			const taggable = computed('table taggable', () => taggableBlocks(editor), { isEqual: sameTaggable });
			return react('table state', () => {
				const only = editor.getOnlySelectedShape();
				const picture = croppable(editor);
				listener({
					tool: editor.getCurrentToolId(),
					geo: editor.getStyleForNextShape(GeoShapeGeoStyle),
					autoLayout: autoLayoutOf(editor.getDocumentSettings().meta),
					mindMap: mindMapOf(editor.getDocumentSettings().meta),
					canUndo: editor.getCanUndo(),
					canRedo: editor.getCanRedo(),
					empty: editor.getCurrentPageShapeIds().size === 0,
					placed: placed.get(),
					selected: only && editor.isShapeOfType(only, BLOCK_SHAPE) ? blockOf((only as SiteBlockShape).props) : undefined,
					details: detailsOf(selectedBlocks(editor)),
					clipping: clippingState(selectedBlocks(editor)),
					clip: clipChoices.get(editor)?.choice(),
					...(picture ? { crop: editor.isIn('select.crop') ? ('on' as const) : ('off' as const), cropped: !!(picture.props as { crop?: unknown }).crop } : {}),
					...(selectedAreaLayout(editor) && !editor.getIsReadonly() ? { area: selectedAreaLayout(editor) } : {}),
					...(lineStyle(editor) && !editor.getIsReadonly() ? { line: lineStyle(editor) } : {}),
					arrange: { group: editor.getSelectedShapeIds().length > 1, ungroup: editor.getSelectedShapes().some((shape) => shape.type === 'group'), ...(!editor.getIsReadonly() && reorganizable(editor) ? { reorganize: true } : {}) },
					selection: editor.getSelectedShapes().map((shape) => selectionItem(editor, shape)),
					taggable: taggable.get(),
					following: followingOf(editor),
					...(isTranscript(editor, editor.getEditingShapeId()) ? { transcript: short(editor.getEditingShapeId()!) } : {})
				});
			});
		}
	};
	return api;
}

const ANIMATION = { animation: { duration: 320 } };

/** The shapes an operation names, by the ids `read` reports; unknown ids are left out. */
function shapesFor(editor: Editor, ids: string[] | undefined): TLShape[] {
	const all = editor.getCurrentPageShapesSorted();
	// Everything means everything on the table itself: what sits in a frame or group moves with it.
	if (!ids?.length) return all.filter((shape) => shape.type !== 'arrow' && shape.parentId === editor.getCurrentPageId());
	const wanted = new Set(ids.map((id) => (id.startsWith('shape:') ? id : `shape:${id}`)));
	return all.filter((shape) => wanted.has(shape.id));
}

function itemOf(editor: Editor, shape: TLShape): TableItem {
	const bounds = editor.getShapePageBounds(shape)!;
	const base = { id: shape.id.replace(/^shape:/, ''), x: Math.round(bounds.x), y: Math.round(bounds.y), w: Math.round(bounds.w), h: Math.round(bounds.h) };
	const parent = shape.parentId.startsWith('shape:') ? { parent: shape.parentId.slice(6) } : {};
	if (editor.isShapeOfType(shape, BLOCK_SHAPE)) {
		const props = (shape as SiteBlockShape).props;
		return { ...base, ...parent, type: props.kind, title: props.title, url: props.url, ...(props.excerpt ? { text: props.excerpt.slice(0, 200) } : {}), ...(props.image ? { image: props.image } : {}) };
	}
	const rich = (shape.props as { richText?: Parameters<typeof renderPlaintextFromRichText>[1] }).richText;
	// Headings are told with their `#`s, so whoever rewords one can keep it a heading.
	const text = shape.type === 'frame' ? (shape.props as { name: string }).name : rich ? (hasHeading(rich) ? richMarkdown(rich as unknown as RichDoc) : renderPlaintextFromRichText(editor, rich)) : '';
	const ends = shape.type === 'arrow' ? getArrowBindings(editor, shape as TLArrowShape) : undefined;
	return {
		...base, ...parent, type: shape.type, ...(text ? { text: text.slice(0, 400) } : {}),
		...(ends?.start ? { from: ends.start.toId.replace(/^shape:/, '') } : {}), ...(ends?.end ? { to: ends.end.toId.replace(/^shape:/, '') } : {})
	};
}

/** Words written by the chat or a voice note, as a document: a line that begins `#` is a heading (`markdownRich`). */
const written = (text: string) => (/^\s*#{1,6}(\s|$)/m.test(text) ? (markdownRich(text) as unknown as ReturnType<typeof toRichText>) : toRichText(text));
const hasHeading = (rich: unknown) => !!(rich as RichDoc | undefined)?.content?.some((node) => node.type === 'heading');

/** A selected shape as something to find the like of; nothing for a shape with no words or picture (an arrow, a drawing). */
function likeThing(editor: Editor, shape: TLShape): LikeThing | undefined {
	if (editor.isShapeOfType(shape, BLOCK_SHAPE)) return { block: blockOf((shape as SiteBlockShape).props) };
	if (shape.type === 'image') {
		const assetId = (shape.props as { assetId?: string | null }).assetId;
		const src = assetId ? (editor.getAsset(assetId as TLAssetId)?.props as { src?: string | null } | undefined)?.src : undefined;
		// Only a picture with an address of its own; one still held in the page as data has none to read it from.
		return src && /^(https?:\/\/|\/)/.test(src) ? { picture: src } : undefined;
	}
	const rich = (shape.props as { richText?: Parameters<typeof renderPlaintextFromRichText>[1] }).richText;
	const words = (shape.type === 'frame' ? (shape.props as { name: string }).name : rich ? renderPlaintextFromRichText(editor, rich) : '').trim();
	return words && shape.type !== 'arrow' ? { words } : undefined;
}

/** A selected shape as the chat is told of it: enough to name it, not its whole text. */
/** How the selected lines are drawn, when lines are all that is selected. */
function lineStyle(editor: Editor): LineStyle | undefined {
	const shapes = editor.getSelectedShapes();
	if (!shapes.length || shapes.some((shape) => shape.type !== 'arrow')) return undefined;
	const lines = shapes as TLArrowShape[];
	const same = <T,>(values: T[]) => (values.every((value) => value === values[0]) ? values[0] : ('mixed' as const));
	return {
		heads: same(lines.map((line) => { const start = line.props.arrowheadStart !== 'none', end = line.props.arrowheadEnd !== 'none'; return start && end ? ('both' as const) : end ? ('end' as const) : start ? ('start' as const) : ('none' as const); })),
		dash: same(lines.map((line) => (line.props.dash === 'dashed' || line.props.dash === 'dotted' ? line.props.dash : ('solid' as const))))
	};
}

function selectionItem(editor: Editor, shape: TLShape): SelectionItem {
	const id = shape.id.replace(/^shape:/, '');
	if (editor.isShapeOfType(shape, BLOCK_SHAPE)) {
		const props = (shape as SiteBlockShape).props;
		return { id, type: props.kind, ...(props.title || props.excerpt ? { title: (props.title || props.excerpt).slice(0, 80) } : {}) };
	}
	const rich = (shape.props as { richText?: Parameters<typeof renderPlaintextFromRichText>[1] }).richText;
	const words = (shape.type === 'frame' ? (shape.props as { name: string }).name : rich ? renderPlaintextFromRichText(editor, rich) : '').replace(/\s+/g, ' ').trim();
	return { id, type: shape.type, ...(words ? { title: words.slice(0, 80) } : {}) };
}

/** Shapes that take up room on the table; arrows and drawings run over things by design. */
const SOLID = (shape: TLShape) => !['arrow', 'draw', 'line', 'highlight'].includes(shape.type);

/** Each shape's measured box on the page: a note's height includes how far it grew with its text. */
function boxesOf(editor: Editor, shapes: TLShape[]): Box[] {
	return shapes.flatMap((shape) => {
		const bounds = editor.getShapePageBounds(shape);
		return bounds ? [{ id: shape.id.replace(/^shape:/, ''), x: bounds.x, y: bounds.y, w: bounds.w, h: bounds.h }] : [];
	});
}

/**
 * A distance on the page, as the same distance in a shape's parent: a shape in a frame keeps its
 * x and y from the frame's corner, so a place on the page is reached by moving it, not by setting them.
 */
function inParent(editor: Editor, shape: TLShape, by: { x: number; y: number }) {
	const toParent = editor.getShapeParentTransform(shape).clone().invert();
	const from = toParent.applyToPoint({ x: 0, y: 0 }), to = toParent.applyToPoint(by);
	return { x: to.x - from.x, y: to.y - from.y };
}

/** Of these shapes, the ones not held by another of them: a frame's items move with the frame. */
function outermost<T extends TLShape>(editor: Editor, shapes: T[]): T[] {
	const ids = new Set(shapes.map((shape) => shape.id));
	return shapes.filter((shape) => !editor.getShapeAncestors(shape).some((ancestor) => ids.has(ancestor.id)));
}

/** Moves shapes so their bounds' top-left lands on each placement, animated. */
function place(editor: Editor, placements: Placement[], animate = true) {
	const updates = placements.flatMap(({ id, x, y }) => {
		const shape = editor.getShape(`shape:${id}` as TLShapeId);
		const bounds = shape && editor.getShapePageBounds(shape);
		if (!shape || !bounds) return [];
		// A shape's x and y are its rotation origin; move it by how far its bounds must go.
		const by = inParent(editor, shape, { x: x - bounds.x, y: y - bounds.y });
		return [{ id: shape.id, type: shape.type, x: shape.x + by.x, y: shape.y + by.y }];
	});
	if (animate) editor.animateShapes(updates, ANIMATION);
	else editor.updateShapes(updates);
	return updates.length;
}

/** Room a frame leaves around what it holds. */
const FRAME_PAD = 40;
/** Room a frame's name takes above it, so one set under another doesn't sit on its name. */
const FRAME_LABEL = 40;

/**
 * A frame only draws what lies inside it, so one whose items have moved or grown past its edge
 * hides them. Each such frame is resized to wrap what it holds; its items stay where they are.
 */
export function wrapFrames(editor: Editor) {
	const frames = editor.getCurrentPageShapes().filter((shape) => shape.type === 'frame');
	const loose = frames.filter((frame) => {
		// An area that stacks what it holds fits itself.
		if (stacks(frame)) return false;
		const { w, h } = frame.props as { w: number; h: number };
		return editor.getSortedChildIdsForParent(frame.id).some((id) => {
			const corners = editor.getShapeLocalTransform(id).applyToPoints(editor.getShapeGeometry(id).bounds.corners);
			return corners.some((point) => point.x < -1 || point.y < -1 || point.x > w + 1 || point.y > h + 1);
		});
	});
	if (loose.length) editor.run(() => loose.forEach((frame) => fitFrameToContent(editor, frame.id, { padding: FRAME_PAD })));
	return loose.length;
}

/** What's wrong with the table now, once moves have finished animating. */
async function settled(editor: Editor) {
	await new Promise((resolve) => setTimeout(resolve, ANIMATION.animation.duration + 60));
	followTargets(editor);
	wrapFrames(editor);
	return issuesOf(editor);
}

/** Overlaps, crammed items, and arrows run through cards they don't join. */
function issuesOf(editor: Editor) {
	const shapes = editor.getCurrentPageShapesSorted();
	const boxes = boxesOf(editor, shapes.filter(SOLID));
	const issues = layoutIssues(boxes);
	const ancestors = (id: TLShapeId) => editor.getShapeAncestors(id).map((shape) => short(shape.id));
	const arrows = shapes.filter((shape): shape is TLArrowShape => shape.type === 'arrow').flatMap((arrow) => {
		const ends = getArrowBindings(editor, arrow);
		if (!ends.start || !ends.end) return [];
		const a = editor.getShapePageBounds(ends.start.toId)?.center, b = editor.getShapePageBounds(ends.end.toId)?.center;
		if (!a || !b || arrow.props.kind === 'elbow') return [];
		const skip = [short(ends.start.toId), short(ends.end.toId), ...ancestors(ends.start.toId), ...ancestors(ends.end.toId)];
		// A bent arrow, as two straight runs through the top of its curve (tldraw's bend is how far that is from the chord).
		const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
		const top = { x: (a.x + b.x) / 2 - ((b.y - a.y) / length) * arrow.props.bend, y: (a.y + b.y) / 2 + ((b.x - a.x) / length) * arrow.props.bend };
		return Math.abs(arrow.props.bend) < 20 ? [{ id: short(arrow.id), a, b, skip }] : [{ id: short(arrow.id), a, b: top, skip }, { id: short(arrow.id), a: top, b, skip }];
	});
	const seen = new Set<string>();
	const crossings = arrowCrossings(arrows, boxes.filter((box) => editor.getShape(`shape:${box.id}` as TLShapeId)?.type !== 'frame')).filter((pair) => !seen.has(pair.join()) && !!seen.add(pair.join()));
	// Labels that can't be read: under a card, or on another label.
	const cards = boxes.filter((box) => { const type = editor.getShape(`shape:${box.id}` as TLShapeId)?.type; return type !== 'frame' && type !== 'group'; });
	const lines = shapes.filter((shape): shape is TLArrowShape => shape.type === 'arrow').flatMap((arrow) => {
		const ends = getArrowBindings(editor, arrow);
		const from = ends.start && editor.getShapePageBounds(ends.start.toId), to = ends.end && editor.getShapePageBounds(ends.end.toId);
		if (!ends.start || !ends.end || !from || !to) return [];
		const point = (box: typeof from, binding: typeof ends.start) => { const anchor = binding.props.isPrecise ? binding.props.normalizedAnchor : { x: 0.5, y: 0.5 }; return { x: box.x + box.w * anchor.x, y: box.y + box.h * anchor.y }; };
		const box = (id: TLShapeId, bounds: typeof from) => ({ id: short(id), x: bounds.x, y: bounds.y, w: bounds.w, h: bounds.h });
		return [{ id: short(arrow.id), a: point(from, ends.start), b: point(to, ends.end), from: box(ends.start.toId, from), to: box(ends.end.toId, to), bend: arrow.props.kind === 'elbow' ? 0 : arrow.props.bend, label: renderPlaintextFromRichText(editor, arrow.props.richText), labelPosition: arrow.props.labelPosition }];
	});
	return { ...issues, ...(crossings.length ? { crossings } : {}), ...labelIssues(cards, lines) };
}

/** A loop drawn around an item (`meta.around`) follows it when the assistant moves it. */
function followTargets(editor: Editor) {
	const updates = editor.getCurrentPageShapes().flatMap((shape) => {
		const { around, center } = shape.meta as { around?: unknown; center?: { x: number; y: number } };
		if (typeof around !== 'string' || !center) return [];
		const box = editor.getShapePageBounds(`shape:${around}` as TLShapeId);
		if (!box) return [];
		const dx = box.center.x - center.x, dy = box.center.y - center.y;
		if (Math.abs(dx) + Math.abs(dy) < 1) return [];
		return [{ id: shape.id, type: shape.type, x: shape.x + dx, y: shape.y + dy, meta: { ...shape.meta, center: { x: box.center.x, y: box.center.y } } }];
	});
	if (updates.length) editor.updateShapes(updates);
}

/** What a change reports: what it did, plus any overlaps left, so the assistant can fix them before it answers. */
async function changed(editor: Editor, result: Record<string, unknown>) {
	const issues = await settled(editor);
	const clean = !issues.overlaps.length && !issues.crowded.length && Object.keys(issues).length === 2;
	return { ...result, ...(clean ? { layout: 'no overlaps' } : { issues }) };
}

/**
 * Where a new note goes: below or right of an item (and on down past anything in the way), at a
 * point, or the nearest open place in view. Measured after it's made, since notes grow with text.
 */
function placeNew(editor: Editor, id: TLShapeId, op: { at?: { x: number; y: number }; below?: string; right_of?: string }) {
	const bounds = editor.getShapePageBounds(id)!;
	const anchorId = op.below ?? op.right_of;
	const anchor = anchorId ? editor.getShapePageBounds(`shape:${anchorId.replace(/^shape:/, '')}` as TLShapeId) : undefined;
	const target = anchor
		? op.below ? { x: anchor.x, y: anchor.maxY + GAP } : { x: anchor.maxX + GAP, y: anchor.y }
		: op.at ?? openSpot(editor, { w: bounds.w, h: bounds.h });
	const shape = editor.getShape(id)!;
	editor.updateShape({ id, type: shape.type, x: onGrid(target.x), y: onGrid(target.y) });
	// Anything it lands on is pushed down (and on down its column), not covered.
	const moves = tidyLayout(boxesOf(editor, shapesFor(editor, undefined).filter(SOLID)), GAP, id.replace(/^shape:/, ''));
	if (moves.length) place(editor, moves);
}

/** The top-left a place names: just below or right of an item, or a point; undefined when it names neither. */
function originOf(editor: Editor, place: TablePlace): { x: number; y: number } | undefined {
	const anchorId = place.below ?? place.right_of;
	const anchor = anchorId ? editor.getShapePageBounds(`shape:${anchorId.replace(/^shape:/, '')}` as TLShapeId) : undefined;
	if (anchor) return place.below ? { x: anchor.x, y: anchor.maxY + GAP } : { x: anchor.maxX + GAP, y: anchor.y };
	return place.at;
}

const layoutOf = (layout: TableLayout | undefined, boxes: Box[], columns: number, at: { x: number; y: number } | undefined, gap: number) =>
	layout === 'row' ? rowLayout(boxes, at, gap) : layout === 'column' ? columnLayout(boxes, at, gap) : layout === 'columns' ? columnsLayout(boxes, columns, at, gap) : gridLayout(boxes, columns, at, gap);

/**
 * Several notes in one change: made, measured (notes grow with their text), set out together
 * a grid step apart, and anything they land on pushed down. One undo takes them all back.
 */
function addNotes(editor: Editor, op: { notes: TableNote[]; layout?: TableLayout; columns?: number } & TablePlace) {
	const ids: TLShapeId[] = [];
	// A blank keeps its place in the layout and makes nothing.
	const cells: (TLShapeId | null)[] = [];
	editor.markHistoryStoppingPoint('add notes');
	editor.run(() => {
		for (const note of op.notes) {
			if (note.blank) { cells.push(null); continue; }
			const id = createShapeId();
			const text = written(String(note.text ?? '').slice(0, 2000));
			const color = note.color ? { color: note.color } : {};
			if (note.style === 'text') editor.createShape({ id, type: 'text', x: 0, y: 0, props: { richText: text, autoSize: false, w: Math.max(160, Math.min(800, note.w ?? 360)), ...color } });
			else editor.createShape({ id, type: 'note', x: 0, y: 0, props: { richText: text, ...color } });
			ids.push(id);
			cells.push(id);
		}
	});
	if (!ids.length) return ids;
	const measured = new Map(boxesOf(editor, ids.map((id) => editor.getShape(id)!)).map((box) => [box.id, box]));
	// Every box starts at the origin, so the layouts' reading order is the order given.
	const boxes: Box[] = cells.map((id, index) => (id ? { ...measured.get(short(id))!, x: 0, y: 0 } : { id: `blank-${index}`, x: 0, y: 0, w: 200, h: 0 }));
	const columns = Math.max(1, Math.min(boxes.length, op.columns ?? Math.min(boxes.length, 4)));
	// Laid out at the origin first to learn how much room the set needs, then moved to a place with that much free.
	const draft = layoutOf(op.layout === 'pack' ? 'grid' : op.layout ?? 'grid', boxes, columns, { x: 0, y: 0 }, GAP);
	const sizes = new Map(boxes.map((box) => [box.id, box]));
	const size = draft.reduce((room, spot) => ({ w: Math.max(room.w, spot.x + sizes.get(spot.id)!.w), h: Math.max(room.h, spot.y + sizes.get(spot.id)!.h) }), { w: 0, h: 0 });
	const byId = new Map(draft.map((spot) => [spot.id, spot]));
	const origin = originOf(editor, op) ?? openSpot(editor, size, undefined, ids);
	editor.updateShapes(ids.map((id) => { const shape = editor.getShape(id)!, spot = byId.get(short(id))!; return { id, type: shape.type, x: onGrid(origin.x) + spot.x, y: onGrid(origin.y) + spot.y }; }));
	// Set beside or at something named, they may land on what's already there: that is pushed down, not covered.
	const moves = tidyLayout(boxesOf(editor, shapesFor(editor, undefined).filter(SOLID)), GAP, short(ids[0]));
	if (moves.length) place(editor, moves);
	return ids;
}

/**
 * Boxes to lay out or push apart: a frame's takes in its name, drawn above it, so nothing is set on
 * the name. `unroomed` turns where such a box goes back into where its shape goes.
 */
function roomOf(editor: Editor, shapes: TLShape[]): Box[] {
	return boxesOf(editor, shapes).map((box) => (shapeOf(editor, box.id)?.type === 'frame' ? { ...box, y: box.y - FRAME_LABEL, h: box.h + FRAME_LABEL } : box));
}
const unroomed = (editor: Editor, placements: Placement[]) => placements.map((spot) => (shapeOf(editor, spot.id)?.type === 'frame' ? { ...spot, y: spot.y + FRAME_LABEL } : spot));

const wait = (ms = ANIMATION.animation.duration + 60) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * One level of the table set out by `arrange` (`$lib/table-arrange`): these shapes as boxes (a
 * frame's taking in its name), and the arrows tied to them as the graph. An arrow's end inside
 * one of the shapes (an item in a frame) counts as that shape, so frames joined through what
 * they hold are joined.
 */
function arrangement(editor: Editor, shapes: TLShape[], op: Extract<TableOp, { op: 'arrange' }>, at?: { x: number; y: number }, middles?: Map<string, number | { x: number; y: number }>) {
	const ids = new Set(shapes.map((shape) => shape.id));
	const within = (id: TLShapeId | string): string | undefined => {
		const shape = shapeOf(editor, id);
		const holder = shape && (ids.has(shape.id) ? shape : editor.getShapeAncestors(shape).reverse().find((ancestor) => ids.has(ancestor.id)));
		return holder ? short(holder.id) : undefined;
	};
	const links = editor.getCurrentPageShapes().filter((shape): shape is TLArrowShape => shape.type === 'arrow').flatMap((arrow) => {
		const ends = getArrowBindings(editor, arrow);
		const from = ends.start && within(ends.start.toId), to = ends.end && within(ends.end.toId);
		return from && to && from !== to ? [{ arrow, from, to }] : [];
	});
	const edges: Edge[] = links.map(({ from, to }) => ({ from, to }));
	// A box may be counted as standing at another height (`middles`), where order goes by height: a new branch's place among its siblings.
	// Given a point, it stands across there too: a root's branch moved round to its other side.
	const boxes = roomOf(editor, shapes).map((box) => {
		const middle = middles?.get(box.id);
		if (middle === undefined) return box;
		return typeof middle === 'number' ? { ...box, y: middle - box.h / 2 } : { ...box, x: middle.x - box.w / 2, y: middle.y - box.h / 2 };
	});
	const named = op.layout === 'cluster' && op.groups?.length
		? op.groups.map((group) => ({ ...group, ids: group.ids.flatMap((id) => within(id) ?? []) }))
		: op.layout === 'cluster' ? clustersBy(shapes.map((shape) => ({ id: short(shape.id), kind: itemOf(editor, shape).type, color: (shape.props as { color?: string }).color })), op.by ?? 'kind', edges) : undefined;
	const gap = Math.max(0, Math.min(200, op.gap ?? GAP));
	const result = arrange({ mode: op.layout, boxes, edges, at, gap, ordered: op.ordered, columns: op.columns, direction: op.direction, root: op.root ? within(op.root) : undefined, keepSides: op.keepSides, groups: named, clusterGap: op.frame === false ? 120 : 200, headings: shapes.filter((shape) => shape.type === 'text').map((shape) => short(shape.id)) });
	const placements = unroomed(editor, result.placements);
	// Arrows bent to suit where things were are straightened for a tree or flow (or squared off into
	// elbows), then curved only as far as it takes to clear a card in the way: a flow's long way back, say.
	const restyle = op.arrows === 'straight' || op.arrows === 'elbow' || (op.arrows !== 'keep' && usesArrows(result.mode));
	const going = new Map(placements.map((spot) => [spot.id, spot]));
	const landed = boxesOf(editor, shapes).map((box) => ({ ...box, ...going.get(box.id) }));
	const arrows = restyle ? routed(editor, landed, links, op.arrows === 'elbow', result.mode === 'outline' && op.arrows !== 'straight') : { shapes: [], bindings: [] };
	return { result, placements, arrows, gap };
}

/**
 * Arrows as `routeArrows` runs them between boxes where they have landed (or stand): each one's
 * curve and label place, and where its ends meet their cards, as changes to make in one go. An
 * end tied to something inside a box (an item in a frame) keeps its place.
 */
function routed(editor: Editor, landed: Box[], links: { arrow: TLArrowShape; from: string; to: string }[], elbow = false, outline = false) {
	const routes = new Map(routeArrows(landed, links.map(({ arrow, from, to }) => ({ id: arrow.id, from, to, label: renderPlaintextFromRichText(editor, arrow.props.richText) })), { elbow, outline }).map((route) => [route.id, route]));
	const shapes: TLShapePartial[] = [], bindings: TLBindingUpdate[] = [];
	for (const { arrow, from, to } of links) {
		const route = routes.get(arrow.id);
		if (!route) continue;
		shapes.push({ id: arrow.id, type: 'arrow', props: { bend: route.bend, labelPosition: route.labelPosition, ...(elbow ? { kind: 'elbow' as const } : {}) } });
		const ends = getArrowBindings(editor, arrow);
		for (const [binding, holder, anchor, precise] of [[ends.start, from, route.start, route.startPrecise], [ends.end, to, route.end, route.endPrecise]] as const) {
			if (binding && short(binding.toId) === holder) bindings.push({ id: binding.id, type: 'arrow', props: { normalizedAnchor: anchor, isPrecise: precise } } as TLBindingUpdate);
		}
	}
	return { shapes, bindings };
}

/** Arrows among these shapes run again where the shapes stand now (`tidy`). */
function reroute(editor: Editor, shapes: TLShape[]) {
	const ids = new Set(shapes.map((shape) => shape.id));
	const links = editor.getCurrentPageShapes().filter((shape): shape is TLArrowShape => shape.type === 'arrow' && shape.props.kind !== 'elbow').flatMap((arrow) => {
		const ends = getArrowBindings(editor, arrow);
		return ends.start && ends.end && ids.has(ends.start.toId) && ids.has(ends.end.toId) && ends.start.toId !== ends.end.toId ? [{ arrow, from: short(ends.start.toId), to: short(ends.end.toId) }] : [];
	});
	const plan = routed(editor, boxesOf(editor, shapes), links);
	editor.run(() => { editor.updateShapes(plan.shapes); editor.updateBindings(plan.bindings); });
	return links.length;
}

/** The shapes a frame holds that take up room. */
const heldBy = (editor: Editor, frame: TLShape) => editor.getSortedChildIdsForParent(frame.id).map((id) => editor.getShape(id)!).filter(SOLID);

/**
 * `arrange`: the whole table, some items, or what one frame holds, set out in one change. Whatever
 * the new layout lands on is pushed down, frames are refitted around what they hold, and named
 * clusters get frames of their own.
 */
/**
 * While this counts, connecting and arranging make no step to undo of their own: a voice note's
 * arrow and layout belong to the step that wrote the note.
 */
let quiet = 0;
async function quietly<T>(work: () => Promise<T>): Promise<T> {
	quiet++;
	try { return await work(); } finally { quiet--; }
}

async function arrangeOp(editor: Editor, op: Extract<TableOp, { op: 'arrange' }>) {
	const named = op.ids?.length ? shapesFor(editor, op.ids) : [];
	// A frame is named by its id, or by the name written on it.
	const called = (name: string) => editor.getCurrentPageShapes().find((shape) => shape.type === 'frame' && (shape.props as { name: string }).name.trim().toLowerCase() === name.trim().toLowerCase());
	const holder = op.inside ? shapeOf(editor, op.inside) ?? called(op.inside) : named.length === 1 ? named[0] : undefined;
	const holding = holder?.type === 'frame' ? holder : undefined;
	if (op.inside && !holding) return { arranged: 0, note: '`inside` takes the id or the name of a frame on the table.' };
	if (stacks(holding)) return { arranged: 0, note: 'This area keeps what it holds in a line by itself; its layout is set on the table.' };
	if (!quiet) editor.markHistoryStoppingPoint('arrange');
	const page = editor.getCurrentPageId();
	const done: Record<string, unknown> = {};
	let result: ArrangeResult;
	let count: number;

	if (holding) {
		const shapes = heldBy(editor, holding);
		const bounds = editor.getShapePageBounds(holding)!;
		const plan = arrangement(editor, shapes, op, originOf(editor, op) ?? { x: bounds.x + FRAME_PAD, y: bounds.y + FRAME_PAD });
		editor.run(() => { place(editor, plan.placements); editor.updateShapes(plan.arrows.shapes); editor.updateBindings(plan.arrows.bindings); });
		await wait();
		// The frame takes the shape of what it now holds, and what that lands on moves down.
		editor.run(() => fitFrameToContent(editor, holding.id, { padding: FRAME_PAD }));
		const around = editor.getSortedChildIdsForParent(holding.parentId).map((id) => editor.getShape(id)!).filter(SOLID);
		place(editor, unroomed(editor, tidyLayout(roomOf(editor, around), GAP, [short(holding.id)]).filter((move) => move.id !== short(holding.id))));
		({ result } = plan);
		count = shapes.length;
		done.inside = short(holding.id);
	} else {
		// A whole table set out as it suits: what each frame holds first, so the frames are their final size.
		if (!named.length && op.layout === 'auto') {
			const frames = editor.getSortedChildIdsForParent(page).map((id) => editor.getShape(id)!).filter((shape) => shape.type === 'frame' && heldBy(editor, shape).length > 1);
			editor.run(() => {
				for (const inner of frames) {
					const bounds = editor.getShapePageBounds(inner)!;
					const plan = arrangement(editor, heldBy(editor, inner), { op: 'arrange', layout: 'auto', gap: op.gap }, { x: bounds.x + FRAME_PAD, y: bounds.y + FRAME_PAD });
					place(editor, plan.placements, false);
					editor.updateShapes(plan.arrows.shapes);
					editor.updateBindings(plan.arrows.bindings);
					fitFrameToContent(editor, inner.id, { padding: FRAME_PAD });
				}
			});
			if (frames.length) done.frames_tidied = frames.length;
		}
		const turn = new Map((op.ordered ? op.ids ?? [] : []).map((id, index) => [short(id), index]));
		const shapes = outermost(editor, shapesFor(editor, op.ids).filter(SOLID)).sort((a, b) => (turn.get(short(a.id)) ?? 0) - (turn.get(short(b.id)) ?? 0));
		const plan = arrangement(editor, shapes, op, originOf(editor, op));
		// What shares their frame (or the table) and would be covered moves down, measured from where things are going.
		const parents = new Set(shapes.map((shape) => shape.parentId));
		const moving = new Map(plan.result.placements.map((spot) => [spot.id, spot]));
		const beside = parents.size === 1 ? editor.getSortedChildIdsForParent(shapes[0].parentId).map((id) => editor.getShape(id)!).filter(SOLID) : [];
		// Another tree in the way moves down whole, keeping its shape, rather than a block at a time.
	const pushed = unroomed(editor, tidyGroups(roomOf(editor, beside).map((box) => ({ ...box, ...moving.get(box.id) })), treesOf(editor, beside), plan.gap, moving.keys()).filter((move) => !moving.has(move.id)));
		editor.run(() => { place(editor, [...plan.placements, ...pushed]); editor.updateShapes(plan.arrows.shapes); editor.updateBindings(plan.arrows.bindings); });
		({ result } = plan);
		count = shapes.length;
		if (pushed.length) done.pushed_aside = pushed.length;
		// Named clusters each get a frame, once they have come to rest. Only on the table itself: frames don't nest well.
		const framed = (result.groups ?? []).filter((group) => group.name && op.frame !== false);
		if (framed.length && shapes.every((shape) => shape.parentId === page)) {
			await wait();
			done.frames = framed.map((group) => ({ name: group.name, id: frame(editor, { op: 'frame', name: group.name!, ids: group.ids }).added[0], holds: group.ids.length }));
		} else if (result.groups) done.groups = result.groups.map((group) => ({ ...(group.name ? { name: group.name } : {}), holds: group.ids.length }));
	}
	const report = await changed(editor, { arranged: count, as: result.mode, ...done, ...(result.note ? { note: result.note } : {}) });
	return report;
}

/**
 * Shapes already standing where they belong are shown travelling there from where they stood.
 * The journey is kept out of undo (the change itself is already in it, whole), so words typed
 * while things are still moving never leave an undo step that stops them halfway.
 */
function glide(editor: Editor, from: Map<TLShapeId, { x: number; y: number }>, duration = 180): () => void {
	const moves = [...from].flatMap(([id, start]) => {
		const shape = editor.getShape(id);
		return shape && (Math.abs(shape.x - start.x) > 0.5 || Math.abs(shape.y - start.y) > 0.5) ? [{ id, type: shape.type, start, end: { x: shape.x, y: shape.y }, at: { x: shape.x, y: shape.y } }] : [];
	});
	if (!moves.length || editor.user.getAnimationSpeed() === 0) return () => {};
	let elapsed = 0, over = false;
	const set = (t: number) => editor.run(() => editor.updateShapes(moves.map((move) => { move.at = { x: move.start.x + (move.end.x - move.start.x) * t, y: move.start.y + (move.end.y - move.start.y) * t }; return { id: move.id, type: move.type, ...move.at }; })), { history: 'ignore' });
	const stop = () => { over = true; editor.off('tick', tick); };
	/** Whether everything is still where this last put it: an undo, or a hand, takes over otherwise. */
	const ours = () => moves.every((move) => { const shape = editor.getShape(move.id); return shape && Math.abs(shape.x - move.at.x) < 0.01 && Math.abs(shape.y - move.at.y) < 0.01; });
	function tick(ms: number) {
		if (over) return;
		if (!ours()) return stop();
		elapsed += ms;
		const t = Math.min(1, elapsed / duration);
		set(1 - (1 - t) ** 3);
		if (t >= 1) stop();
	}
	set(0);
	editor.on('tick', tick);
	// Asked to finish early (the next change is here), everything goes straight to its place.
	return () => { if (!over && ours()) set(1); stop(); };
}

/** Which tree each of these shapes is in: shapes joined by arrows (through what they hold) share a name. */
function treesOf(editor: Editor, shapes: TLShape[]): (id: string) => string | undefined {
	const ids = new Set(shapes.map((shape) => shape.id));
	const top = new Map<string, string>();
	const find = (id: string): string => { const up = top.get(id); if (!up || up === id) return id; const root = find(up); top.set(id, root); return root; };
	const holder = (id: TLShapeId) => { const shape = editor.getShape(id); return shape && (ids.has(shape.id) ? shape.id : editor.getShapeAncestors(shape).find((one) => ids.has(one.id))?.id); };
	for (const arrow of editor.getCurrentPageShapes()) {
		if (arrow.type !== 'arrow') continue;
		const ends = getArrowBindings(editor, arrow as TLArrowShape);
		const a = ends.start && holder(ends.start.toId), b = ends.end && holder(ends.end.toId);
		if (!a || !b || a === b) continue;
		const [one, other] = [find(short(a)), find(short(b))];
		top.set(other, other).set(one, other);
	}
	return (id) => (top.has(id) ? find(id) : undefined);
}

let landing: (() => void) | undefined;

/**
 * Mind map mode's layout: these joined blocks set out as an outline at once, `anchor` (their root)
 * staying where it is, whatever they would cover moving down. `middles` counts a block as standing
 * at another height when siblings are put in order.
 */
function layOutTree(editor: Editor, ids: string[], anchor: string, middles?: Map<string, number | { x: number; y: number }>) {
	landing?.();
	const shapes = outermost(editor, shapesFor(editor, ids).filter(SOLID));
	const root = shapeOf(editor, anchor), stood = root && editor.getShapePageBounds(root);
	if (shapes.length < 2 || !stood) return;
	const plan = arrangement(editor, shapes, { op: 'arrange', layout: 'outline' }, undefined, middles);
	const lands = plan.placements.find((spot) => spot.id === short(anchor));
	if (!lands) return;
	const by = { x: stood.x - lands.x, y: stood.y - lands.y };
	// Held blocks (a node being dragged, and what hangs from it) keep their place: the rest make room for them.
	const placements = plan.placements.map((spot) => ({ ...spot, x: spot.x + by.x, y: spot.y + by.y }));
	const parents = new Set(shapes.map((shape) => shape.parentId));
	const moving = new Map(placements.map((spot) => [spot.id, spot]));
	const beside = parents.size === 1 ? editor.getSortedChildIdsForParent(shapes[0].parentId).map((id) => editor.getShape(id)!).filter(SOLID) : shapes;
	// While something is held (a preview mid-drag) nothing else on the table is pushed, and the lines are left to follow.
	// Another tree in the way moves down whole, keeping its shape, rather than a block at a time.
	const pushed = unroomed(editor, tidyGroups(roomOf(editor, beside).map((box) => ({ ...box, ...moving.get(box.id) })), treesOf(editor, beside), plan.gap, moving.keys()).filter((move) => !moving.has(move.id)));
	const from = new Map(beside.map((shape) => [shape.id, { x: shape.x, y: shape.y }]));
	editor.run(() => {
		place(editor, [...placements, ...pushed], false);
		editor.updateShapes(plan.arrows.shapes);
		editor.updateBindings(plan.arrows.bindings);
		wrapFrames(editor);
	});
	landing = glide(editor, from);
}

/**
 * A sticky note made from another's edge (tldraw's handles there: a press makes one beside it, a
 * drag carries one off) is joined to the note it came from by an arrow, in the same step to undo.
 */
function joinNotesFromEdges(editor: Editor) {
	// tldraw leaves its handle state before it makes the note, so the note pressed is remembered from the press
	// (events are told here after tldraw has acted on them: by then a press on a handle has entered that state).
	let from: TLShapeId | undefined;
	const onEvent = (info: TLEventInfo) => {
		if (info.type !== 'pointer') return;
		if (info.name === 'pointer_down') {
			const pressed = editor.isIn('select.pointing_handle') ? (editor.getStateDescendant('select.pointing_handle') as unknown as { info?: { shape?: TLShape } } | undefined)?.info?.shape : undefined;
			from = pressed?.type === 'note' ? pressed.id : undefined;
		} else if (info.name === 'pointer_up') setTimeout(() => (from = undefined));
	};
	editor.on('event', onEvent);
	const off = editor.sideEffects.registerAfterCreateHandler('shape', (shape, source) => {
		if (source !== 'user' || shape.type !== 'note' || !from || from === shape.id || !editor.getShape(from)) return;
		const origin = from;
		from = undefined;
		connect(editor, [{ from: short(origin), to: short(shape.id) }]);
	});
	return () => { off(); editor.off('event', onEvent); };
}

/**
 * An arrow goes with what it was tied to: when something is removed, an arrow that was tied to it
 * and is left with an end on nothing is removed too, in the same step to undo. An arrow tied
 * elsewhere first (two blocks made one, a mind map node's children re-hung) has both ends and stays.
 */
function removeStrayArrows(editor: Editor) {
	// tldraw unties a shape's arrows just before it removes the shape; which arrows those were is kept until it has.
	const untied = new Map<TLShapeId, Set<TLShapeId>>();
	const offBinding = editor.sideEffects.registerBeforeDeleteHandler('binding', (binding) => {
		if (binding.type !== 'arrow') return;
		if (!untied.size) queueMicrotask(() => untied.clear());
		untied.set(binding.toId, (untied.get(binding.toId) ?? new Set()).add(binding.fromId));
	});
	const offShape = editor.sideEffects.registerAfterDeleteHandler('shape', (shape, source) => {
		const arrows = untied.get(shape.id);
		untied.delete(shape.id);
		if (source !== 'user' || !arrows) return;
		const stray = [...arrows].filter((id) => {
			const arrow = editor.getShape(id);
			if (arrow?.type !== 'arrow') return false;
			const ends = getArrowBindings(editor, arrow as TLArrowShape);
			return !ends.start || !ends.end;
		});
		if (stray.length) editor.deleteShapes(stray);
	});
	return () => { offBinding(); offShape(); };
}

/** Draws the table to a picture the assistant can look at, each item numbered, overlaps outlined in red. */
async function look(editor: Editor, ids?: string[]): Promise<TableLook | { empty: true }> {
	const shapes = ids?.length ? shapesFor(editor, ids) : editor.getCurrentPageShapesSorted();
	if (!shapes.length) return { empty: true };
	const bounds = editor.getShapesPageBounds(shapes.map((shape) => shape.id))!;
	const padding = 40;
	const scale = Math.min(1.5, LOOK_MAX_SIDE / (Math.max(bounds.w, bounds.h) + padding * 2));
	const toPicture = (x: number, y: number) => ({ x: (x - bounds.x + padding) * scale, y: (y - bounds.y + padding) * scale });
	const solid = shapes.filter(SOLID);
	const boxes = boxesOf(editor, solid);
	const issues = ids?.length ? layoutIssues(boxes) : issuesOf(editor);

	// As the table looks: blocks drawn as their cards, notes and text as they are.
	const canvas = await drawTable(editor, shapes, bounds, { padding, scale });
	const context = canvas.getContext('2d')!;

	const overlapping = new Set(issues.overlaps.flatMap((overlap) => overlap.ids));
	context.lineWidth = Math.max(2, 3 * scale);
	context.strokeStyle = '#ff3b30';
	for (const box of boxes) {
		if (!overlapping.has(box.id)) continue;
		const { x, y } = toPicture(box.x, box.y);
		context.strokeRect(x, y, box.w * scale, box.h * scale);
	}
	const key: TableLook['key'] = [];
	const radius = Math.max(9, 12 * scale);
	context.textAlign = 'center';
	context.textBaseline = 'middle';
	context.font = `bold ${Math.round(radius * 1.1)}px sans-serif`;
	solid.forEach((shape, index) => {
		const item = itemOf(editor, shape);
		key.push({ n: index + 1, id: item.id, type: item.type, ...(item.title ? { title: item.title.slice(0, 80) } : item.text ? { title: item.text.slice(0, 60) } : {}) });
		const { x, y } = toPicture(item.x, item.y);
		context.beginPath();
		context.arc(x, y, radius, 0, Math.PI * 2);
		context.fillStyle = overlapping.has(item.id) ? '#ff3b30' : '#ffd60a';
		context.fill();
		context.fillStyle = '#000';
		context.fillText(String(index + 1), x, y + 1);
	});
	return { image: canvas.toDataURL('image/jpeg', 0.72), width: canvas.width, height: canvas.height, key, issues };
}

const shapeOf = (editor: Editor, id: string) => editor.getShape(`shape:${id.replace(/^shape:/, '')}` as TLShapeId);
const short = (id: string) => id.replace(/^shape:/, '');

/** The ids of everything joined to a shape by a line, either way. */
function joinedTo(editor: Editor, id: TLShapeId): Set<string> {
	const joined = new Set<string>();
	for (const binding of editor.getBindingsToShape(id, 'arrow')) {
		for (const end of editor.getBindingsFromShape(binding.fromId, 'arrow')) if (end.toId !== id) joined.add(end.toId);
	}
	return joined;
}

/** Lines tied to the items at each end (tldraw arrow bindings), so they follow when things move. Plain unless a link asks for an arrowhead. */
function connect(editor: Editor, links: TableLink[]) {
	const added: string[] = [];
	const missing: string[] = [];
	editor.run(() => {
		for (const link of links) {
			const from = shapeOf(editor, link.from), to = shapeOf(editor, link.to);
			if (!from || !to || from.id === to.id) { missing.push(`${link.from}→${link.to}`); continue; }
			const a = editor.getShapePageBounds(from)!.center, b = editor.getShapePageBounds(to)!.center;
			const id = createShapeId();
			editor.createShape<TLArrowShape>({
				id, type: 'arrow', x: a.x, y: a.y,
				props: {
					start: { x: 0, y: 0 }, end: { x: b.x - a.x, y: b.y - a.y }, kind: link.kind ?? 'arc', bend: Math.max(-300, Math.min(300, link.bend ?? 0)),
					color: link.color ?? 'white', dash: link.dash ?? 'draw', arrowheadStart: link.both_ends ? 'arrow' : 'none', arrowheadEnd: link.arrow || link.both_ends ? 'arrow' : 'none',
					richText: toRichText((link.label ?? '').slice(0, 200))
				}
			});
			const end = (terminal: 'start' | 'end', target: TLShape) => ({ type: 'arrow' as const, fromId: id, toId: target.id, props: { terminal, normalizedAnchor: { x: 0.5, y: 0.5 }, isExact: false, isPrecise: false, snap: 'none' as const } });
			editor.createBindings([end('start', from), end('end', to)]);
			added.push(short(id));
		}
	});
	return { added, ...(missing.length ? { not_found: missing } : {}) };
}

/** Room above a map's cards for its heading and the line under it. */
const MAP_HEADER = 200;

/**
 * A map set down whole: heading, cards where the server's layout put them, and the ties between
 * them, sent to the back so every line runs under the cards. Strong ties are solid; likeness is a
 * thin dotted grey. A map with the same key is replaced where it stands.
 */
function addMap(editor: Editor, op: { key: string; title?: string; note?: string; cards: TableMapCard[]; links: TableMapLink[]; at?: { x: number; y: number } }) {
	const mine = (shape: TLShape) => shape.meta?.map === op.key;
	const old = editor.getCurrentPageShapes().filter(mine);
	const rest = editor.getCurrentPageShapes().filter((shape) => !mine(shape) && !shape.parentId.startsWith('shape:') && shape.type !== 'arrow');
	const was = old.length ? editor.getShapePageBounds(old.find((shape) => shape.meta?.mapPart === 'title') ?? old[0]) : undefined;
	const others = rest.map((shape) => editor.getShapePageBounds(shape)).filter((box): box is NonNullable<typeof box> => !!box);
	// Where it was; or where asked; or clear of everything else, underneath; or the middle of an empty table.
	const origin = op.at ?? (was ? { x: was.x, y: was.y } : others.length ? { x: Math.min(...others.map((box) => box.x)), y: Math.max(...others.map((box) => box.maxY)) + 240 } : { x: 0, y: 0 });
	const left = onGrid(origin.x), top = onGrid(origin.y);
	const meta = { map: op.key };
	const cards: TLShapeId[] = [], lines: TLShapeId[] = [];
	editor.markHistoryStoppingPoint('add map');
	editor.run(() => {
		if (old.length) editor.deleteShapes(old.map((shape) => shape.id));
		// The heading is read with the whole map in view, so it grows with the map.
		const wide = Math.max(0, ...op.cards.map((card) => card.x + card.w));
		const big = Math.max(1, Math.min(5, Math.round((wide / 1500) * 4) / 4));
		if (op.title) editor.createShape({ id: createShapeId(), type: 'text', x: left, y: top, meta: { ...meta, mapPart: 'title' }, props: { richText: toRichText(op.title.slice(0, 120)), size: 'xl', autoSize: true, color: 'white', scale: big } });
		if (op.note) editor.createShape({ id: createShapeId(), type: 'text', x: left, y: top + 80 * big, meta, props: { richText: toRichText(op.note.slice(0, 400)), size: 's', autoSize: false, w: 1100, color: 'white', scale: big } });
		const down = op.title || op.note ? onGrid(MAP_HEADER * 0.8 * big) : 0;
		for (const card of op.cards) {
			const id = createShapeId();
			editor.createShape<SiteBlockShape>({ id, type: BLOCK_SHAPE, x: left + onGrid(card.x), y: top + down + onGrid(card.y), props: { ...blockProps(card.block), w: Math.max(40, Math.round(card.w)), h: Math.max(40, Math.round(card.h)) }, meta });
			cards.push(id);
		}
		for (const link of op.links) {
			const from = cards[link.from], to = cards[link.to];
			if (!from || !to || from === to) continue;
			const a = editor.getShapePageBounds(from)!.center, b = editor.getShapePageBounds(to)!.center;
			const id = createShapeId();
			editor.createShape<TLArrowShape>({
				id, type: 'arrow', x: a.x, y: a.y, meta,
				props: {
					start: { x: 0, y: 0 }, end: { x: b.x - a.x, y: b.y - a.y }, kind: 'arc', bend: 0, arrowheadStart: 'none', arrowheadEnd: 'none',
					...(link.strong ? { color: 'white', dash: 'solid', size: 'm' } : { color: 'grey', dash: 'dotted', size: 'm' }),
					richText: toRichText(link.strong ? (link.label ?? '').slice(0, 60) : '')
				}
			});
			const end = (terminal: 'start' | 'end', target: TLShapeId) => ({ type: 'arrow' as const, fromId: id, toId: target, props: { terminal, normalizedAnchor: { x: 0.5, y: 0.5 }, isExact: false, isPrecise: false, snap: 'none' as const } });
			editor.createBindings([end('start', from), end('end', to)]);
			lines.push(id);
		}
		// Lines first in the stack, likeness lowest: cards sit on top of every line.
		if (lines.length) editor.sendToBack(lines);
	});
	editor.selectNone();
	editor.setCurrentTool('select');
	return { cards: cards.map(short), lines: lines.length, replaced: old.length > 0, at: { x: left, y: top } };
}

/** Pen strokes in page units: a path through points, or a loop drawn around an item. */
function draw(editor: Editor, strokes: TableStroke[]) {
	const added: string[] = [];
	editor.run(() => {
		for (const stroke of strokes) {
			let points = (stroke.points ?? []).filter((point) => Number.isFinite(point?.x) && Number.isFinite(point?.y)).slice(0, 500);
			let closed = !!stroke.closed;
			const around = stroke.around ? shapeOf(editor, stroke.around) : undefined;
			let meta = {};
			if (around) {
				const box = editor.getShapePageBounds(around)!;
				meta = { around: short(around.id), center: { x: box.center.x, y: box.center.y } };
				const rx = box.w / 2 + 24, ry = box.h / 2 + 24;
				points = Array.from({ length: 49 }, (_, index) => ({ x: box.center.x + rx * Math.cos((index / 48) * Math.PI * 2), y: box.center.y + ry * Math.sin((index / 48) * Math.PI * 2) }));
				closed = true;
			}
			if (points.length < 2) continue;
			// Straight runs get points along them, so the pen's wobble reads as hand-drawn.
			const dense = points.flatMap((point, index) => {
				const next = points[index + 1];
				if (!next) return [point];
				const steps = Math.max(1, Math.ceil(Math.hypot(next.x - point.x, next.y - point.y) / 16));
				return Array.from({ length: steps }, (_, step) => ({ x: point.x + ((next.x - point.x) * step) / steps, y: point.y + ((next.y - point.y) * step) / steps }));
			});
			const origin = dense[0];
			const id = createShapeId();
			editor.createShape({
				id, type: 'draw', x: origin.x, y: origin.y, meta,
				props: {
					segments: [{ type: 'free', path: b64Vecs.encodePoints(dense.map((point) => ({ x: point.x - origin.x, y: point.y - origin.y, z: 0.5 }))) }],
					isComplete: true, isClosed: closed, isPen: false, color: stroke.color ?? 'white', size: stroke.size ?? 'm'
				}
			});
			added.push(short(id));
		}
	});
	return { added };
}

/**
 * What arrows to newly added blocks start from, given what the blocks were found by. One thing is
 * the start itself; several are put in an area first (the one they already share, when they do),
 * and the arrows start from the area. Things that have since left the table are passed over.
 */
function linkAnchor(editor: Editor, from: string[]): TLShapeId | undefined {
	const anchors = from.map((id) => shapeOf(editor, id)).filter((shape): shape is TLShape => !!shape && shape.type !== 'arrow');
	if (!anchors.length) return undefined;
	let anchor = anchors[0].id;
	if (anchors.length > 1) {
		const parent = anchors[0].parentId;
		const shared = anchors.every((shape) => shape.parentId === parent) ? editor.getShape(parent as TLShapeId) : undefined;
		// The area made the last time is used again while it holds just these things.
		const same = shared?.type === 'frame' && editor.getSortedChildIdsForParent(shared.id).filter((id) => editor.getShape(id)?.type !== 'arrow').length === anchors.length;
		anchor = same ? shared!.id : (`shape:${frame(editor, { op: 'frame', name: '', ids: anchors.map((shape) => short(shape.id)) }).added[0]}` as TLShapeId);
	}
	return anchor;
}

/** A named frame: around items (which move into it), or empty at a place. */
function frame(editor: Editor, op: Extract<TableOp, { op: 'frame' }>) {
	const inside = op.ids?.length ? shapesFor(editor, op.ids) : [];
	const pad = 40;
	const around = inside.length ? editor.getShapesPageBounds(inside.map((shape) => shape.id)) : null;
	const x = around ? onGrid(around.x - pad) : onGrid(op.at?.x ?? editor.getViewportPageBounds().center.x - 200);
	const y = around ? onGrid(around.y - pad) : onGrid(op.at?.y ?? editor.getViewportPageBounds().center.y - 150);
	const w = around ? Math.ceil((around.w + pad * 2) / GRID) * GRID : Math.max(120, op.w ?? 400);
	const h = around ? Math.ceil((around.h + pad * 2) / GRID) * GRID : Math.max(120, op.h ?? 300);
	const id = createShapeId();
	editor.run(() => {
		editor.createShape({ id, type: 'frame', x, y, props: { w, h, name: op.name.slice(0, 120), color: op.color ?? 'white' } });
		if (inside.length) editor.reparentShapes(inside, id);
		// A frame is drawn under what it holds, and under arrows that cross it.
		editor.sendToBack([id]);
	});
	return { added: [short(id)], holds: inside.map((shape) => short(shape.id)) };
}

/** New text for notes, text, arrow labels and frame names, and new colours. */
function edit(editor: Editor, edits: Extract<TableOp, { op: 'edit' }>['edits']) {
	const updates = edits.flatMap(({ id, text, color }) => {
		const shape = shapeOf(editor, id);
		if (!shape || editor.isShapeOfType(shape, BLOCK_SHAPE)) return [];
		const props: Record<string, unknown> = {};
		if (text !== undefined) {
			if (shape.type === 'frame') props.name = text.slice(0, 120);
			else if ('richText' in shape.props) props.richText = written(text.slice(0, 2000));
		}
		if (color && 'color' in shape.props) props.color = color;
		return Object.keys(props).length ? [{ id: shape.id, type: shape.type, props } as TLShapePartial] : [];
	});
	editor.updateShapes(updates);
	return { edited: updates.length };
}

/** Blocks drawn again as other blocks, where they stand: the same card with a different link. Size and tag ref stay. */
function setBlocks(editor: Editor, blocks: Extract<TableOp, { op: 'set_blocks' }>['cards']) {
	const skipped: string[] = [];
	const updates = blocks.flatMap(({ id, block }) => {
		const shape = shapeOf(editor, id);
		if (!shape || !editor.isShapeOfType(shape, BLOCK_SHAPE)) { skipped.push(id); return []; }
		const current = shape as SiteBlockShape;
		const { w: _w, h: _h, hideMeta: _hideMeta, ...props } = blockProps({ ...block, ref: block.ref ?? (current.props.ref || undefined) });
		return [{ id: current.id, type: BLOCK_SHAPE, props, meta: isClipping(block) ? current.meta : { ...current.meta, fit: true } } as TLShapePartial];
	});
	editor.updateShapes(updates);
	return { relinked: updates.length, ...(skipped.length ? { skipped } : {}) };
}

async function performOp(editor: Editor, op: Parameters<TableApi['perform']>[0], api: TableApi): Promise<unknown> {
	switch (op.op) {
		case 'read': {
			const shapes = editor.getCurrentPageShapesSorted();
			return { items: shapes.map((shape) => itemOf(editor, shape)), selected: editor.getSelectedShapeIds().map((id) => id.replace(/^shape:/, '')), issues: issuesOf(editor) };
		}
		case 'look':
			return look(editor, op.ids);
		case 'add_blocks':
			return changed(editor, { added: api.addBlocks(op.blocks, op.at, { columns: op.columns ?? Math.min(op.blocks.length, 4), page: !!op.at, sizes: op.sizes, plain: op.plain }).map((id) => id.replace(/^shape:/, '')) });
		case 'add_map': {
			const made = addMap(editor, op);
			const issues = await settled(editor);
			return { ...made, ...(issues.overlaps.length ? { overlaps: issues.overlaps.length } : { layout: 'no overlaps' }) };
		}
		case 'add_note': {
			const id = createShapeId();
			const text = written(op.text.slice(0, 2000));
			editor.markHistoryStoppingPoint('add note');
			// Long text reads better as a wrapped text card than a sticky note, which shrinks its type to fit.
			const color = op.color ? { color: op.color } : {};
			if (op.style === 'text') editor.createShape({ id, type: 'text', x: 0, y: 0, props: { richText: text, autoSize: false, w: Math.max(160, Math.min(800, op.w ?? 360)), ...color } });
			else editor.createShape({ id, type: 'note', x: 0, y: 0, props: { richText: text, ...color } });
			placeNew(editor, id, op);
			const report = await changed(editor, {});
			const bounds = editor.getShapePageBounds(id)!;
			return { added: [{ id: id.replace(/^shape:/, ''), x: Math.round(bounds.x), y: Math.round(bounds.y), w: Math.round(bounds.w), h: Math.round(bounds.h) }], ...report };
		}
		case 'add_shape': {
			const id = createShapeId();
			const side = (value: number | undefined) => Math.max(40, Math.min(1200, onGrid(value ?? 200)));
			editor.markHistoryStoppingPoint('add shape');
			editor.createShape({ id, type: 'geo', x: 0, y: 0, props: { geo: op.shape as TLGeoShapeGeoStyle, w: side(op.w), h: side(op.h ?? op.w), ...(op.text ? { richText: toRichText(op.text.slice(0, 400)) } : {}), ...(op.color ? { color: op.color } : {}) } });
			placeNew(editor, id, op);
			const bounds = editor.getShapePageBounds(id)!;
			return changed(editor, { added: [{ id: short(id), x: Math.round(bounds.x), y: Math.round(bounds.y), w: Math.round(bounds.w), h: Math.round(bounds.h) }] });
		}
		case 'add_notes': {
			const ids = addNotes(editor, op);
			return changed(editor, { added: ids.map((id) => short(id)) });
		}
		case 'move': {
			editor.markHistoryStoppingPoint('move');
			const shapes = new Map(shapesFor(editor, op.moves.map((move) => move.id)).map((shape) => [shape.id.replace(/^shape:/, ''), shape]));
			// How far each moved shape travels on the page; parents are worked out before what they hold.
			const travel = new Map<TLShapeId, { x: number; y: number }>();
			const depth = (move: { id: string }) => { const shape = shapes.get(move.id.replace(/^shape:/, '')); return shape ? editor.getShapeAncestors(shape).length : 0; };
			const updates = op.moves.toSorted((a, b) => depth(a) - depth(b)).flatMap((move) => {
				const shape = shapes.get(move.id.replace(/^shape:/, ''));
				if (!shape) return [];
				const resizable = editor.isShapeOfType(shape, BLOCK_SHAPE) || shape.type === 'text';
				const props = resizable && (move.w || move.h) ? { props: { ...(move.w ? { w: onGrid(move.w) } : {}), ...(move.h && shape.type !== 'text' ? { h: onGrid(move.h) } : {}), ...(shape.type === 'text' ? { autoSize: false } : {}) } } : {};
				const bounds = editor.getShapePageBounds(shape);
				if (!bounds) return [];
				// A frame named along with what it holds carries those items with it: they move only the rest of the way.
				const carrier = editor.getShapeAncestors(shape).reverse().find((ancestor) => travel.has(ancestor.id));
				const carried = carrier ? travel.get(carrier.id)! : { x: 0, y: 0 };
				const go = { x: move.x === undefined ? carried.x : onGrid(move.x) - bounds.x, y: move.y === undefined ? carried.y : onGrid(move.y) - bounds.y };
				travel.set(shape.id, go);
				const by = inParent(editor, shape, { x: go.x - carried.x, y: go.y - carried.y });
				return [{ id: shape.id, type: shape.type, x: shape.x + by.x, y: shape.y + by.y, ...props } as TLShapePartial];
			});
			editor.animateShapes(updates, ANIMATION);
			return changed(editor, { moved: updates.length });
		}
		case 'arrange':
			return arrangeOp(editor, op);
		case 'align': {
			const shapes = outermost(editor, shapesFor(editor, op.ids).filter(SOLID));
			if (shapes.length < 2) return { aligned: 0, note: 'Name at least two items.' };
			editor.markHistoryStoppingPoint('align');
			if (op.align) editor.alignShapes(shapes, op.align);
			if (op.distribute && shapes.length > 2) editor.distributeShapes(shapes, op.distribute);
			return changed(editor, { aligned: shapes.length });
		}
		case 'tidy': {
			const shapes = outermost(editor, shapesFor(editor, op.ids).filter(SOLID));
			editor.markHistoryStoppingPoint('tidy');
			const moved = place(editor, tidyLayout(boxesOf(editor, shapes)));
			if (moved) await wait();
			// Arrows among them run again where things now stand: ends fanned out, curves around cards in the way, labels apart.
			const cards = shapes.flatMap((shape) => (shape.type === 'frame' || shape.type === 'group' ? [shape, ...editor.getSortedChildIdsForParent(shape.id).map((id) => editor.getShape(id)!)] : [shape])).filter((shape) => shape.type !== 'frame' && shape.type !== 'group');
			return changed(editor, { moved, arrows_routed: reroute(editor, cards) });
		}
		case 'connect':
			if (!quiet) editor.markHistoryStoppingPoint('connect');
			return changed(editor, connect(editor, op.links));
		case 'draw':
			editor.markHistoryStoppingPoint('draw');
			return draw(editor, op.strokes);
		case 'frame':
			editor.markHistoryStoppingPoint('frame');
			return changed(editor, frame(editor, op));
		case 'group': {
			const shapes = shapesFor(editor, op.ids);
			if (shapes.length < 2) return { grouped: 0, note: 'Name at least two items.' };
			const id = createShapeId();
			editor.markHistoryStoppingPoint('group');
			editor.groupShapes(shapes, { groupId: id, select: false });
			return { group: short(id), holds: shapes.map((shape) => short(shape.id)) };
		}
		case 'ungroup': {
			const shapes = shapesFor(editor, op.ids).filter((shape) => shape.type === 'group' || shape.type === 'frame');
			editor.markHistoryStoppingPoint('ungroup');
			const groups = shapes.filter((shape) => shape.type === 'group');
			if (groups.length) editor.ungroupShapes(groups, { select: false });
			// A frame lets go of what it holds and goes.
			for (const shape of shapes.filter((shape) => shape.type === 'frame')) {
				editor.reparentShapes(editor.getSortedChildIdsForParent(shape.id), editor.getCurrentPageId());
				editor.deleteShapes([shape.id]);
			}
			return { ungrouped: shapes.length };
		}
		case 'set_blocks':
			editor.markHistoryStoppingPoint('relink');
			return changed(editor, setBlocks(editor, op.cards));
		case 'edit':
			editor.markHistoryStoppingPoint('edit');
			return changed(editor, edit(editor, op.edits));
		case 'remove': {
			const shapes = shapesFor(editor, op.ids);
			if (!op.ids.length) return { removed: 0 };
			editor.markHistoryStoppingPoint('remove');
			editor.deleteShapes(shapes);
			return { removed: shapes.length };
		}
		case 'select': {
			const shapes = shapesFor(editor, op.ids);
			editor.select(...shapes.map((shape) => shape.id));
			// The view does as the camera is set: following, it goes to the selection.
			if (!shapes.length || op.zoom === false) return { selected: shapes.length };
			if (cameraOf(editor) === 'follow') editor.zoomToSelection({ animation: { duration: 320 } });
			else bring(editor, shapes.map((shape) => shape.id));
			return { selected: shapes.length };
		}
	}
}

/**
 * Turns the plain link blocks an older table saved for the site's posts and Casey's Are.na channels
 * into the rich blocks they stand for (`richerBlock`), where they stand, keeping their width. A post
 * grows to fit itself, as one just added does. Kept out of undo: it is a repair, not an edit.
 */
export async function upgradeLinkBlocks(editor: Editor, richer: typeof richerBlock = richerBlock): Promise<number> {
	const links = [...editor.getCurrentPageShapeIds()]
		.map((id) => editor.getShape(id))
		.filter((shape): shape is SiteBlockShape => !!shape && editor.isShapeOfType(shape, BLOCK_SHAPE) && (shape as SiteBlockShape).props.kind === 'link');
	const upgrades = await Promise.all(links.map(async (shape) => ({ shape, block: await richer(blockOf(shape.props)).catch(() => null) })));
	let count = 0;
	editor.run(
		() => {
			for (const { shape, block } of upgrades) {
				const current = editor.getShape<SiteBlockShape>(shape.id);
				if (!block || !current || current.props.kind !== 'link' || current.props.url !== shape.props.url) continue;
				const { w: _w, h: _h, hideMeta: _hideMeta, ...props } = blockProps(block);
				editor.updateShape<SiteBlockShape>({ id: current.id, type: BLOCK_SHAPE, props, meta: isClipping(block) ? current.meta : { ...current.meta, fit: true } });
				count++;
			}
		},
		{ history: 'ignore' }
	);
	return count;
}


/**
 * Links pasted or dropped on the table. A link straight to a picture is set down as the picture;
 * the rest are link blocks, side by side (four to a row), which then take the title, the line about
 * it and the site name their page gives (`/api/unfurl`) in place of their address. That last part
 * is kept out of undo, as `upgradeLinkBlocks` is: undoing the paste takes the block away whole.
 */
async function pasteLinks(editor: Editor, urls: string[], point?: { x: number; y: number }): Promise<void> {
	const api = apiFor(editor);
	const pictures = urls.filter(pictureLink);
	const blocks = (await Promise.all(urls.filter((url) => !pictureLink(url)).map((url) => linkedBlock(url, [], location.origin)))).filter((block): block is Block => !!block);
	const ids = (blocks.length ? api.addBlocks(blocks, point ? editor.pageToScreen(point) : undefined, { columns: Math.min(blocks.length, 4) }) : []) as TLShapeId[];
	for (const url of pictures) if (!(await pastePicture(editor, url, point))) {
		const block = linkBlockOf(url);
		if (block) ids.push(...(api.addBlocks([block], undefined, { near: blocks[0] }) as TLShapeId[]));
	}
	await fillLinkCards(editor, ids);
}

/**
 * Plain link blocks just set down take what their page says of itself (`/api/unfurl`): its title, the
 * line about it, its site, and the picture it shares in place of a screenshot, so a link added from a
 * page's pieces or pasted reads as a saved page's card does. Kept out of undo: undoing the adding
 * takes the block away whole.
 */
async function fillLinkCards(editor: Editor, ids: TLShapeId[]): Promise<void> {
	await Promise.all(ids.map(async (id) => {
		const shape = editor.getShape<SiteBlockShape>(id);
		if (!shape || !plainLink(blockOf(shape.props))) return;
		const block = cardBlock(blockOf(shape.props), (await linkCard(shape.props.url)) ?? { url: shape.props.url });
		const now = editor.getShape<SiteBlockShape>(id);
		// Changed meanwhile, by hand or by someone else: theirs stands.
		if (!block || !now || now.props.url !== shape.props.url || now.props.title !== shape.props.title || now.props.excerpt !== shape.props.excerpt || now.props.image !== shape.props.image) return;
		editor.run(() => editor.updateShape<SiteBlockShape>({ id, type: BLOCK_SHAPE, props: { title: block.title, meta: block.meta ?? '', excerpt: block.excerpt ?? '', image: block.image ?? '' }, meta: { ...now.meta, fit: true } }), { history: 'ignore' });
	}));
}

const linkBlockOf = (url: string) => linkBlock(url, location.origin);

/** A bookmark as a link block, under the name it was saved with. */
function bookmarkBlock(bookmark: Bookmark): Block | null {
	const block = linkBlockOf(bookmark.url);
	return block && bookmark.title && bookmark.title !== bookmark.url ? { ...block, title: bookmark.title } : block;
}

/** Past this many, a bookmarks file is set down as its first this many: a table isn't a browser's whole history. */
export const BOOKMARKS_MAX = 1000;

/**
 * Bookmarks brought from a browser (`$lib/bookmarks`), set down as they were kept. Links alone are
 * link blocks side by side, four to a row, as pasted links are; folders are an outline, each
 * folder's name a heading with arrows to the links and folders in it, laid out as a pasted Markdown
 * outline is (`addOutline`). Links keep the names they were saved with, so their pages aren't asked.
 */
async function addBookmarks(editor: Editor, folder: BookmarkFolder, point?: { x: number; y: number }): Promise<void> {
	const api = apiFor(editor);
	const kept = firstBookmarks(folder, BOOKMARKS_MAX);
	if (!hasFolders(kept)) {
		const blocks = allBookmarks(kept).map(bookmarkBlock).filter((block): block is Block => !!block);
		if (blocks.length) api.addBlocks(blocks, point ? editor.pageToScreen(point) : undefined, { columns: Math.min(blocks.length, 4) });
		return;
	}
	const depth = new Map<string, number>();
	await addOutline(editor, { openSpot, perform: (op) => api.perform(op) }, bookmarkNodes(kept).map((node) => {
		depth.set(node.id, node.parent ? (depth.get(node.parent) ?? 0) + 1 : 0);
		return {
			id: node.id,
			parent: node.parent,
			make: (id, x, y) => {
				if (node.folder !== undefined) {
					const level = Math.min(2 + depth.get(node.id)!, 4);
					editor.createShape<TLTextShape>({ id, type: 'text', x, y, props: { richText: { type: 'doc', content: [{ type: 'heading', attrs: { level }, content: [{ type: 'text', text: node.folder }] }] } as unknown as TLTextShape['props']['richText'], autoSize: true } });
					return;
				}
				const block = bookmarkBlock(node.bookmark!);
				if (block) editor.createShape<SiteBlockShape>({ id, type: BLOCK_SHAPE, x, y, props: blockProps(block), meta: arrivalMeta(block, false) });
			}
		};
	}), point, 'paste bookmarks');
}

/** Bookmarks in what was pasted or dropped, as text and HTML: a bookmarks file or a copy of one. */
function pastedBookmarks(text: string, html?: string): BookmarkFolder | null {
	if (html) {
		const read = readBookmarks(html);
		if (read) return read;
	}
	return isBookmarkFile(text) ? readBookmarks(text) : null;
}

/**
 * A picture's address set down as the picture: fetched and kept on the site as a file dropped
 * from this device is, or, where its host won't let it be fetched from here, shown from where it
 * is. Answers false when it isn't a picture after all.
 */
async function pastePicture(editor: Editor, url: string, point?: { x: number; y: number }): Promise<boolean> {
	try {
		const response = await fetch(url, { mode: 'cors', credentials: 'omit' });
		const blob = response.ok ? await response.blob() : null;
		if (blob && blob.type.startsWith('image/')) {
			const name = decodeURIComponent(new URL(url).pathname.split('/').pop() || 'picture');
			await editor.putExternalContent({ type: 'files', files: [new File([blob], name, { type: blob.type })], point });
			return true;
		}
	} catch {
		// Its host doesn't share it with other sites: it is shown from where it is.
	}
	const size = await new Promise<{ w: number; h: number } | null>((resolve) => {
		const image = new Image();
		image.onload = () => resolve(image.naturalWidth && image.naturalHeight ? { w: image.naturalWidth, h: image.naturalHeight } : null);
		image.onerror = () => resolve(null);
		image.src = url;
	});
	if (!size) return false;
	const assetId = AssetRecordType.createId();
	const id = createShapeId();
	const beside = !point ? editor.getOnlySelectedShape() : undefined;
	editor.markHistoryStoppingPoint('paste picture');
	editor.run(() => {
		editor.createAssets([{ id: assetId, typeName: 'asset', type: 'image', meta: {}, props: { name: decodeURIComponent(new URL(url).pathname.split('/').pop() || 'picture'), src: url, w: size.w, h: size.h, mimeType: null, isAnimated: /\.gif$/i.test(new URL(url).pathname) } }]);
		const at = point ?? editor.getViewportPageBounds().center;
		editor.createShape<TLImageShape>({ id, type: 'image', x: at.x - size.w / 2, y: at.y - size.h / 2, props: { assetId, w: size.w, h: size.h } });
	});
	settlePictures(editor, [id], { pasted: !point, beside: beside?.type === 'image' ? undefined : beside?.id });
	return true;
}

/** Pictures set down wider than this are drawn this wide: a screenshot comes at the screen's size, or twice it from a sharp screen. */
export const PICTURE_WIDTH = 560;

/**
 * Pictures just set down on the table: drawn no wider than `PICTURE_WIDTH`, and, when pasted
 * rather than dropped at a place, moved to open space instead of over what is in view. With one
 * thing selected as they were pasted, they go beside it, and a note or text block is joined to
 * them by a line (in mind map mode, the tree is set out again with them in it). They are selected.
 */
function settlePictures(editor: Editor, ids: TLShapeId[], { pasted, beside }: { pasted: boolean; beside?: TLShapeId }) {
	const anchor = beside && editor.getShape(beside);
	const joins = !!anchor && (anchor.type === 'note' || anchor.type === 'text');
	editor.run(() => {
		for (const id of ids) {
			const shape = editor.getShape<TLImageShape>(id);
			if (!shape || shape.props.w <= PICTURE_WIDTH) continue;
			const w = PICTURE_WIDTH, h = Math.round((shape.props.h * PICTURE_WIDTH) / shape.props.w);
			// Smaller about its middle, where it was set down.
			editor.updateShape<TLImageShape>({ id, type: 'image', x: shape.x + (shape.props.w - w) / 2, y: shape.y + (shape.props.h - h) / 2, props: { w, h } });
		}
		if (!pasted) return;
		const bounds = editor.getShapesPageBounds(ids);
		if (!bounds) return;
		const spot = openSpot(editor, { w: bounds.w, h: bounds.h }, anchor ? anchor.id : undefined, ids);
		const by = { x: spot.x - bounds.x, y: spot.y - bounds.y };
		editor.updateShapes(ids.map((id) => {
			const shape = editor.getShape(id)!;
			return { id, type: shape.type, x: shape.x + by.x, y: shape.y + by.y };
		}));
		if (joins) connect(editor, ids.map((id) => ({ from: short(anchor!.id), to: short(id) })));
	});
	if (joins) dropLinks.layOut?.(editor, anchor!.id);
	editor.select(...ids.filter((id) => editor.getShape(id)));
	const placed = editor.getShapesPageBounds(ids);
	if (placed && !editor.getViewportPageBounds().contains(placed)) editor.centerOnPoint(placed.center, { animation: { duration: 220 } });
}

/** ⌘D copies what is selected, as the Duplicate button does (tldraw's own keys go with its hidden menus). */
function installDuplicateKey(editor: Editor, api: TableApi): () => void {
	const container = editor.getContainer();
	const onKey = (event: KeyboardEvent) => {
		if (event.key.toLowerCase() !== 'd' || !(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey || event.isComposing) return;
		const target = event.target as HTMLElement | null;
		// The canvas, or nothing in particular: never a field or a menu elsewhere, nor a block being written in.
		if (target && !container.contains(target) && target !== document.body && target !== document.documentElement) return;
		if (editor.getEditingShapeId() || editor.getIsReadonly() || !editor.getSelectedShapeIds().length) return;
		event.preventDefault();
		event.stopPropagation();
		api.selectionAction('duplicate');
	};
	window.addEventListener('keydown', onKey, true);
	return () => window.removeEventListener('keydown', onKey, true);
}

/**
 * Auto layout: while the table's document asks for one (`autoLayoutOf`), the whole table is laid
 * out again after anything that takes up room is added, or an arrow comes to join two things (one
 * drawn between them, or an end moved onto another), by a person or the chat. It waits for a quiet
 * moment: nothing being dragged, drawn or typed, and no more arriving.
 */
function keepLaidOut(editor: Editor, api: TableApi) {
	let timer: ReturnType<typeof setTimeout> | undefined;
	let running = false;
	/** Something that takes up room arrived since the last layout. */
	let added = false;
	/** Arrows whose ends changed since the last layout; one only counts once it joins two things. */
	const tied = new Set<TLShapeId>();
	const busy = () => running || editor.inputs.getIsPointing() || editor.inputs.getIsDragging() || !!editor.getEditingShapeId();
	const joins = (arrow: TLShapeId) => {
		const ends = new Map(editor.getBindingsFromShape(arrow, 'arrow').map((binding) => [(binding.props as { terminal?: string }).terminal, binding.toId]));
		const start = ends.get('start'), end = ends.get('end');
		return !!start && !!end && start !== end;
	};
	const run = async () => {
		const op = layoutOp(autoLayoutOf(editor.getDocumentSettings().meta) ?? '', 'table', []);
		if (!op) return;
		if (busy()) return void (timer = setTimeout(run, 400));
		const due = added || [...tied].some(joins);
		added = false;
		tied.clear();
		if (!due) return;
		running = true;
		try { await api.perform(op); } finally { running = false; }
		// Laid out after the chat or a voice note added something: the view goes where that went.
		bringLast(editor);
	};
	const stop = editor.store.listen(
		({ changes }) => {
			// Mind map mode sets its own trees out as they change.
			if (running || !autoLayoutOf(editor.getDocumentSettings().meta) || mindMapOf(editor.getDocumentSettings().meta)) return;
			let due = false;
			if (Object.values(changes.added).some((record) => record.typeName === 'shape' && SOLID(record as TLShape))) due = added = true;
			const ends = [...Object.values(changes.added), ...Object.values(changes.updated).filter(([from, to]) => from.typeName === 'binding' && from.toId !== (to as TLBinding).toId).map(([, to]) => to)];
			for (const record of ends) {
				if (record.typeName !== 'binding' || record.type !== 'arrow') continue;
				tied.add(record.fromId);
				due = true;
			}
			if (!due) return;
			clearTimeout(timer);
			timer = setTimeout(run, 400);
		},
		{ scope: 'document', source: 'user' }
	);
	return () => { stop(); clearTimeout(timer); };
}

/** tldraw stops adding things at 4,000 a page unless told otherwise. */
const OPTIONS: Partial<TldrawOptions> = {
	maxShapesPerPage: 20_000,
	// A copy's plain text is the selection as an outline in Markdown (`./copyOutline`); its shapes are copied as tldraw copies them.
	async onBeforeCopyToClipboard({ editor, content, operation }) {
		if (!(await writeCopy(editor, content))) return;
		if (operation === 'cut' && !editor.getIsReadonly()) {
			editor.markHistoryStoppingPoint('cut');
			editor.deleteShapes(editor.getSelectedShapeIds());
		}
		// Written: tldraw's own copy would write over it.
		return false;
	}
};

/** A table's canvas: tldraw without its own interface, drawn in the site's colours. */
export function TableEditor({ document, editable, embedded = false, licenseKey, keeper, onChange, onReady, onMenu, onTap, onLicense }: TableEditorProps) {
	// Read when a press is heard, so a new handler doesn't remake the canvas.
	const menuNow = useRef(onMenu);
	menuNow.current = onMenu;
	const tapNow = useRef(onTap);
	tapNow.current = onTap;
	// The owner may be known only after the canvas is made: the store asks each time.
	const keeperNow = useRef(keeper);
	keeperNow.current = keeper;
	const assets = useMemo(() => tableAssetStore(() => keeperNow.current), []);
	const onMount = useCallback(
		(editor: Editor) => {
			// tldraw's own verdict on the key for this host, which is what decides whether the canvas stays up.
			const license = (editor as Editor & { licenseManager?: { state: { get(): string } } }).licenseManager;
			const stopLicense = license ? react('licence', () => {
				const state = license.state.get();
				if (state !== 'pending') onLicense?.(state === 'unlicensed-production' || state === 'expired');
			}) : () => {};
			editor.user.updateUserPreferences({ colorScheme: 'dark' });
			// A dot grid that blocks, notes and drawings snap to, for everyone who sees the table.
			editor.updateInstanceState({ isGridMode: true });
			if (editor.getDocumentSettings().gridSize !== GRID) editor.updateDocumentSettings({ gridSize: GRID });
			// Notes and text read in the site's sans, in white.
			editor.setStyleForNextShapes(DefaultFontStyle, 'sans');
			editor.setStyleForNextShapes(DefaultColorStyle, 'white');
			// A line drawn with the arrow tool joins things without pointing; arrowheads are set on a selected line.
			editor.setStyleForNextShapes(ArrowShapeArrowheadStartStyle, 'none');
			editor.setStyleForNextShapes(ArrowShapeArrowheadEndStyle, 'none');
			// A table saved with items outside their frame (hidden by it) is put right as it opens,
			// and areas that stack what they hold are put in order (a table changed while no canvas was open).
			const areaStacks = installAreaStacks(editor);
			editor.run(() => { areaStacks.settle(); wrapFrames(editor); }, { history: 'ignore' });
			// Arrows kept far from where they are drawn (tables saved before their places followed them) are brought home.
			homeArrows(editor);
			const offArrowHomes = installArrowHomes(editor);
			if (editor.getCurrentPageShapeIds().size) editor.zoomToFit({ animation: { duration: 0 } });
			else editor.resetZoom();

			// Blocks open on double-click through their shape util; a read-only table skips shape
			// double-clicks, so it opens them here.
			const offEvent = (info: TLEventInfo) => {
				if (info.type !== 'click' || info.name !== 'double_click' || info.phase !== 'down' || !editor.getIsReadonly()) return;
				const shape = editor.getShapeAtPoint(editor.screenToPage(info.point), { hitInside: true });
				if (shape && editor.isShapeOfType(shape, BLOCK_SHAPE)) openBlock(shape as SiteBlockShape);
			};
			editor.on('event', offEvent);

			// A pasted or dropped URL becomes a link block, or a site link for this site's pages
			// (`pasteLinks`). Several pasted at once arrive one at a time, and are set down together.
			let pasting: { url: string; point?: { x: number; y: number } }[] = [];
			let gathering = false;
			editor.registerExternalContentHandler('url', async ({ url, point }) => {
				// Links a blank line apart reach here as one (an address drops line breaks): they are taken apart again.
				// Bookmarks copied in Chrome's bookmark manager reach here as one too when a bookmarklet is among them: it is left out.
				for (const one of pastedLinks(url) ?? bookmarkLines(url) ?? [url]) pasting.push({ url: one, point });
				if (gathering) return;
				gathering = true;
				await new Promise((resolve) => setTimeout(resolve, 0));
				const links = pasting;
				pasting = [];
				gathering = false;
				await pasteLinks(editor, links.map((link) => link.url), links[0].point);
			});

			// While an old version is shown, the canvas isn't the table: whatever tidies it then is not a change to save.
			// The whole canvas is read when it is saved, not at each change: a drag is a change a frame.
			let read: unknown, stale = true;
			const current = () => {
				if (stale) { read = versionViews.get(editor)?.live ?? getSnapshot(editor.store).document; stale = false; }
				return read;
			};
			const stop = editor.store.listen(() => { if (!versionViews.has(editor)) { stale = true; onChange?.(current); } }, { scope: 'document', source: 'user' });
			const api = apiFor(editor);
			// Pasted or dropped Markdown, as text or as .md files, becomes a tree: a block per heading and
			// list item, arrows from each to what it sits under. Other text and files go tldraw's own way.
			// (tldraw keeps its handlers on the editor but leaves them out of its types.)
			const theirs = (editor as unknown as { externalContentHandlers: { files?: ((content: { type: 'files'; files: File[]; point?: { x: number; y: number } }) => unknown) | null } }).externalContentHandlers.files;
			editor.registerExternalContentHandler('text', async (content) => {
				// Links alone, a blank line or more apart (which tldraw reads as words), are links all the same.
				// A bookmarks export, as a file's source or the page copied from the browser.
				const bookmarks = pastedBookmarks(content.text, content.html);
				if (bookmarks) return void (await addBookmarks(editor, bookmarks, content.point));
				// Bookmarks copied in Chrome's bookmark manager: a link a line, bookmarklets left out.
				const links = pastedLinks(content.text) ?? bookmarkLines(content.text);
				if (links) return void (await pasteLinks(editor, links, content.point));
				// A plain outline (indented lines, or bullets Markdown doesn't read) is a tree as Markdown is.
				const outline = looksLikeMarkdown(content.text) ? content.text : plainOutline(content.text);
				if (outline) await api.addMarkdown(outline, content.point);
				else await defaultHandleExternalTextContent(editor, content);
			});
			editor.registerExternalContentHandler('files', async (content) => {
				let at = content.point;
				// An exported bookmarks file (Netscape bookmark HTML, as Chrome, Firefox and Safari write it).
				const exports = new Set<File>();
				for (const file of content.files.filter(mayBeBookmarkFile)) {
					const bookmarks = isBookmarkFile(await file.slice(0, 2000).text()) ? readBookmarks(await file.text()) : null;
					if (!bookmarks) continue;
					exports.add(file);
					await addBookmarks(editor, bookmarks, at);
					at = undefined;
				}
				const others = content.files.filter((file) => !exports.has(file));
				const written = others.filter(isMarkdownFile), rest = others.filter((file) => !isMarkdownFile(file));
				for (const file of written) {
					const made = await api.addMarkdown(await file.text(), at);
					// The next file's tree goes to the right of this one.
					const bounds = made.length ? editor.getShapesPageBounds(made.map((id) => `shape:${id}` as TLShapeId)) : undefined;
					if (bounds) at = { x: bounds.maxX + GRID * 4, y: bounds.y };
				}
				if (!rest.length) return;
				// Pictures let go over a block make an area of it (or join a sticky, in mind map mode) once they are on the table.
				const onto = editable && content.point ? dropTarget(editor, content.point, [], dropLinks)?.id : undefined;
				// A picture pasted while one thing is selected goes beside it (a screenshot taken while writing a note).
				const beside = !content.point ? editor.getOnlySelectedShape() : undefined;
				const before = new Set(editor.getCurrentPageShapeIds());
				await theirs?.({ ...content, files: rest });
				const made = [...editor.getCurrentPageShapeIds()].filter((id) => !before.has(id) && editor.getShape(id)?.type === 'image');
				if (!made.length) return;
				settlePictures(editor, made, { pasted: !content.point, beside: beside?.type === 'image' ? undefined : beside?.id });
				if (onto) dropOnto(editor, made, onto, dropLinks);
			});
			const stopLayout = editable ? keepLaidOut(editor, api) : () => {};
			if (editable) clipChoices.set(editor, installClipSelection(editor, () => void api.clipSelection()));
			onReady?.(api);
			// Read-only once the page has set anything out, so a seeded table can still be shown to visitors.
			editor.updateInstanceState({ isReadonly: !editable });
			if (editable) void upgradeLinkBlocks(editor);
			// Pictures a table still holds inside itself are moved to the site.
			if (editable && keeperNow.current) void keepInlineFiles(editor, keeperNow.current).then(() => keeperNow.current && noteKeptFiles(editor, keeperNow.current));
			// Text blocks combine when one is dropped on another, and divide on Enter.
			const offText = editable ? installTextBlocks(editor, { pushAside }) : undefined;
			const offFollow = editable ? installVoiceFollow(editor) : () => {};
			const offMind = editable
				? installMindMap(editor, {
						on: () => mindMapOf(editor.getDocumentSettings().meta),
						layOut: layOutTree,
						tie: (_editor, from, to) => { const made = connect(editor, [{ from: short(from), to: short(to) }]).added[0]; return made ? (`shape:${made}` as TLShapeId) : undefined; },
						openSpot,
						reveal
					})
				: undefined;
			const offCopyKey = editable ? installDuplicateKey(editor, api) : undefined;
			const offNotes = editable ? joinNotesFromEdges(editor) : undefined;
			const offStray = editable ? removeStrayArrows(editor) : undefined;
			const offDrops = editable ? installDropLinks(editor, dropLinks) : undefined;
			const offPress = editable ? installLongPressMenu(editor, (point) => menuNow.current?.(point)) : undefined;
			const offTap = editable && !embedded ? installBackgroundTap(editor, (tap) => tapNow.current?.(tap)) : undefined;
			if (embedded) {
				editor.setCameraOptions({ wheelBehavior: 'none' });
				editor.setCurrentTool('hand');
			}
			return () => {
				offCopyKey?.();
				// What is still waiting to be saved is read now, while the canvas is whole.
				current();
				stop();
				areaStacks.off();
				offArrowHomes();
				offText?.();
				offMind?.();
				offNotes?.();
				stopLicense();
				offFollow();
				offDrops?.();
				offPress?.();
				offTap?.();
				offStray?.();
				stopLayout();
				clipChoices.get(editor)?.stop();
				clipChoices.delete(editor);
				editor.off('event', offEvent);
			};
		},
		[editable, embedded, onChange, onReady, onLicense]
	);

	const snapshot = document ? ({ document } as unknown as TLEditorSnapshot) : undefined;
	return <Tldraw hideUi options={OPTIONS} getShapeVisibility={mindDragVisibility} assets={assets} shapeUtils={shapeUtils} overlayUtils={overlayUtils} components={components} overrides={canvasCommandOverrides} snapshot={snapshot} licenseKey={licenseKey} onMount={onMount} />;
}

/** The easing running on each block's height: a newer one takes over from an older. */
const easing = new Map<TLShapeId, number>();

/**
 * Eases a block's height to `to`, quickly at first and settling, moving what is under it down as it
 * grows (`growShape`): a screenshot's place zooms to its picture's size rather than jumping.
 */
function easeHeight(editor: Editor, id: TLShapeId, to: number, ms = 700) {
	const from = editor.getShape<SiteBlockShape>(id)?.props.h;
	if (from === undefined || Math.abs(from - to) < 1) return;
	const run = (easing.get(id) ?? 0) + 1;
	easing.set(id, run);
	const still = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
	const start = performance.now();
	const step = (now: number) => {
		const shape = editor.getShape<SiteBlockShape>(id);
		if (!shape || easing.get(id) !== run) return;
		const t = still ? 1 : Math.min(1, (now - start) / ms);
		const h = Math.round(from + (to - from) * (1 - Math.pow(1 - t, 3)));
		if (h > shape.props.h) growShape(editor, id, h - shape.props.h);
		else if (h < shape.props.h) editor.updateShape<SiteBlockShape>({ id, type: BLOCK_SHAPE, props: { h } });
		if (t < 1) requestAnimationFrame(step);
		else easing.delete(id);
	};
	requestAnimationFrame(step);
}
