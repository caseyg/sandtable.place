<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import ActionMenu, { type ActionItem } from './ActionMenu.svelte';

	const items: ActionItem[] = [
		{ value: 'tidy', label: 'Tidy up', detail: 'Whatever suits' },
		{ value: 'grid', label: 'Grid', detail: 'Aligned', group: 'Rows and columns', keepOpen: true },
		{ value: 'row', label: 'One row', group: 'Rows and columns', keepOpen: true },
		{ value: 'tree', label: 'Tree', group: 'Following the arrows' },
		{ value: 'radial', label: 'Radial', group: 'Following the arrows', disabled: true }
	];

	const tools: ActionItem[] = [
		{ value: 'frame', label: 'Area', icon: 'frame', shortcut: 'F' },
		{ value: 'image', label: 'Picture…', icon: 'image' },
		{ value: 'square', label: 'Rectangle', icon: 'square', shortcut: 'R', group: 'Shapes' },
		{ value: 'circle', label: 'Ellipse', icon: 'circle', shortcut: 'O', group: 'Shapes' },
		{ value: 'more', label: 'More shapes', icon: 'shapes', group: 'Shapes', items: [{ value: 'star', label: 'Star' }, { value: 'heart', label: 'Heart' }] }
	];

	const { Story } = defineMeta({
		title: 'Primitives/ActionMenu',
		component: ActionMenu,
		parameters: { docs: { story: { height: '380px' } } },
		args: { label: 'Layout', icon: 'layout', items }
	});
</script>

<script lang="ts">
	let last = $state('nothing yet');
	let scope = $state('selection');
	let on = $state(false);
	let kept = $state('grid');
	let mode = $state(false);

	/** Cancels its touches, as a canvas that handles its own gestures does, so a tap on it sends no click. */
	function swallowsTouches(node: HTMLElement) {
		const cancel = (event: TouchEvent) => event.preventDefault();
		node.addEventListener('touchstart', cancel, { passive: false });
		return () => node.removeEventListener('touchstart', cancel);
	}
</script>

<!-- A split button, its label and a chevron, that opens a menu of things to do under headings. Arrow keys, typeahead and Escape work as in any menu. -->
<Story name="Actions">
	{#snippet template(args)}
		<ActionMenu {...args} onaction={(value) => (last = value)} />
		<p>Chosen: {last}</p>
	{/snippet}
</Story>

<!-- An icon that already says menu, such as ⋯, goes without the chevron and is a round button like its neighbours in a bar. -->
<Story name="Icon alone" args={{ label: 'More', icon: 'more', iconOnly: true, chevron: false }}>
	{#snippet template(args)}
		<ActionMenu {...args} onaction={(value) => (last = value)} />
	{/snippet}
</Story>

<!-- A scope at the top says what the actions apply to; changing it keeps the menu open. -->
<Story name="With a scope">
	{#snippet template(args)}
		<ActionMenu {...args} scope={{ label: 'Lay out', value: scope, choices: [{ value: 'selection', label: '3 selected' }, { value: 'table', label: 'The whole table' }] }} onscope={(value) => (scope = value)} onaction={(value) => (last = `${value} for ${scope}`)} />
		<p>Chosen: {last}</p>
	{/snippet}
</Story>

<!--
	A switch for a mode the actions leave on, and the button stays lit. While it is on the actions
	are one-of-many choices: picking one moves the check to it.
-->
<Story name="With a switch">
	{#snippet template(args)}
		<ActionMenu {...args} toggle={{ label: 'Auto layout', checked: on }} ontoggle={(checked) => (on = checked)} current={on ? kept : undefined} onaction={(value) => (kept = value)} pressed={on} />
	{/snippet}
</Story>

<!-- Several switches, one under another: each reports itself by its `value`. -->
<Story name="With several switches">
	{#snippet template(args)}
		<ActionMenu {...args} toggles={[{ value: 'auto', label: 'Auto layout', detail: on ? 'Tree' : undefined, checked: on }, { value: 'mindmap', label: 'Mind map mode', checked: mode }]} ontoggle={(checked, which) => (which === 'mindmap' ? (mode = checked) : (on = checked))} pressed={on || mode} />
	{/snippet}
</Story>

<!-- Icon only, for a row of tools: icons, key hints, and a second menu beside an item. -->
<Story name="Icon button with a second menu" args={{ label: 'More tools', icon: 'shapes', iconOnly: true, items: tools }} />

<!--
	A tap outside closes the menu even on a surface that cancels its touches (the gray one here, as
	the tables canvas does), where the tap sends no click. Dragging there leaves it open.
-->
<Story name="Beside a surface that takes its own touches">
	{#snippet template(args)}
		<ActionMenu {...args} onaction={(value) => (last = value)} />
		<div class="surface" {@attach swallowsTouches}></div>
	{/snippet}
</Story>

<style>
	.surface {
		height: 16rem;
		margin-top: 12rem;
		border-radius: var(--radius-md);
		background: var(--surface-2);
		touch-action: none;
	}
</style>
