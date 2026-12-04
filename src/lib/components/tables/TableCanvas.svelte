<script module lang="ts">
	/** The type a dragged block carries, as JSON: one `Block` or a list of them. */
	export const BLOCK_DRAG_TYPE = 'application/x-caseyagollan-block';
	/** Dragged with blocks that were found as like something on the table: the ids of what they are linked from once dropped. */
	export const BLOCK_LINK_TYPE = 'application/x-caseyagollan-block-link';
</script>

<script lang="ts">
	import { onMount } from 'svelte';
	import { fade } from 'svelte/transition';
	import { cleanBlock, isLinkAs, type Block, type LinkAs } from '$lib/tables';
	import { TLDRAW_LICENSE_KEY, TLDRAW_PREVIEW_LICENSE_KEY, tldrawLicenseKey } from '$lib/tldraw-license';
	import Notice from '../ui/Notice.svelte';
	import TableWireframe from './TableWireframe.svelte';
	import type { TableApi } from './canvas/TableEditor';
	import { usePageCommands, sitePalette } from '$lib/page-commands.svelte';
	import { useShortcut, useShortcutHint } from '@ui-sdk/svelte/shortcuts';

	interface Props {
		/** A saved tldraw document, or null for an empty table. */
		document: unknown;
		/** The owner arranges the table; everyone else pans, zooms and opens blocks. */
		editable?: boolean;
		/** Framed in a post: the page keeps the scroll wheel, and dragging pans. */
		embedded?: boolean;
		/** The owner's token for changes: with it, files set down on the table are kept on the site. */
		keeper?: string;
		/** The table's id: pictures set down on it are kept among the owner's saves too, named for it. */
		table?: string;
		/** Told at each change; `document` reads the canvas as it then is, when it is wanted (to save it). */
		onchange?: (document: () => unknown) => void;
		onready?: (api: TableApi) => void;
		/** The canvas was right-clicked (or long-pressed) while editable: where, in the viewport. Whatever was under the pointer is selected by then. */
		onmenu?: (point: { x: number; y: number }) => void;
		/** The bare table was tapped with nothing selected, while editable: where, in the viewport; null when what it opened should close. */
		ontap?: (point: { x: number; y: number } | null) => void;
		/** Someone else's view is being followed: their color, drawn round the canvas for as long as it is. */
		following?: string;
		/** tldraw's key for this site, as the server has it (`siteLicenseKey`); the key baked into the build otherwise. */
		licenseKey?: string;
		class?: string;
	}

	let { document, editable = false, embedded = false, keeper, table, onchange, onready, onmenu, ontap, following, licenseKey: siteKey = TLDRAW_LICENSE_KEY, class: className = '' }: Props = $props();

	let host: HTMLDivElement;
	let api: TableApi | undefined;
	/** `api` is there: the canvas has loaded. */
	let loaded = $state(false);
	let failed = $state(false);
	let unlicensed = $state(false);
	let dropping = $state(false);
	/** The canvas has drawn its blocks; until then the table's wireframe stands in, and the canvas fades in over it. */
	let ready = $state(false);

	/*
	 * tldraw's own command palette (`./canvas/canvasCommands`): the canvas's commands, such as aligning,
	 * zooming and exporting. ⌘K stays the site's palette on a table, as on every page; tldraw's opens
	 * with ⇧⌘K, or from "Canvas commands" in the site's. One closes the other, so they never stack.
	 */
	const CANVAS_COMMANDS_KEY = 'mod+shift+k';
	const canvasCommandsHint = useShortcutHint(() => CANVAS_COMMANDS_KEY);
	function openCanvasCommands() {
		sitePalette.open = false;
		api?.canvasCommands(true);
	}
	// The site's palette is a modal, which holds this key while it is open: it has "Canvas commands" instead.
	useShortcut(() => (loaded && !embedded ? CANVAS_COMMANDS_KEY : null), () => (api?.canvasCommands() ? api.canvasCommands(false) : openCanvasCommands()), { description: 'Canvas commands' });
	$effect(() => {
		if (sitePalette.open && loaded) api?.canvasCommands(false);
	});
	usePageCommands(() =>
		loaded && !embedded
			? [{
				label: 'Canvas',
				items: [{ value: 'canvas:commands', label: 'Canvas commands', hint: `Align, zoom, export and more · ${canvasCommandsHint.text}`, icon: '⌨️', keywords: ['tldraw', 'select', 'arrange', 'align', 'distribute', 'zoom', 'export', 'undo', 'redo'] }],
				// After the site's palette has closed and handed focus back.
				run: () => void setTimeout(openCanvasCommands, 50)
			}]
			: []
	);

	const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));

	/** Waits for tldraw to draw the blocks and for the pictures in view to decode, but not long. */
	async function reveal() {
		await frame();
		await frame();
		const pictures = Array.from(host.querySelectorAll('img')).map((img) => img.decode().catch(() => {}));
		await Promise.race([Promise.all(pictures), new Promise((resolve) => setTimeout(resolve, 500))]);
		ready = true;
	}

	onMount(() => {
		let root: import('react-dom/client').Root | undefined;
		let cancelled = false;
		// React and tldraw load with the table page only, and never on the server.
		Promise.all([import('react'), import('react-dom/client'), import('./canvas/TableEditor')])
			.then(([React, { createRoot }, { TableEditor }]) => {
				if (cancelled) return;
				root = createRoot(host);
				root.render(
					React.createElement(TableEditor, {
						// tldraw freezes what it is given, which a Svelte state proxy refuses.
						document: $state.snapshot(document),
						editable,
						embedded,
						keeper: keeper ? { csrf: keeper, ...(table ? { table } : {}) } : undefined,
						licenseKey: tldrawLicenseKey(location.hostname, TLDRAW_PREVIEW_LICENSE_KEY, siteKey),
						onChange: (next: () => unknown) => onchange?.(next),
						onMenu: (point: { x: number; y: number }) => menu(point),
						onTap: (point: { x: number; y: number } | null) => ontap?.(point),
						// The notice follows tldraw's own check of the key, not a guess from the host's name.
						onLicense: (wanting: boolean) => (unlicensed = wanting),
						onReady: (ready: TableApi) => {
							api = ready;
							loaded = true;
							onready?.(ready);
							void reveal();
						}
					})
				);
			})
			.catch((error) => {
				console.error('Table canvas failed to load:', error);
				failed = true;
			});
		return () => {
			cancelled = true;
			root?.unmount();
		};
	});

	// The site's menu stands in for the browser's, except where text is being typed (spelling, paste).
	function oncontextmenu(event: MouseEvent) {
		if (!editable || !onmenu || (event.target as HTMLElement | null)?.closest('[contenteditable="true"], input, textarea')) return;
		event.preventDefault();
		const point = { x: event.clientX, y: event.clientY };
		// tldraw selects what was right-clicked on the same press; the menu reads the selection after that.
		setTimeout(() => menu(point));
	}

	// A held finger is heard by the canvas, and on some phones the browser then sends a right-click for
	// the same press: the menu opens once.
	let menuAt = 0;
	function menu(point: { x: number; y: number }) {
		if (performance.now() - menuAt < 800) return;
		menuAt = performance.now();
		onmenu?.(point);
	}

	const carriesBlocks = (event: DragEvent) => !!event.dataTransfer?.types.includes(BLOCK_DRAG_TYPE);

	function ondragover(event: DragEvent) {
		if (!editable || !carriesBlocks(event)) return;
		event.preventDefault();
		event.stopPropagation();
		if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
		dropping = true;
	}

	// Blocks dragged in from the picker land where they are dropped; tldraw handles files and links itself.
	function ondrop(event: DragEvent) {
		dropping = false;
		if (!editable || !carriesBlocks(event) || !api) return;
		event.preventDefault();
		event.stopPropagation();
		let parsed: unknown;
		try {
			parsed = JSON.parse(event.dataTransfer!.getData(BLOCK_DRAG_TYPE));
		} catch {
			return;
		}
		const blocks = [parsed].flat().map(cleanBlock).filter((block): block is Block => block !== null);
		// Several dragged over together are set out in rows, in the order they were listed.
		let linkFrom: string[] | undefined;
		let linkAs: LinkAs | undefined;
		try {
			// The ids alone, or with how the blocks are joined to them.
			const carried: unknown = JSON.parse(event.dataTransfer!.getData(BLOCK_LINK_TYPE) || '[]');
			const ids = Array.isArray(carried) ? carried : (carried as { from?: unknown } | null)?.from;
			if (Array.isArray(ids)) linkFrom = ids.filter((id): id is string => typeof id === 'string').slice(0, 50);
			const as = (carried as { as?: unknown } | null)?.as;
			if (isLinkAs(as)) linkAs = as;
		} catch {
			// Dropped without links.
		}
		api.addBlocks(blocks, { x: event.clientX, y: event.clientY }, { columns: Math.min(blocks.length, 4), ...(linkFrom?.length ? { linkFrom, linkAs } : {}) });
	}
</script>

<div
	class="table-canvas {className}"
	class:dropping
	class:readonly={!editable}
	ondragovercapture={ondragover}
	ondragleave={() => (dropping = false)}
	ondropcapture={ondrop}
	{oncontextmenu}
	role="application"
	aria-label={editable ? 'Table canvas. Double-click a block to open it.' : 'Table. Double-click a block to open it.'}
>
	{#if !ready && !failed}
		<div class="standin" out:fade={{ duration: 150 }}><TableWireframe {document} /></div>
	{/if}
	<div class="host" class:ready bind:this={host}></div>
	{#if following}<div class="following" style:--following-color={following}></div>{/if}
	{#if failed || unlicensed}
		<div class="message">
			<Notice tone={failed ? 'error' : 'info'}>
				{#if failed}
					The table couldn’t load. Reload the page to try again.
				{:else}
					Tables draw with tldraw, and this host has no tldraw licence yet, so the canvas only shows for a few seconds.
				{/if}
			</Notice>
		</div>
	{/if}
</div>

<style>
	.table-canvas {
		position: relative;
		width: 100%;
		height: 100%;
		overflow: hidden;
		background: var(--bg-primary);
	}

	.host {
		position: absolute;
		inset: 0;
		opacity: 0;
	}

	.standin {
		position: absolute;
		inset: 0;
	}

	.host.ready {
		opacity: 1;
		transition: opacity var(--duration) ease-out;
	}

	@media (prefers-reduced-motion: reduce) {
		.host.ready {
			transition: none;
		}
	}

	/* Round the canvas while it shows what someone else sees, in their color. */
	.following {
		position: absolute;
		inset: 0;
		z-index: 1;
		border: 3px solid var(--following-color);
		pointer-events: none;
	}

	.dropping::after {
		content: '';
		position: absolute;
		inset: var(--space-2);
		border: 2px dashed var(--text-primary);
		border-radius: var(--radius-md);
		pointer-events: none;
	}

	.message {
		position: absolute;
		left: 50%;
		bottom: calc(var(--space-7) + var(--space-6));
		translate: -50% 0;
		width: min(28rem, calc(100% - 2 * var(--space-4)));
		pointer-events: none;
	}

	.message :global(.notice) {
		background: var(--surface-sunken);
	}

	/* tldraw in the site's colours: gray ground, white ink, blue selection, Dagny type. */
	.table-canvas :global(.tl-container),
	.table-canvas :global(.tl-theme__dark) {
		--tl-color-background: var(--bg-primary);
		--tl-color-selection-stroke: var(--accent);
		--tl-color-selection-fill: rgb(0 0 255 / 0.12);
		--tl-color-text: var(--text-primary);
		--tl-color-text-1: var(--text-primary);
		/* The dot grid blocks snap to: quiet, so it reads as paper, not content. */
		--tl-color-grid: var(--border-strong);
		--tl-font-sans: var(--font-sans);
		font-family: var(--font-sans);
	}

	/*
	 * tldraw's command palette (⇧⌘K) in the look of the site's (⌘K), where the site's opens: below the
	 * page's bar, not under it. tldraw keeps its rows and keys; the colours and the box are the site's.
	 */
	.table-canvas :global(.tlui-command-palette) {
		--tl-color-panel: var(--bg-primary);
		--tl-color-divider: var(--border-subtle);
		--tl-color-text-1: var(--text-primary);
		--tl-color-text-3: var(--text-secondary);
		--tl-color-muted-2: var(--surface-2);
		top: max(var(--space-4), 12vh);
		width: min(28rem, calc(100% - 2 * var(--space-4)));
		border: 1px solid var(--border);
		border-radius: var(--radius-md);
		box-shadow: 0 1rem 3rem rgb(0 0 0 / 0.35);
		font-family: var(--font-sans);
		font-size: var(--fs-sm);
	}

	/* An area (a tldraw frame) is a lighter patch of the ground, not tldraw's near-black panel. */
	.table-canvas :global(.tl-frame__body:not(.tl-frame__creating)) {
		fill: var(--surface-3);
		stroke: var(--border-strong);
	}

	/* Its name tag matches. tldraw colours the tag inline, so these have to outrank that. */
	.table-canvas :global(.tl-frame-heading-hit-area) {
		background-color: var(--surface-3) !important;
		box-shadow: none !important;
		color: var(--text-primary) !important;
	}

	/*
		tldraw keeps a name tag the same size on screen however far out the view is, so on the table
		it grows as the view shrinks, and the tag of an area inside another outgrows the room kept
		above it and is cut off by the area around it. Here a tag stops growing at four thirds of its
		size on the table: 32, the room a stacking area keeps (`STACK_LABEL` in `$lib/table-stack`).
		Further out it shrinks with everything else.
	*/
	.table-canvas :global(.tl-frame-heading) {
		--tl-scale: calc(1 / max(var(--tl-zoom), 0.75));
		max-width: calc(100% * max(var(--tl-zoom), 0.75)) !important;
	}

	.table-canvas :global(.site-block) {
		width: 100%;
		height: 100%;
	}

	.table-canvas :global(.site-block--selecting .block-card) {
		outline: 2px solid var(--accent);
		outline-offset: 2px;
	}

	/* Something not in any of the viewer's places yet, while they ask to see what isn't. */
	.table-canvas :global(.site-block--unplaced) {
		outline: 1.5px dashed var(--accent);
		outline-offset: 5px;
		border-radius: 4px;
	}

	/*
	 * How far something live mode set down has got: a line just over its top edge, the same size on
	 * the screen at any zoom, as an area's name is.
	 */
	.table-canvas :global(.live-status) {
		--tl-scale: calc(1 / max(var(--tl-zoom), 0.5));
		position: absolute;
		left: 0;
		bottom: 100%;
		display: inline-flex;
		align-items: center;
		gap: 6px;
		margin-bottom: 4px;
		padding: 2px 8px;
		border-radius: 999px;
		background: var(--bg-primary);
		color: var(--text-primary);
		box-shadow: 0 0 0 1px var(--border);
		font-family: var(--font-sans);
		font-size: var(--fs-xs);
		line-height: 1.5;
		white-space: nowrap;
		transform: scale(var(--tl-scale));
		transform-origin: bottom left;
		pointer-events: none;
		font-variant-numeric: tabular-nums;
	}

	.table-canvas :global(.live-status-dot) {
		width: 6px;
		height: 6px;
		border-radius: 50%;
		background: var(--accent);
		animation: live-status-pulse 1.4s ease-in-out infinite alternate;
	}

	.table-canvas :global(.live-status-count),
	.table-canvas :global(.live-status-time) {
		color: var(--text-tertiary, var(--text-secondary));
	}

	.table-canvas :global(.live-status--done .live-status-step::before) {
		content: '✓ ';
	}

	@keyframes live-status-pulse {
		from { opacity: 0.3; }
		to { opacity: 1; }
	}

	@media (prefers-reduced-motion: reduce) {
		.table-canvas :global(.live-status-dot) {
			animation: none;
		}
	}

	/* The whole of a picture being cropped, faint behind the part kept. */
	.table-canvas :global(.site-block-ghost) {
		position: absolute;
		max-width: none;
		object-fit: cover;
		opacity: 0.3;
		pointer-events: none;
	}

	/* Blocks open with a double-click, so they look like it when the table can't be changed. */
	.readonly :global(.site-block) {
		cursor: pointer;
	}
</style>
