<script lang="ts">
	import { AREA_LAYOUTS, type AreaLayout } from '$lib/table-stack';
	import { LINE_DASHES, LINE_HEADS, PDF_PAGE_CHOICES, selectionMore, type TableMenuItem, type LineChange, type LineDash, type LineHeads, type LineStyle, type SelectionAction, type SelectionArrange } from '$lib/table-menus';
	import type { PdfPages } from '$lib/table-render';
	import ActionMenu from '../ui/ActionMenu.svelte';
	import Button from '../ui/Button.svelte';
	import FloatingBar from '../ui/FloatingBar.svelte';
	import type { IconName } from '../ui/Icon.svelte';

	interface Props {
		/** Whether the selected blocks show their source line and kind tile; with `ondetails`, the bar has the Details switch. */
		details?: 'shown' | 'hidden' | 'mixed';
		ondetails?: (shown: boolean) => void;
		/** Whether the selected quotes are drawn as clippings (as their page prints them); with `onclipping`, the bar has the Clipping switch. */
		clipping?: 'on' | 'off' | 'mixed';
		onclipping?: (on: boolean) => void;
		/** Whether the one picture selected is being cropped; with `oncrop`, the bar has Crop. Unset when the selection can't be cropped. */
		crop?: 'off' | 'on';
		oncrop?: (on: boolean) => void;
		/**
		 * How the selected areas (or the area holding what is selected) set out what they hold; with
		 * `onarea`, the bar leads with the three layouts, the one in effect pressed. Unset when the selection speaks for no area.
		 */
		area?: AreaLayout | 'mixed';
		onarea?: (layout: AreaLayout) => void;
		/** How the selected lines are drawn; with `online`, the bar leads with their arrowheads and their stroke. Unset when something other than lines is selected. */
		line?: LineStyle;
		online?: (change: LineChange) => void;
		/** With it, the bar leads with Add: the Add menu, on the pieces of what is selected and the like of it. Not for lines, which have neither. */
		onadd?: () => void;
		/** The Add menu is open. */
		adding?: boolean;
		/** With it, the bar has Screenshot: the selected block's page as a picture beside it. */
		onscreenshot?: (pages?: PdfPages) => void;
		/** The selected block is a PDF: in place of Screenshot, a menu of which pages to set down as pictures. */
		pdf?: boolean;
		/** A screenshot is being taken. */
		shooting?: boolean;
		/** With it, the bar ends with what can be done to anything selected: Duplicate, Delete, and a ⋯ menu of the rest. */
		onaction?: (action: SelectionAction) => void;
		/** Which grouping the ⋯ menu offers. */
		arrange?: SelectionArrange;
		/** With `onsend`, the bar has Send to: the person's own places (`$lib/table-send`), each opening onto where in it. */
		send?: TableMenuItem[];
		onsend?: (value: string) => void;
		/** Called as Send to opens, to look again at where things can go. */
		onsendopen?: () => void;
		/** Something is being sent. */
		sending?: boolean;
		/**
		 * With `onlinks`, the bar has Link: arrows from what is selected to every page on the table it
		 * links to, or that links to it. `onlinkspreview` is told while Link is hovered or focused, to show
		 * them first; `links` says how many it found (once looked) and whether it is still looking.
		 */
		onlinks?: () => void;
		onlinkspreview?: (on: boolean) => void;
		links?: { count?: number; busy?: boolean };
		/** Icons alone, as on a phone, where the bar shares a row. */
		compact?: boolean;
	}

	let { send, onsend, onsendopen, sending = false, onadd, adding = false, details, ondetails, clipping, onclipping, crop, oncrop, area, onarea, line, online, onscreenshot, pdf = false, shooting = false, onaction, arrange, onlinks, onlinkspreview, links, compact = false }: Props = $props();

	const sends = $derived(!!onsend && !!send?.length);
	const own = $derived(!!((details && ondetails) || (clipping && onclipping) || (crop && oncrop) || onscreenshot || sends || onlinks));
	const linkLabel = $derived(links?.count === undefined ? 'Link' : links.count === 1 ? 'Link 1' : links.count ? `Link ${links.count}` : 'No links');
	const linkTitle = $derived(links?.busy ? 'Looking for pages on the table that this links with…' : links?.count === 0 ? 'Nothing else on the table links with this, or it’s all joined already' : 'Draw arrows to the pages on the table this links to, or that link to it');
	const adds = $derived(!!onadd && !line);
</script>

<!--
	What can be done to the things selected on a table: first what their kind offers (details, clipping, crop,
	a screenshot), then what any selection offers (a copy, removing it, and the rest under ⋯).
	It shows only while there is something to offer.
-->
{#snippet act(icon: IconName, label: string, onclick: () => void, more: { pressed?: boolean; expanded?: boolean; disabled?: boolean; busy?: boolean } = {})}
	{#if compact}
		<Button variant="icon" size="sm" {icon} {label} pressed={more.pressed} aria-expanded={more.expanded} disabled={more.disabled} aria-busy={more.busy} {onclick} />
	{:else}
		<Button variant="quiet" {icon} pressed={more.pressed} aria-expanded={more.expanded} disabled={more.disabled} aria-busy={more.busy} {onclick}>{label}</Button>
	{/if}
{/snippet}

{#if own || (area && onarea) || (line && online) || onaction || adds}
	<FloatingBar label="Selection" size="sm" class="table-selection-bar">
		{#if adds && onadd}
			{@render act('plus', 'Add', onadd, { pressed: adding, expanded: adding })}
			{#if own || (area && onarea)}<span class="floating-bar-divider" aria-hidden="true"></span>{/if}
		{/if}
		{#if area && onarea}
			{#each AREA_LAYOUTS as layout (layout.value)}
				<Button variant="icon" size="sm" icon={layout.icon} label={layout.label} pressed={area === layout.value} onclick={() => onarea(layout.value)} />
			{/each}
			{#if own}<span class="floating-bar-divider" aria-hidden="true"></span>{/if}
		{/if}
		{#if line && online}
			<ActionMenu label="Arrowheads" icon={LINE_HEADS.find((one) => one.value === line.heads)?.icon ?? 'arrow-end'} iconOnly items={LINE_HEADS} current={line.heads === 'mixed' ? '' : line.heads} side="top" onaction={(value) => online({ heads: value as LineHeads })} />
			<ActionMenu label="Line" icon={LINE_DASHES.find((one) => one.value === line.dash)?.icon ?? 'line-plain'} iconOnly items={LINE_DASHES} current={line.dash === 'mixed' ? '' : line.dash} side="top" onaction={(value) => online({ dash: value as LineDash })} />
			{#if own}<span class="floating-bar-divider" aria-hidden="true"></span>{/if}
		{/if}
		{#if details && ondetails}
			{@render act('properties', 'Details', () => ondetails(details !== 'shown'), { pressed: details === 'shown' })}
		{/if}
		{#if clipping && onclipping}
			{@render act('scissors', 'Clipping', () => onclipping(clipping !== 'on'), { pressed: clipping === 'on' })}
		{/if}
		{#if crop && oncrop}
			{@render act('crop', 'Crop', () => oncrop(crop !== 'on'), { pressed: crop === 'on' })}
		{/if}
		{#if onscreenshot && pdf}
			<ActionMenu label="PDF pages" icon="camera" iconOnly={compact} items={PDF_PAGE_CHOICES} side="top" disabled={shooting} onaction={(value) => onscreenshot(value as PdfPages)} />
		{:else if onscreenshot}
			{@render act('camera', 'Screenshot', () => onscreenshot(), { disabled: shooting, busy: shooting })}
		{/if}
		{#if onlinks}
			<Button
				variant={compact ? 'icon' : 'quiet'} size={compact ? 'sm' : undefined} icon="link" label={compact ? linkLabel : undefined} title={linkTitle}
				disabled={links?.count === 0} aria-busy={links?.busy}
				onclick={onlinks}
				onpointerenter={() => onlinkspreview?.(true)} onpointerleave={() => onlinkspreview?.(false)}
				onfocus={() => onlinkspreview?.(true)} onblur={() => onlinkspreview?.(false)}
			>{#if !compact}{linkLabel}{/if}</Button>
		{/if}
		{#if sends && send && onsend}
			<ActionMenu label="Send to" icon="send" iconOnly={compact} items={send} side="top" disabled={sending} onaction={onsend} onopen={onsendopen} />
		{/if}
		{#if onaction}
			{#if own || (area && onarea) || (line && online) || adds}<span class="floating-bar-divider" aria-hidden="true"></span>{/if}
			<Button variant="icon" size="sm" icon="duplicate" label="Duplicate" onclick={() => onaction('duplicate')} />
			<Button variant="icon" size="sm" icon="trash" label="Delete" onclick={() => onaction('delete')} />
			<ActionMenu label="More" icon="more" iconOnly chevron={false} items={selectionMore(arrange)} side="top" align="end" onaction={(value) => onaction(value as SelectionAction)} />
		{/if}
	</FloatingBar>
{/if}
