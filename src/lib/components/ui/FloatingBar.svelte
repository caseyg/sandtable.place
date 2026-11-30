<script lang="ts">
	import { setContext, type Snippet } from 'svelte';
	import { Toolbar } from '@ui-sdk/svelte/toolbar';

	interface Props {
		/** Names the bar for assistive technology, such as “Tools”. */
		label: string;
		/** Smaller buttons close together, for a bar tucked in a corner. */
		size?: 'sm' | 'md';
		/** Takes the width it is given and spreads its controls along it, as on a phone. */
		fill?: boolean;
		/** Drawn faint until it is pointed at or reached by keyboard, for a bar left behind when the others are put away. */
		faint?: boolean;
		class?: string;
		children: Snippet;
	}

	let { label, size = 'md', fill = false, faint = false, class: className = '', children }: Props = $props();

	// Buttons inside join the toolbar: one tab stop, with arrow keys between them.
	setContext('ui:toolbar', true);
</script>

<!--
	A bar of controls floating over a canvas: gray, one row, a hairline round it. `Button`s and
	`ActionMenu`s inside join its arrow keys. Every bar is the same height, whatever is in it, so
	bars side by side line up. Break it into groups with `<span class="floating-bar-divider">`.
-->
<Toolbar class="floating-bar floating-bar--{size} {fill ? 'floating-bar--fill' : ''} {faint ? 'floating-bar--faint' : ''} {className}" aria-label={label}>
	{@render children()}
</Toolbar>

<style>
	:global(.floating-bar) {
		display: flex;
		align-items: center;
		gap: 2px;
		box-sizing: border-box;
		width: max-content;
		max-width: 100%;
		height: var(--floating-bar-height);
		padding: var(--space-1);
		border: 1px solid var(--border);
		border-radius: var(--radius-md);
		background: var(--bg-primary);
		box-shadow: 0 6px 24px rgb(0 0 0 / 0.18);
		font-size: var(--fs-sm);
		overflow-x: auto;
		scrollbar-width: none;
	}

	:global(.floating-bar--sm) {
		box-shadow: 0 3px 12px rgb(0 0 0 / 0.14);
	}

	:global(.floating-bar--fill) {
		width: 100%;
		justify-content: space-between;
	}

	:global(.floating-bar--faint) {
		opacity: 0.55;
		box-shadow: none;
		transition: opacity 0.15s;
	}

	:global(.floating-bar--faint:hover),
	:global(.floating-bar--faint:has(:focus-visible)) {
		opacity: 1;
	}

	:global(.floating-bar > *) {
		flex: none;
	}

	:global(.floating-bar-divider) {
		flex: none;
		width: 1px;
		height: 1.25rem;
		margin: 0 var(--space-1);
		background: var(--border);
	}
</style>
