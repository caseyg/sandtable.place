<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import type { TableContextState } from '$lib/table-menus';
	import TableContextMenu from './TableContextMenu.svelte';

	const { Story } = defineMeta({ title: 'Tables/TableContextMenu', parameters: { docs: { story: { height: '620px' } } } });

	const table: TableContextState = { selection: [], tool: 'select', canUndo: true, canRedo: false, auto: true, media: true, voice: { status: 'off', correct: true, arrange: false, commands: true }, published: false, post: true, history: true, mindMap: false, reorganize: true };
	const selected: TableContextState = { ...table, selection: [{ id: 'a', type: 'post' }, { id: 'b', type: 'note' }, { id: 'c', type: 'book' }], details: 'shown', autoLayout: 'tree', mindMap: true };
	const link: TableContextState = { ...table, selection: [{ id: 'a', type: 'link' }], details: 'shown', screenshot: 'ready' };
</script>

<script lang="ts">
	let empty = $state<TableContextMenu>();
	let some = $state<TableContextMenu>();
	let one = $state<TableContextMenu>();
	let paper = $state<TableContextMenu>();
	let picture = $state<TableContextMenu>();
	let areaMenu = $state<TableContextMenu>();
	let chosen = $state('nothing yet');
	const open = (menu: TableContextMenu | undefined) => (event: MouseEvent) => { event.preventDefault(); void menu?.openAt({ x: event.clientX, y: event.clientY }); };
</script>

<!-- Right-clicking the canvas with nothing selected: everything the toolbar does for the whole table. Layouts, tools, the voice note and Post each open a second menu. -->
<Story asChild name="Nothing selected">
	<div class="area" role="presentation" oncontextmenu={open(empty)}>Right-click anywhere in this box. Chose: {chosen}</div>
	<TableContextMenu bind:this={empty} state={table} onlayout={(layout, scope) => (chosen = `${layout} for the ${scope}`)} ontool={(tool, geo) => (chosen = geo ? `${tool} ${geo}` : tool)} onadd={() => (chosen = 'add')} onmedia={() => {}} onmindmap={(on) => (chosen = on ? 'mind map mode on' : 'mind map mode off')} />
</Story>

<!-- With things selected, what applies to them comes first: lay out the selection, details, and tags among what ⋯ holds. Auto layout is on here, so its layout is checked under the whole table; so is mind map mode, which adds a row for its list of keys. -->
<Story asChild name="With a selection">
	<div class="area" role="presentation" oncontextmenu={open(some)}>Right-click anywhere in this box. Chose: {chosen}</div>
	<TableContextMenu bind:this={some} state={selected} onlayout={(layout, scope) => (chosen = `${layout} for the ${scope}`)} ondetails={(shown) => (chosen = shown ? 'show details' : 'hide details')} />
</Story>

<!-- One block with a page selected, for Casey: Screenshot, as on the selection bar. -->
<Story asChild name="A link selected">
	<div class="area" role="presentation" oncontextmenu={open(one)}>Right-click anywhere in this box. Chose: {chosen}</div>
	<TableContextMenu bind:this={one} state={link} onscreenshot={() => (chosen = 'screenshot')} ondetails={(shown) => (chosen = shown ? 'show details' : 'hide details')} />
</Story>

<!-- A PDF selected: its first page or all its pages, as on the selection bar. -->
<Story asChild name="A PDF selected">
	<div class="area" role="presentation" oncontextmenu={open(paper)}>Right-click anywhere in this box. Chose: {chosen}</div>
	<TableContextMenu bind:this={paper} state={{ ...link, pdf: true }} onscreenshot={(pages) => (chosen = `pdf pages: ${pages}`)} />
</Story>

<!-- One picture selected, already cropped: Crop, and Reset crop to show it whole again. -->
<Story asChild name="A cropped picture">
	<div class="area" role="presentation" oncontextmenu={open(picture)}>Right-click anywhere in this box. Chose: {chosen}</div>
	<TableContextMenu bind:this={picture} state={{ ...table, selection: [{ id: 'a', type: 'image' }], details: 'shown', crop: 'off', cropped: true }} oncrop={(on) => (chosen = on ? 'crop' : 'done cropping')} onresetcrop={() => (chosen = 'reset crop')} />
</Story>

<!-- An area selected (or something inside one): Area layout opens the three ways it sets out what it holds, the one in effect checked. -->
<Story asChild name="An area">
	<div class="area" role="presentation" oncontextmenu={open(areaMenu)}>Right-click anywhere in this box. Chose: {chosen}</div>
	<TableContextMenu bind:this={areaMenu} state={{ ...table, selection: [{ id: 'f', type: 'frame' }], area: 'row' }} onarea={(layout) => (chosen = `area ${layout}`)} onlayout={(layout, scope) => (chosen = `${layout} for the ${scope}`)} />
</Story>

<style>
	.area { display: grid; place-items: center; width: 28rem; height: 12rem; border: 1px dashed var(--border-strong); color: var(--text-secondary); font-size: var(--fs-sm); }
</style>
