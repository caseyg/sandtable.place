<script lang="ts">
	import type { AreaLayout } from '$lib/table-stack';
	import { contextItems, toolChoice, type LayoutScope, type LineChange, type LineDash, type LineHeads, type SelectionAction, type TableContextState } from '$lib/table-menus';
	import type { PdfPages } from '$lib/table-render';
	import ContextMenu from '../ui/ContextMenu.svelte';

	interface Props {
		/** The table as the menu needs to know it; what it leaves out isn't offered (`contextItems`). */
		state: TableContextState;
		ontool?: (tool: string, geo?: string) => void;
		onmedia?: (files: File[]) => void;
		onlayout?: (layout: string, scope: LayoutScope) => void;
		onautolayout?: (layout: string | null) => void;
		onmindmap?: (on: boolean) => void;
		/** Show or hide the list of mind map keys. */
		onmindmapkeys?: () => void;
		onadd?: () => void;
		ondetails?: (shown: boolean) => void;
		/** Opens the selected block where it came from. */
		onorigin?: () => void;
		oncrop?: (on: boolean) => void;
		onarea?: (layout: AreaLayout) => void;
		online?: (change: LineChange) => void;
		onresetcrop?: () => void;
		/** Duplicate, Delete, order and grouping, for whatever is selected. */
		onselection?: (action: SelectionAction) => void;
		/** Screenshot, or for a PDF which of its pages. */
		onscreenshot?: (pages?: PdfPages) => void;
		onundo?: () => void;
		onredo?: () => void;
		onfit?: () => void;
		onvoice?: () => void;
		onvoicechoice?: (choice: 'correct' | 'arrange' | 'commands', on: boolean) => void;
		onpublish?: (published: boolean) => void;
		onhistory?: () => void;
		/** Sends what is selected to one of the person's places: `<source>:<place>`. */
		onsend?: (value: string) => void;
		/** Marks, or stops marking, what isn't in the person's places. */
		onunplaced?: (on: boolean) => void;
		/** Reorganizes the whole table's notes with AI. */
		onreorganize?: () => void;
	}

	let { state: table, ontool, onmedia, onlayout, onautolayout, onmindmap, onmindmapkeys, onadd, onorigin, ondetails, oncrop, onresetcrop, onarea, online, onselection, onscreenshot, onundo, onredo, onfit, onvoice, onvoicechoice, onpublish, onhistory, onsend, onunplaced, onreorganize }: Props = $props();

	let menu = $state<ContextMenu>();
	let picker = $state<HTMLInputElement>();
	const items = $derived(contextItems(table));
	const title = $derived(table.selection.length ? `${table.selection.length} selected` : 'Table');

	/** Opens the menu at a point in the viewport, such as where the canvas was right-clicked. */
	export function openAt(point: { x: number; y: number }) {
		return menu?.openAt(point);
	}

	function act(value: string) {
		const [kind, ...rest] = value.split(':');
		const arg = rest.join(':');
		if (kind === 'layout') {
			const scope = rest[0] as LayoutScope;
			const layout = rest.slice(1).join(':');
			onlayout?.(layout, scope);
			// As on the toolbar: a layout chosen for the whole table while auto layout is on is the one kept.
			if (scope === 'table' && table.autoLayout) onautolayout?.(layout);
		} else if (kind === 'auto') {
			onautolayout?.(table.autoLayout ? null : 'auto');
			if (!table.autoLayout) onlayout?.('auto', 'table');
		} else if (kind === 'mindmap') onmindmap?.(!table.mindMap);
		else if (kind === 'mindmap-keys') onmindmapkeys?.();
		else if (kind === 'tool') ontool?.(arg);
		else if (kind === 'more') {
			if (arg === 'media') return picker?.click();
			const choice = toolChoice(arg);
			if (choice) ontool?.(choice.tool, choice.geo);
		} else if (kind === 'voice') {
			if (!arg) onvoice?.();
			else if (table.voice) onvoicechoice?.(arg as 'correct' | 'arrange' | 'commands', !table.voice[arg as 'correct' | 'arrange' | 'commands']);
		} else if (kind === 'publish') onpublish?.(!table.published);
		else if (kind === 'history') onhistory?.();
		else if (kind === 'origin') onorigin?.();
		else if (kind === 'details') ondetails?.(table.details !== 'shown');
		else if (kind === 'crop') oncrop?.(table.crop !== 'on');
		else if (kind === 'crop-reset') onresetcrop?.();
		else if (kind === 'area') onarea?.(arg as AreaLayout);
		else if (kind === 'heads' && arg) online?.({ heads: arg as LineHeads });
		else if (kind === 'dash' && arg) online?.({ dash: arg as LineDash });
		else if (kind === 'add') onadd?.();
		else if (kind === 'select') onselection?.(arg as SelectionAction);
		else if (kind === 'screenshot') onscreenshot?.();
		else if (kind === 'pdf' && arg) onscreenshot?.(arg as PdfPages);
		else if (kind === 'undo') onundo?.();
		else if (kind === 'redo') onredo?.();
		else if (kind === 'fit') onfit?.();
		else if (kind === 'send' && arg.includes(':')) onsend?.(arg);
		else if (kind === 'unplaced') onunplaced?.(!table.unplaced);
		else if (kind === 'reorganize') onreorganize?.();
	}
</script>

<!--
	The table canvas's right-click menu: what the toolbar does, where the pointer is. What applies
	to the selection comes first, then layouts for the whole table, the tools, voice, and the rest.
-->
<ContextMenu bind:this={menu} {title} {items} onAction={act} />
{#if onmedia}
	<input bind:this={picker} class="media" type="file" accept="image/*,video/*" multiple tabindex="-1" aria-hidden="true" onchange={() => { if (!picker) return; onmedia([...(picker.files ?? [])]); picker.value = ''; }} />
{/if}

<style>
	.media {
		display: none;
	}
</style>
