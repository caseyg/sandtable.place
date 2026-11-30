<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import MoreMenu from './MoreMenu.svelte';
	import type { ContextMenuItem } from './ContextMenu.svelte';

	const items: ContextMenuItem[] = [
		{ value: 'github', label: 'Open on GitHub', icon: 'github' },
		{ value: 'syndicate', label: 'Syndicate', icon: 'share' },
		{ value: 'delete', label: 'Delete draft…', destructive: true }
	];
	const openIt = async ({ canvasElement }: { canvasElement: HTMLElement }) => canvasElement.querySelector<HTMLElement>('.more-menu button')?.click();

	const { Story } = defineMeta({
		title: 'Primitives/MoreMenu',
		component: MoreMenu,
		parameters: { docs: { story: { height: '220px' } } },
		args: { label: 'More', items, onAction: () => {} }
	});
</script>

<script lang="ts">
	let last = $state('nothing yet');
</script>

<!-- A ⋯ button for what is done less often. Arrow keys, typeahead and Escape work as in any menu; what deletes comes last, after a separator. -->
<Story name="Closed">
	{#snippet template(args)}
		<MoreMenu {...args} onAction={(value) => (last = value)} />
		<p style="color: var(--text-secondary); font-size: var(--fs-sm);">Chosen: {last}</p>
	{/snippet}
</Story>

<Story name="Open" play={openIt} />

<!-- At the right of a bar the menu grows leftwards from the button. -->
<Story name="At the end" play={openIt}>
	{#snippet template(args)}
		<div style="display: flex; justify-content: flex-end;"><MoreMenu {...args} align="end" /></div>
	{/snippet}
</Story>

<!-- The small size sits in a list's rows, with a heading naming the row. -->
<Story name="Small, with a heading" args={{ size: 'sm', title: 'Micropub and syndication threads', items: [{ value: 'archive', label: 'Archive', hint: 'Out of the list, kept under Archived' }, { value: 'delete', label: 'Delete…', destructive: true }] }} play={openIt} />
