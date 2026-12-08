/**
 * What the table toolbar's menus offer: the layouts of the Layout menu (the same ones the chat's
 * `table_arrange` uses) and tldraw's other tools, kept behind More so the bar stays short.
 */
import type { IconName } from './components/ui/Icon.svelte';
import { AREA_LAYOUTS, type AreaLayout } from './table-stack';
import type { TableArrangement, TableClusterBy, TableOp } from './table-agent';

export interface TableMenuItem {
	value: string;
	label: string;
	icon?: IconName;
	detail?: string;
	group?: string;
	/** The key that picks it, as a hint. */
	shortcut?: string;
	/** Picking it leaves the menu open, to pick another and compare. */
	keepOpen?: boolean;
	/** Shown with a check: already true of what is selected, such as a place it is in. */
	checked?: boolean;
	/** Opens on another site, in a new tab: shown with an arrow out. */
	outlink?: boolean;
	/** Items that open beside this one. */
	items?: TableMenuItem[];
}

/** What a layout sets out: everything on the table, or only what is selected. */
export type LayoutScope = 'selection' | 'table';

/** The layouts. Picking one leaves its menu open, so several can be tried one after another. */
export const TABLE_LAYOUTS: TableMenuItem[] = ([
	{ value: 'auto', icon: 'sparkle', label: 'Tidy up', detail: 'Picks what suits' },
	{ value: 'grid', icon: 'layout', label: 'Grid', detail: 'Aligned', group: 'Rows and columns' },
	{ value: 'columns', icon: 'layout-columns', label: 'Columns', detail: 'Like a wall of cards', group: 'Rows and columns' },
	{ value: 'pack', icon: 'layout-pack', label: 'Pack', detail: 'Rows of mixed heights', group: 'Rows and columns' },
	{ value: 'row', icon: 'layout-row', label: 'One row', group: 'Rows and columns' },
	{ value: 'column', icon: 'layout-column', label: 'One column', group: 'Rows and columns' },
	{ value: 'tree', icon: 'layout-tree', label: 'Tree', detail: 'Top down', group: 'Following the arrows' },
	{ value: 'outline', icon: 'layout-outline', label: 'Outline', detail: 'Compact, left to right', group: 'Following the arrows' },
	{ value: 'mindmap', icon: 'layout-mindmap', label: 'Mind map', detail: 'Out to both sides', group: 'Following the arrows' },
	{ value: 'radial', icon: 'layout-radial', label: 'Radial', detail: 'In rings', group: 'Following the arrows' },
	{ value: 'layered', icon: 'layout-flow', label: 'Flow', detail: 'Left to right', group: 'Following the arrows' },
	{ value: 'force', icon: 'layout-web', label: 'Web', detail: 'Linked things close', group: 'Following the arrows' },
	{ value: 'cluster:kind', icon: 'layers', label: 'By kind', detail: 'Posts, books, notes…', group: 'In groups' },
	{ value: 'cluster:color', icon: 'palette', label: 'By colour', group: 'In groups' },
	{ value: 'cluster:connected', icon: 'link', label: 'By what’s linked', group: 'In groups' }
] satisfies TableMenuItem[]).map((layout) => ({ ...layout, keepOpen: true }));

type ArrangeOp = Extract<TableOp, { op: 'arrange' }>;

/**
 * The canvas op for a Layout menu choice. A selection of two or more is set out on its own; one
 * selected area has what it holds set out; anything else is the whole table. Groups made here
 * are not framed: a person who wants areas draws them.
 */
export function layoutOp(value: string, scope: LayoutScope, selected: string[]): ArrangeOp | undefined {
	const [layout, by] = value.split(':') as [TableArrangement, TableClusterBy | undefined];
	if (!TABLE_LAYOUTS.some((item) => item.value === value)) return undefined;
	// A layout picked by hand leaves the view alone: the table moves, not what is being looked at.
	return { op: 'arrange', layout, zoom: false, ...(by ? { by, frame: false } : {}), ...(scope === 'selection' && selected.length ? { ids: selected } : {}) };
}

/** Whether a selection can be laid out on its own: several things, or one area (for what it holds). */
export function layoutScopes(selection: { type?: string }[]): { selection: boolean; label: string } {
	if (selection.length === 1 && selection[0].type === 'frame') return { selection: true, label: 'Inside this area' };
	if (selection.length > 1) return { selection: true, label: `${selection.length} selected` };
	return { selection: false, label: '' };
}

/** tldraw's shapes, by the name its geo style gives them. */
const shape = (geo: string, label: string, icon?: IconName): TableMenuItem => ({ value: `geo:${geo}`, label, ...(icon ? { icon } : {}) });

/** The tools of tldraw's own toolbar that the bar doesn't show: under More. */
export const MORE_TOOLS: TableMenuItem[] = [
	{ value: 'frame', label: 'Area', icon: 'frame', shortcut: 'F' },
	{ value: 'media', label: 'Picture or video…', icon: 'image' },
	{ ...shape('rectangle', 'Rectangle', 'square'), shortcut: 'R', group: 'Shapes' },
	{ ...shape('ellipse', 'Ellipse', 'circle'), shortcut: 'O', group: 'Shapes' },
	{ ...shape('triangle', 'Triangle', 'triangle'), group: 'Shapes' },
	{ ...shape('diamond', 'Diamond', 'diamond'), group: 'Shapes' },
	{
		value: 'shapes',
		label: 'More shapes',
		icon: 'shapes',
		group: 'Shapes',
		items: [
			shape('hexagon', 'Hexagon', 'hexagon'),
			shape('oval', 'Oval', 'oval'),
			shape('rhombus', 'Rhombus', 'rhombus'),
			shape('star', 'Star', 'star'),
			shape('cloud', 'Cloud', 'cloud'),
			shape('heart', 'Heart', 'heart'),
			shape('x-box', 'Crossed box', 'x-box'),
			shape('check-box', 'Checked box', 'check-box'),
			shape('arrow-left', 'Arrow left', 'block-arrow-left'),
			shape('arrow-up', 'Arrow up', 'block-arrow-up'),
			shape('arrow-down', 'Arrow down', 'block-arrow-down'),
			shape('arrow-right', 'Arrow right', 'block-arrow-right')
		]
	},
	{ value: 'line', label: 'Line', icon: 'line', shortcut: 'L', group: 'Marks' },
	{ value: 'highlight', label: 'Highlighter', icon: 'highlighter', shortcut: '⇧D', group: 'Marks' },
	{ value: 'laser', label: 'Laser pointer', icon: 'laser', shortcut: 'K', detail: 'Not saved', group: 'Marks' }
];

/** A More choice as the canvas takes it: a tldraw tool id, and the shape for its geo tool. */
export function toolChoice(value: string): { tool: string; geo?: string } | undefined {
	if (value.startsWith('geo:')) return { tool: 'geo', geo: value.slice(4) };
	return value === 'media' || value === 'shapes' ? undefined : { tool: value };
}

/** The More item for the tool in hand, if it is one of them, so the button can show it. */
export function moreToolFor(tool: string, geo?: string, items: TableMenuItem[] = MORE_TOOLS): TableMenuItem | undefined {
	const value = tool === 'geo' ? `geo:${geo ?? 'rectangle'}` : tool;
	return items.flatMap((item) => [item, ...(item.items ?? [])]).find((item) => item.value === value && !item.items);
}

/** Where a table keeps its auto layout, in its document's `meta`: the Layout menu value to lay out again as, or nothing when off. */
export const AUTO_LAYOUT = 'autoLayout';

/** The name of a layout, as the menus give it. */
export const layoutLabel = (value: string | undefined): string | undefined => TABLE_LAYOUTS.find((layout) => layout.value === value)?.label;

/** The layout a document's meta asks to be kept in, if it is one the menu knows. */
export function autoLayoutOf(meta: Record<string, unknown> | undefined): string | undefined {
	const value = meta?.[AUTO_LAYOUT];
	return typeof value === 'string' && TABLE_LAYOUTS.some((item) => item.value === value) ? value : undefined;
}

/** The tools the bar shows as buttons. */
export type ToolId = 'select' | 'hand' | 'note' | 'text' | 'draw' | 'arrow' | 'eraser';
export const TOOLS: { id: ToolId; label: string; icon: IconName; key: string }[] = [
	{ id: 'select', label: 'Select', icon: 'pointer', key: 'V' },
	{ id: 'hand', label: 'Pan', icon: 'hand', key: 'H' },
	{ id: 'note', label: 'Note', icon: 'sticky', key: 'N' },
	{ id: 'text', label: 'Text', icon: 'type', key: 'T' },
	{ id: 'draw', label: 'Draw', icon: 'pencil', key: 'D' },
	{ id: 'arrow', label: 'Arrow', icon: 'arrow', key: 'A' },
	{ id: 'eraser', label: 'Eraser', icon: 'eraser', key: 'E' }
];

/** The tools a wide bar shows as buttons, and the fewer a narrow one (a phone) has room for. */
const BAR_TOOLS: ToolId[] = ['select', 'hand', 'note', 'text', 'draw', 'arrow'];
const COMPACT_BAR_TOOLS: ToolId[] = ['select', 'hand', 'note'];

/**
 * How the bar divides the tools: the ones it shows as buttons, and what More holds, which is
 * every other tool, so nothing is out of reach on a narrow bar.
 */
export function toolbarTools(compact = false, media = true): { bar: typeof TOOLS; more: TableMenuItem[] } {
	const shown = compact ? COMPACT_BAR_TOOLS : BAR_TOOLS;
	const rest = TOOLS.filter((tool) => !shown.includes(tool.id)).map((tool): TableMenuItem => ({ value: tool.id, label: tool.label, icon: tool.icon, shortcut: tool.key }));
	return { bar: TOOLS.filter((tool) => shown.includes(tool.id)), more: [...rest, ...MORE_TOOLS.filter((item) => media || item.value !== 'media')] };
}

/** What a selected PDF offers in place of Screenshot: how many of its pages to set down as pictures. */
export const PDF_PAGE_CHOICES: TableMenuItem[] = [
	{ value: 'first', label: 'First page', icon: 'image' },
	{ value: 'all', label: 'All pages', icon: 'layers' }
];

/** What can be done to whatever is selected on a table, whatever kind of thing it is. */
export type SelectionAction = 'duplicate' | 'delete' | 'front' | 'back' | 'group' | 'ungroup' | 'tags' | 'markdown' | 'reorganize';

/** Which of the less common ones apply: grouping needs two things, ungrouping a group, tags something that has them (a post, a bookmark, a Readwise item). */
export interface SelectionArrange {
	tags?: boolean;
	group?: boolean;
	ungroup?: boolean;
	/** Part of a mind map is selected and reorganizing notes is on: it can be set out again by a model (`$lib/reorganize`). */
	reorganize?: boolean;
}

/** The selection bar's ⋯ menu, and the same rows in the right-click menu: tags, order, grouping, then copying it as an outline. */
export function selectionMore(arrange: SelectionArrange = {}): TableMenuItem[] {
	return [
		...(arrange.reorganize ? [{ value: 'reorganize', label: 'Reorganize', detail: 'Sets the notes out again', icon: 'sparkle' as const, group: 'AI' }] : []),
		...(arrange.tags ? [{ value: 'tags', label: 'Tags', icon: 'hash' as const }] : []),
		{ value: 'front', label: 'Bring to front', icon: 'bring-front' },
		{ value: 'back', label: 'Send to back', icon: 'send-back' },
		...(arrange.group ? [{ value: 'group', label: 'Group', icon: 'group' as const, group: 'Group' }] : []),
		...(arrange.ungroup ? [{ value: 'ungroup', label: 'Ungroup', icon: 'ungroup' as const, group: 'Group' }] : []),
		{ value: 'markdown', label: 'Copy as Markdown', icon: 'list', group: 'Copy' }
	];
}

/** Which ends of a line carry an arrowhead, and how the line is drawn. */
export type LineHeads = 'none' | 'end' | 'start' | 'both';
export type LineDash = 'solid' | 'dashed' | 'dotted';
/** The lines selected, when nothing else is: `mixed` where they differ. */
export interface LineStyle {
	heads: LineHeads | 'mixed';
	dash: LineDash | 'mixed';
}
export type LineChange = { heads: LineHeads } | { dash: LineDash };

/** The selection bar's two menus for a line, and the same rows in the right-click menu. */
export const LINE_HEADS: (TableMenuItem & { value: LineHeads })[] = [
	{ value: 'none', label: 'No arrowheads', icon: 'line-plain' },
	{ value: 'end', label: 'Arrow at the end', icon: 'arrow-end' },
	{ value: 'start', label: 'Arrow at the start', icon: 'arrow-start' },
	{ value: 'both', label: 'Arrows at both ends', icon: 'arrow-both' }
];
export const LINE_DASHES: (TableMenuItem & { value: LineDash })[] = [
	{ value: 'solid', label: 'Solid', icon: 'line-plain' },
	{ value: 'dashed', label: 'Dashed', icon: 'line-dashed' },
	{ value: 'dotted', label: 'Dotted', icon: 'line-dotted' }
];

/** A row of the canvas's right-click menu (`ui/ContextMenu` takes these as they are). */
export interface TableContextItem {
	value: string;
	label: string;
	hint?: string;
	icon?: IconName;
	group?: string;
	checked?: boolean;
	shortcut?: string;
	disabled?: boolean;
	destructive?: boolean;
	keepOpen?: boolean;
	radio?: boolean;
	items?: TableContextItem[];
}

/** What the right-click menu needs to know of the table; what is left out isn't offered. */
export interface TableContextState {
	selection: { id: string; type?: string }[];
	tool: string;
	geo?: string;
	canUndo: boolean;
	canRedo: boolean;
	autoLayout?: string;
	/** Whether auto layout can be switched. */
	auto?: boolean;
	/** Whether the table is in mind map mode; left out, the mode can't be switched from here. */
	mindMap?: boolean;
	/** Whether the selected blocks show their details. */
	details?: 'shown' | 'hidden' | 'mixed';
	/** Whether the one picture selected is being cropped; left out, the selection can't be cropped. */
	crop?: 'off' | 'on';
	/** Whether that picture has a crop to take off. */
	cropped?: boolean;
	/** How the selected areas (or the area holding what is selected) set out what they hold; left out, the selection speaks for no area. */
	area?: AreaLayout | 'mixed';
	/** How the selected lines are drawn; left out, something other than lines is selected. */
	line?: LineStyle;
	/** What is selected can be duplicated, deleted and put in order; with it, which grouping applies. */
	arrange?: SelectionArrange;
	/** Whether the selected block's page can be pictured, and whether one is being taken; left out, it isn't offered. */
	screenshot?: 'ready' | 'busy';
	/** Where the one selected block came from, to open it there (`blockOrigin`). */
	origin?: { name: string };
	/** The selected block is a PDF: its pages are offered in place of a screenshot. */
	pdf?: boolean;
	/** Pictures and videos can be added from this device. */
	media?: boolean;
	/** The Send to menu for what is selected (`$lib/table-send`), its values `<source>:<place>`; left out or empty, it isn't offered. */
	send?: TableMenuItem[];
	/** Whether what isn't in the viewer's places is marked; left out, the switch isn't offered. */
	unplaced?: boolean;
	voice?: { status: 'off' | 'starting' | 'listening'; correct: boolean; arrange: boolean; commands?: boolean };
	/** Whether visitors can see the table; left out, it can't be published from here. */
	published?: boolean;
	post?: boolean;
	/** The table's history can be opened. */
	history?: boolean;
	/** The whole table's notes can be reorganized by a model (`$lib/reorganize`): reorganizing notes is on. */
	reorganize?: boolean;
}

/**
 * The canvas's right-click menu: everything the toolbar does, by the same names. What applies to
 * the selection comes first; layouts for the whole table, the tools and the rest follow.
 * Values: `layout:<scope>:<layout>`, `auto`, `tool:<id>`, `more:<More value>`, `voice[:<choice>]`,
 * `post:<as>`, `send:<source>:<place>`, `unplaced`, and `area:<layout>`, `add`, `origin`, `details`, `select:<SelectionAction>`, `screenshot`, `pdf:<first|all>`, `crop`, `crop-reset`, `mindmap`, `mindmap-keys`, `reorganize`, `undo`, `redo`, `fit`, `history`, `publish`.
 */
export function contextItems(state: TableContextState): TableContextItem[] {
	const scopes = layoutScopes(state.selection);
	const layouts = (scope: LayoutScope): TableContextItem[] =>
		TABLE_LAYOUTS.map(({ value, label, icon, group }) => ({ value: `layout:${scope}:${value}`, label, icon, group, keepOpen: true, ...(scope === 'table' && state.autoLayout ? { radio: true, checked: state.autoLayout === value } : {}) }));
	const more = (item: TableMenuItem): TableContextItem => ({
		value: `more:${item.value}`,
		label: item.label,
		icon: item.icon,
		group: item.group ?? 'More',
		...(item.shortcut ? { shortcut: item.shortcut } : {}),
		...(item.items ? { items: item.items.map(more) } : moreToolFor(state.tool, state.geo)?.value === item.value ? { checked: true } : {})
	});
	const tools: TableContextItem[] = [
		...TOOLS.map((tool) => ({ value: `tool:${tool.id}`, label: tool.label, icon: tool.icon, shortcut: tool.key, group: 'Tools', ...(state.tool === tool.id ? { checked: true } : {}) })),
		...MORE_TOOLS.filter((item) => state.media || item.value !== 'media').map(more)
	];
	const voice = state.voice;
	const items: TableContextItem[] = [];
	if (scopes.selection) items.push({ value: 'layout:selection', label: scopes.label === 'Inside this area' ? 'Lay out inside this area' : 'Lay out the selection', icon: 'layout', items: layouts('selection') });
	if (state.area) items.push({ value: 'area', label: 'Area layout', icon: 'frame', items: AREA_LAYOUTS.map(({ value, label, icon }) => ({ value: `area:${value}`, label, icon, radio: true, checked: state.area === value })) });
	if (state.origin) items.push({ value: 'origin', label: `Open on ${state.origin.name}`, icon: 'share' });
	if (state.details) items.push({ value: 'details', label: state.details === 'shown' ? 'Hide details' : 'Show details', icon: 'properties' });
	if (state.screenshot && state.pdf) items.push({ value: 'pdf', label: 'PDF pages', icon: 'camera', disabled: state.screenshot === 'busy', items: PDF_PAGE_CHOICES.map(({ value, label, icon }) => ({ value: `pdf:${value}`, label, icon })) });
	else if (state.screenshot) items.push({ value: 'screenshot', label: 'Screenshot', icon: 'camera', disabled: state.screenshot === 'busy' });
	if (state.crop) items.push({ value: 'crop', label: 'Crop', icon: 'crop', checked: state.crop === 'on' });
	if (state.crop && state.cropped) items.push({ value: 'crop-reset', label: 'Reset crop', icon: 'image' });
	if (state.line) {
		items.push(
			{ value: 'heads', label: 'Arrowheads', icon: 'arrow-end', items: LINE_HEADS.map(({ value, label, icon }) => ({ value: `heads:${value}`, label, icon, radio: true, checked: state.line!.heads === value })) },
			{ value: 'dash', label: 'Line', icon: 'line-dashed', items: LINE_DASHES.map(({ value, label, icon }) => ({ value: `dash:${value}`, label, icon, radio: true, checked: state.line!.dash === value })) }
		);
	}
	if (state.send?.length && state.selection.length) {
		const send = (item: TableMenuItem): TableContextItem => ({
			value: `send:${item.value}`, label: item.outlink ? `${item.label} ↗` : item.label, ...(item.icon ? { icon: item.icon } : {}), ...(item.detail ? { hint: item.detail } : {}), ...(item.group ? { group: item.group } : {}),
			...(item.checked ? { checked: true } : {}), ...(item.items ? { items: item.items.map(send) } : {})
		});
		items.push({ value: 'send', label: 'Send to', icon: 'send', items: state.send.map(send) });
	}
	if (state.arrange && state.selection.length) {
		items.push(
			{ value: 'select:duplicate', label: 'Duplicate', icon: 'duplicate' },
			...selectionMore(state.arrange).map(({ value, label, icon }) => ({ value: `select:${value}`, label, icon })),
			{ value: 'select:delete', label: 'Delete', icon: 'trash', destructive: true }
		);
	}
	items.push(
		{ value: 'add', label: 'Add…', icon: 'plus', group: 'table' },
		{ value: 'layout:table', label: 'Lay out the whole table', icon: 'layout', group: 'table', items: layouts('table') }
	);
	if (state.reorganize) items.push({ value: 'reorganize', label: 'Reorganize the whole table', hint: 'AI sorts the notes by subject', icon: 'sparkle', group: 'table' });
	if (state.auto) items.push({ value: 'auto', label: 'Auto layout', hint: 'Again whenever something is added', icon: 'sparkle', checked: !!state.autoLayout, group: 'table' });
	if (state.mindMap !== undefined) items.push({ value: 'mindmap', label: 'Mind map mode', hint: 'Build a tree from the keyboard', icon: 'layout-outline', checked: state.mindMap, group: 'table' });
	if (state.mindMap) items.push({ value: 'mindmap-keys', label: 'Mind map keys', icon: 'properties', shortcut: '?', group: 'table' });
	items.push({ value: 'tools', label: 'Tools', icon: 'shapes', group: 'table', items: tools });
	if (voice) {
		items.push({
			value: 'voice-note',
			label: 'Voice note',
			icon: 'mic',
			group: 'table',
			items: [
				{ value: 'voice', label: voice.status === 'off' ? 'Start listening' : 'Stop listening', icon: 'mic' },
				{ value: 'voice:correct', label: 'Tidy into notes', checked: voice.correct, group: 'choices' },
				{ value: 'voice:arrange', label: 'Lay out and connect', checked: voice.arrange, group: 'choices' },
				...(voice.commands !== undefined ? [{ value: 'voice:commands', label: 'Follow spoken commands', checked: voice.commands, group: 'choices' }] : [])
			]
		});
	}
	items.push(
		{ value: 'undo', label: 'Undo', icon: 'undo', disabled: !state.canUndo, group: 'view' },
		{ value: 'redo', label: 'Redo', icon: 'redo', disabled: !state.canRedo, group: 'view' },
		{ value: 'fit', label: 'Fit to screen', icon: 'fit', group: 'view' }
	);
	if (state.unplaced !== undefined) items.push({ value: 'unplaced', label: 'Mark what isn’t in your places', icon: 'eye', checked: state.unplaced, group: 'view' });
	if (state.history) items.push({ value: 'history', label: 'History', icon: 'history', group: 'publish' });
	if (state.published !== undefined) items.push({ value: 'publish', label: state.published ? 'Unpublish' : 'Publish', icon: 'globe', hint: state.published ? 'Make this a draft only you can see' : 'Let anyone see this table', group: 'publish' });
	return items;
}
