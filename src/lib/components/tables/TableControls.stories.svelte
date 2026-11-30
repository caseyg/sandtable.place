<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import TableControls from './TableControls.svelte';
	import { blocks, clippingParagraphs } from '$lib/storybook/fixtures';

	const { Story } = defineMeta({ title: 'Tables/TableControls', parameters: { layout: 'fullscreen' } });

	const noop = () => {};
	const owner = { editable: true, canUndo: true, canRedo: false, onundo: noop, onredo: noop, onfit: noop, onadd: noop, onmedia: noop, onlayout: noop, onautolayout: noop, onmindmap: noop, ondetails: noop, onselection: noop, voice: { status: 'off' as const, correct: true, arrange: false }, onvoice: noop };
</script>

<script lang="ts">
	let tool = $state('select');
	let geo = $state<string>();
	const pick = (next: string, shape?: string) => { tool = next; geo = shape; };
</script>

<!--
	Everything along the bottom of a table. The tools sit in the middle; undo, redo and fit to
	screen in the left corner, behind the switch for which bars show (press it: all, the tools
	alone, none; ⌘. does the same). Nothing about the document (publishing, posts, tags, saving) is
	here: that is `Tables/TableDocumentMenu`, beside the table's name.
-->
<Story name="Owner" asChild>
	<div class="table"><TableControls {...owner} {tool} {geo} ontool={pick} /></div>
</Story>

<!-- Add is the round button in the right corner; pressed while the block picker is open. -->
<Story name="Adding" asChild>
	<div class="table"><TableControls {...owner} {tool} {geo} ontool={pick} adding /></div>
</Story>

<!-- Between a phone and a desk the bars stack, and Add ends the upper row. -->
<Story name="Tablet" asChild>
	<div class="table" style="width: 760px; margin: 0 auto"><TableControls {...owner} {tool} {geo} ontool={pick} /></div>
</Story>

<!-- With blocks selected, what can be done to them shows just above the tools. -->
<Story name="Blocks selected" asChild>
	<div class="table"><TableControls {...owner} {tool} {geo} ontool={pick} selection={[{ id: 'a', type: 'post' }, { id: 'b', type: 'book' }]} details="shown" /></div>
</Story>

<!-- With a quote selected the bar has Clipping: its words as their page prints them, or as plain text. -->
<Story name="Quote selected" asChild>
	<div class="table"><TableControls {...owner} {tool} {geo} ontool={pick} selection={[{ id: 'a', type: 'quote' }]} details="shown" clipping="off" onclipping={noop} /></div>
</Story>

<Story name="Clipping selected" asChild>
	<div class="table"><TableControls {...owner} {tool} {geo} ontool={pick} selection={[{ id: 'a', type: 'quote' }]} details="shown" clipping="on" onclipping={noop} /></div>
</Story>

<!-- Words selected inside a quote: Clip is offered just under them, and sets them down as a clipping of their own. -->
<Story name="Words selected" asChild>
	<div class="table"><TableControls {...owner} {tool} {geo} ontool={pick} clip={{ x: 320, y: 180, top: 150 }} onclip={noop} /></div>
</Story>

<!-- A quote or clipping opened for choosing its words: the chooser is laid over the block (see Tables/ClipChooser). -->
<Story name="Words being chosen" asChild>
	<div class="table"><TableControls {...owner} {tool} {geo} ontool={pick} clip={{ x: 320, y: 180, top: 120, left: 160, words: { paragraphs: clippingParagraphs, selected: blocks.clippingLine.excerpt ?? '' } }} onclip={noop} onclipwords={noop} /></div>
</Story>

<!-- One block with a page selected, for Casey: Screenshot sets a picture of the whole page beside it, joined by an arrow. -->
<Story name="A link selected" asChild>
	<div class="table"><TableControls {...owner} {tool} {geo} ontool={pick} selection={[{ id: 'a', type: 'link' }]} details="shown" onscreenshot={noop} /></div>
</Story>

<!-- A PDF selected: in place of Screenshot, a menu of its first page or all its pages, set down as pictures. -->
<Story name="A PDF selected" asChild>
	<div class="table"><TableControls {...owner} {tool} {geo} ontool={pick} selection={[{ id: 'a', type: 'link' }]} details="shown" onscreenshot={noop} pdf /></div>
</Story>

<!-- While the screenshot is being taken the button waits. -->
<Story name="Taking a screenshot" asChild>
	<div class="table"><TableControls {...owner} {tool} {geo} ontool={pick} selection={[{ id: 'a', type: 'link' }]} details="shown" onscreenshot={noop} shooting /></div>
</Story>

<!-- While a PDF's pages are drawn, a bar above the tools says how many are on the table, and can stop the rest. -->
<Story name="Drawing pages" asChild>
	<div class="table"><TableControls {...owner} {tool} {geo} ontool={pick} progress={{ done: 5, of: 14 }} onstop={noop} /></div>
</Story>

<Story name="Drawing pages, phone" asChild>
	<div class="table" style="width: 390px"><TableControls {...owner} {tool} {geo} ontool={pick} compact progress={{ done: 5, of: 14 }} onstop={noop} /></div>
</Story>

<!--
	On a table the page says where the selection is, and its bar floats just above it (under it, or
	over it at the top, when there is no room), clear of the navigation and of the bars below.
-->
<Story name="Bar above the selection" asChild>
	<div class="table"><TableControls {...owner} {tool} {geo} ontool={pick} selection={[{ id: 'a', type: 'post' }]} details="shown" selectionBox={{ x: 420, y: 180, w: 240, h: 140 }} /></div>
</Story>

<Story name="Phone, bar above the selection" asChild>
	<div class="table phone"><TableControls {...owner} {tool} {geo} ontool={pick} selection={[{ id: 'a', type: 'link' }]} details="shown" onscreenshot={noop} crop="off" oncrop={noop} selectionBox={{ x: 60, y: 200, w: 200, h: 120 }} /></div>
</Story>

<!-- A narrow table, as on a phone: history and view move up above the tools, which keep three as buttons and the rest under More. Add is a round button of its own in the right corner above them. The bars share edges with each other and with the navigation above. -->
<Story name="Phone" asChild>
	<div class="table phone"><TableControls {...owner} {tool} {geo} ontool={pick} /></div>
</Story>

<Story name="Phone, adding" asChild>
	<div class="table phone"><TableControls {...owner} {tool} {geo} ontool={pick} adding /></div>
</Story>

<Story name="Phone, blocks selected" asChild>
	<div class="table phone"><TableControls {...owner} {tool} {geo} ontool={pick} selection={[{ id: 'a', type: 'post' }]} details="hidden" /></div>
</Story>

<Story name="Phone, a link selected" asChild>
	<div class="table phone"><TableControls {...owner} {tool} {geo} ontool={pick} selection={[{ id: 'a', type: 'link' }]} details="hidden" onscreenshot={noop} /></div>
</Story>

<!-- One picture selected: Crop joins what can be done to it. -->
<Story name="Phone, picture selected" asChild>
	<div class="table phone"><TableControls {...owner} {tool} {geo} ontool={pick} selection={[{ id: 'a', type: 'image' }]} details="shown" crop="off" oncrop={noop} /></div>
</Story>

<!-- Only the tools: history, view and the selection's bar are put away, and the switch stays, faint, where it was. -->
<Story name="Tools only" asChild>
	<div class="table"><TableControls {...owner} {tool} {geo} ontool={pick} bars="tools" selection={[{ id: 'a', type: 'post' }]} details="shown" /></div>
</Story>

<!-- Zen: nothing floats over the table but the switch that brings the bars back. -->
<Story name="Zen" asChild>
	<div class="table"><TableControls {...owner} {tool} {geo} ontool={pick} bars="none" /></div>
</Story>

<Story name="Phone, tools only" asChild>
	<div class="table phone"><TableControls {...owner} {tool} {geo} ontool={pick} bars="tools" /></div>
</Story>

<!-- On a phone the switch keeps its place above where the tools were, so pressing it again needs no reaching. -->
<Story name="Phone, zen" asChild>
	<div class="table phone"><TableControls {...owner} {tool} {geo} ontool={pick} bars="none" /></div>
</Story>

<!-- Visitors can only fit the view. -->
<Story name="Visitor" asChild>
	<div class="table"><TableControls onfit={noop} /></div>
</Story>

<style>
	.table { position: relative; height: 36rem; background: var(--bg-primary); }
	.table.phone { width: 390px; margin: 0 auto; border-inline: 1px solid var(--border); }
</style>
