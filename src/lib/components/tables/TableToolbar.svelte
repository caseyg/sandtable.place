<script module lang="ts">
	export { TOOLS, type ToolId } from '$lib/table-menus';
</script>

<script lang="ts">
	import { layoutLabel, layoutScopes, moreToolFor, TABLE_LAYOUTS, toolbarTools, toolChoice, type LayoutScope, type ToolId } from '$lib/table-menus';
	import type { VoiceShape } from '$lib/voice-notes';
	import ActionMenu from '../ui/ActionMenu.svelte';
	import Button from '../ui/Button.svelte';
	import FloatingBar from '../ui/FloatingBar.svelte';
	import VoiceControl, { type VoiceView } from './VoiceControl.svelte';

	interface Props {
		tool?: string;
		/** The shape the geo tool draws, so More can show it while it is in hand. */
		geo?: string;
		/** A narrow bar, as on a phone: fewer tools as buttons, the rest under More, and no words. */
		compact?: boolean;
		/** The bar takes the width it is given, its tools spread along it. */
		fill?: boolean;
		/** A tool from the bar, or one of the others from More (`geo` with its shape). */
		ontool?: (tool: ToolId | string, geo?: string) => void;
		/** With `onmedia`, More offers pictures and videos from this device. */
		onmedia?: (files: File[]) => void;
		/**
		 * What is selected (`type` tells an area from the rest). With `onlayout`, the bar gets the
		 * Layout menu: it sets out the selection, or the whole table, as the layout chosen.
		 */
		selection?: { id: string; type?: string }[];
		onlayout?: (layout: string, scope: LayoutScope) => void;
		/**
		 * The layout the table is kept in as things are added, when auto layout is on. With
		 * `onautolayout`, the Layout menu gets the switch; a layout chosen for the whole table
		 * while it is on becomes the one kept (null turns it off).
		 */
		autoLayout?: string;
		onautolayout?: (layout: string | null) => void;
		/**
		 * Whether the table is in mind map mode. With `onmindmap`, the Layout menu gets its switch:
		 * while on, the keyboard builds and walks a tree, set out as an outline after each change.
		 */
		mindMap?: boolean;
		onmindmap?: (on: boolean) => void;
		/** Which way the menus open: up, as the bar sits at the bottom of the page. */
		menuSide?: 'top' | 'bottom';
		/**
		 * With `onvoice`, the bar gets the voice note: a microphone that writes what is said onto the
		 * table as text blocks, and its choices behind the chevron.
		 */
		voice?: VoiceView;
		onvoice?: () => void;
		onvoicecorrect?: (on: boolean) => void;
		onvoicearrange?: (on: boolean) => void;
		onvoicesummarize?: (on: boolean) => void;
		onvoicecommands?: (on: boolean) => void;
		onvoicemeter?: (on: boolean) => void;
		/** What new notes are written as, changed from the voice menu. */
		onvoiceshape?: (shape: VoiceShape) => void;
		/** The known words, changed from the voice menu. */
		onvoicewords?: (words: string[]) => void;
	}

	let { tool = 'select', geo, compact = false, fill = false, ontool, onmedia, selection = [], onlayout, autoLayout, onautolayout, mindMap = false, onmindmap, menuSide = 'top', voice, onvoice, onvoicecorrect, onvoicearrange, onvoicesummarize, onvoicecommands, onvoicemeter, onvoiceshape, onvoicewords }: Props = $props();

	let picker = $state<HTMLInputElement>();
	const tools = $derived(toolbarTools(compact, !!onmedia));
	/** The tool in hand when it is one of More's: the button shows it. */
	const extra = $derived(moreToolFor(tool, geo, tools.more));

	function more(value: string) {
		if (value === 'media') return picker?.click();
		const choice = toolChoice(value);
		if (choice) ontool?.(choice.tool, choice.geo);
	}

	const scopes = $derived(layoutScopes(selection));
	/** What the Layout menu sets out; a selection made after choosing the whole table takes over again. */
	let wanted = $state<LayoutScope>('selection');
	$effect(() => {
		if (!scopes.selection) wanted = 'selection';
	});
	const scope = $derived<LayoutScope>(scopes.selection ? wanted : 'table');

	function layOut(layout: string) {
		onlayout?.(layout, scope);
		if (autoLayout && scope === 'table') onautolayout?.(layout);
	}

	function toggle(on: boolean, which?: string) {
		if (which === 'mindmap') return onmindmap?.(on);
		// Turning auto layout on lays the table out at once, as it will be kept.
		onautolayout?.(on ? 'auto' : null);
		if (on) onlayout?.('auto', 'table');
	}

	const switches = $derived([
		...(onautolayout ? [{ value: 'auto', label: 'Auto layout', detail: layoutLabel(autoLayout), checked: !!autoLayout }] : []),
		...(onmindmap ? [{ value: 'mindmap', label: 'Mind map mode', checked: mindMap }] : [])
	]);
</script>

<!--
	The bar for making things on a table: the tools, the voice note and Layout. Add (the block
	picker) is a round button of its own, in `TableControls`. Tools that don't fit are under More, which shows the one in hand. What is done to the
	table as a whole (publishing, posting, tags) is `TableDocumentMenu`; undo, redo and the view are
	`TableViewBar`.
-->
<FloatingBar label="Tools" {fill} class="table-toolbar">
	{#each tools.bar as entry (entry.id)}
		<Button variant="icon" icon={entry.icon} label="{entry.label} ({entry.key})" pressed={tool === entry.id} onclick={() => ontool?.(entry.id)} />
	{/each}
	<ActionMenu label={extra ? `More tools: ${extra.label}` : 'More tools'} icon={extra?.icon ?? 'shapes'} iconOnly items={tools.more} pressed={!!extra} side={menuSide} onaction={more} />
	{#if onmedia}
		<input bind:this={picker} class="media" type="file" accept="image/*,video/*" multiple tabindex="-1" aria-hidden="true" onchange={() => { if (!picker) return; onmedia([...(picker.files ?? [])]); picker.value = ''; }} />
	{/if}
	{#if voice && onvoice}
		<span class="floating-bar-divider" aria-hidden="true"></span>
		<VoiceControl {voice} ontoggle={onvoice} oncorrect={onvoicecorrect} onarrange={onvoicearrange} onsummarize={onvoicesummarize} oncommands={onvoicecommands} onmeter={onvoicemeter} onshape={onvoiceshape} onwords={onvoicewords} />
	{/if}
	{#if onlayout}
		<span class="floating-bar-divider" aria-hidden="true"></span>
		<ActionMenu
			label="Layout"
			icon="layout"
			iconOnly={compact}
			items={TABLE_LAYOUTS}
			side={menuSide}
			align="end"
			scope={scopes.selection ? { label: 'Lay out', value: scope, choices: [{ value: 'selection', label: scopes.label }, { value: 'table', label: 'The whole table' }] } : undefined}
			onscope={(value) => (wanted = value as LayoutScope)}
			toggles={switches.length ? switches : undefined}
			ontoggle={toggle}
			current={scope === 'table' ? autoLayout : undefined}
			pressed={!!autoLayout || mindMap}
			onaction={layOut}
		/>
	{/if}
</FloatingBar>

<style>
	.media {
		display: none;
	}
</style>
