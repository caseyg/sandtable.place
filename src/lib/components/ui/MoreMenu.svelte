<script lang="ts">
	import Button from './Button.svelte';
	import ContextMenu, { type ContextMenuItem, type ContextMenuPoint } from './ContextMenu.svelte';

	interface Props {
		/** Names the button, such as “More” or “Actions for this chat”. */
		label: string;
		items: ContextMenuItem[];
		onAction: (value: string) => unknown;
		/** Names what the actions are for, as the menu's heading. */
		title?: string;
		size?: 'sm' | 'md';
		/** Which edge of the button the menu lines up with. */
		align?: 'start' | 'end';
		/** Whether the menu is open, for a row that shows its button only on hover. */
		open?: boolean;
	}

	let { label, items, onAction, title, size = 'md', align = 'start', open = $bindable(false) }: Props = $props();

	let menu = $state<ContextMenu>();
	let holder = $state<HTMLSpanElement>();

	async function show(point: ContextMenuPoint) {
		open = true;
		try { await menu?.openAt(point); } finally { open = false; }
	}

	/** Opens the menu at a point, such as a right-click on the row the button is in. */
	export function openAt(point: ContextMenuPoint) { return show(point); }

	function press() {
		const box = holder?.getBoundingClientRect();
		if (!box) return;
		void show({ x: align === 'end' ? box.right : box.left, y: box.bottom + 2 });
	}
</script>

<!--
	A ⋯ button that opens the site's context menu: the few things done less often, and anything
	that deletes, kept out of the way. Destructive items come last, after a separator.
-->
<span class="more-menu" bind:this={holder}>
	<Button variant="icon" {size} icon="more" {label} aria-haspopup="menu" aria-expanded={open} onclick={press} />
</span>
<ContextMenu bind:this={menu} {title} {items} {onAction} {align} />

<style>
	.more-menu {
		display: inline-flex;
	}
</style>
