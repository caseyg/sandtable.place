<script lang="ts" module>
	/** The corner of the page a floating button is pinned to; `top-right` sits just under the site navigation. */
	export type FloatingCorner = 'bottom-left' | 'bottom-right' | 'top-right';
</script>

<script lang="ts">
	import type { Snippet } from 'svelte';
	import Button from './Button.svelte';
	import type { IconName } from './Icon.svelte';

	interface Props {
		icon: IconName;
		/** Accessible name and tooltip, for a button showing only its icon. */
		label?: string;
		/**
		 * Pinned to this corner of the page. Leave out to show the button in place. It is put away while
		 * anything marked `data-covers="<corner>"` is open over the corner.
		 */
		corner?: FloatingCorner;
		/** One place in from the corner, when another floating button has the corner itself. */
		beside?: boolean;
		/** A larger circle, for the one thing a page is for doing, set where a thumb reaches it. */
		round?: boolean;
		/** For a button that shows or hides something: whether it is showing. */
		pressed?: boolean;
		/** A pulsing dot on the button's shoulder, while what it opens is working. */
		busy?: boolean;
		busyLabel?: string;
		onclick?: (event: MouseEvent) => void;
		class?: string;
		/** Words after the icon, for a button that says something, such as who else is here. */
		children?: Snippet;
		/** Something that goes with the button and floats beside it, on the side away from the corner: the people a count is of. */
		lead?: Snippet;
		[key: string]: unknown;
	}

	let { icon, label, corner, beside = false, round = false, pressed, busy = false, busyLabel = 'working', onclick, class: className = '', children, lead, ...rest }: Props = $props();
</script>

<!--
	A button that floats over a corner of the page: the sound switch at bottom left, the chat at
	bottom right, who else is here beside it. Drawn as a floating bar holding one control (the bar's
	height, corners, hairline and shadow) and inset like the site navigation, so everything pinned
	to the page's edges reads as one set. Gray, since it controls the page rather than going somewhere.
-->
<span class="floating-button {className}" class:floating-button--labelled={!!children} class:floating-button--round={round} data-corner={corner} data-beside={beside ? '' : undefined}>
	{@render lead?.()}
	{#if children}
		<Button {icon} {pressed} {onclick} {...rest}>{@render children()}</Button>
	{:else}
		<Button variant="icon" {icon} {label} {pressed} {onclick} {...rest} />
	{/if}
	{#if busy}<span class="floating-button-dot" role="status" aria-label={busyLabel}></span>{/if}
</span>

<style>
	.floating-button {
		position: relative;
		display: inline-flex;
		gap: var(--nav-inset);
		/* Its own type size, whatever the page around it uses (a table's page is scaled for its canvas). */
		font-size: var(--fs-base);
	}

	.floating-button :global(.button) {
		height: var(--floating-bar-height);
		min-width: var(--floating-bar-height);
		border-color: var(--border);
		border-radius: var(--radius-md);
		background: var(--bg-primary);
		box-shadow: 0 3px 12px rgb(0 0 0 / 0.14);
		color: var(--text-secondary);
	}

	.floating-button :global(.button--icon) {
		width: var(--floating-bar-height);
	}

	/* The icon is the same weight with words after it as alone. */
	.floating-button :global(.button svg) {
		flex: none;
		width: 20px;
		height: 20px;
	}

	/* Round, it is the size of a thumb, with a heavier mark and the tools' deeper shadow. */
	.floating-button--round :global(.button) {
		width: var(--floating-button-round);
		height: var(--floating-button-round);
		border-radius: 50%;
		box-shadow: 0 6px 24px rgb(0 0 0 / 0.18);
		color: var(--text-primary);
	}

	.floating-button--round :global(.button svg) {
		width: 24px;
		height: 24px;
	}

	.floating-button--round :global(.button[aria-pressed='true']) {
		background: linear-gradient(var(--surface-2), var(--surface-2)), var(--bg-primary);
	}

	.floating-button--labelled :global(.button) {
		gap: var(--space-2);
		padding: 0 var(--space-3);
		font-size: var(--fs-sm);
	}

	@media (hover: hover) {
		.floating-button :global(.button:hover:not([data-disabled])) {
			color: var(--text-primary);
			border-color: var(--border-strong);
			/* The page shows through a surface tint, so the hover colour is laid over the page colour. */
			background: linear-gradient(var(--surface-2), var(--surface-2)), var(--bg-primary);
		}
	}

	.floating-button-dot {
		position: absolute;
		top: 0.4rem;
		right: 0.4rem;
		width: 0.5rem;
		height: 0.5rem;
		border-radius: 50%;
		background: var(--text-primary);
		animation: floating-button-pulse 1.2s ease-in-out infinite;
		pointer-events: none;
	}

	@keyframes floating-button-pulse {
		50% {
			opacity: 0.3;
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.floating-button-dot {
			animation: none;
		}
	}

	[data-corner] {
		position: fixed;
		z-index: var(--z-nav);
	}

	[data-corner$='left'] {
		left: calc(var(--nav-inset) + env(safe-area-inset-left));
	}

	/* `--floating-clear-right` is the width of anything a page stands down its right edge, such as a sidebar. */
	[data-corner$='right'] {
		right: calc(var(--nav-inset) + var(--floating-clear-right, 0px) + env(safe-area-inset-right));
	}

	[data-corner^='bottom'] {
		bottom: calc(var(--nav-inset) + env(safe-area-inset-bottom));
	}

	[data-corner^='top'] {
		top: calc(var(--nav-lane) + var(--nav-inset));
	}

	/* Beside the button that has the corner, as far from it as that is from the edge. */
	:global(body:has(.floating-button[data-corner='bottom-right']:not([data-beside]))) [data-corner='bottom-right'][data-beside],
	:global(body:has(.floating-button[data-corner='top-right']:not([data-beside]))) [data-corner='top-right'][data-beside] {
		right: calc(2 * var(--nav-inset) + var(--floating-bar-height) + var(--floating-clear-right, 0px) + env(safe-area-inset-right));
	}

	:global(body:has(.floating-button[data-corner='bottom-left']:not([data-beside]))) [data-corner='bottom-left'][data-beside] {
		left: calc(2 * var(--nav-inset) + var(--floating-bar-height) + env(safe-area-inset-left));
	}

	/* Clear of the docked chat's sidebar. */
	@media (min-width: 900px) {
		:global(html[data-chat-dock='side']) [data-corner$='right'] {
			right: calc(var(--chat-dock-width) + 2 * var(--nav-inset) + var(--floating-clear-right, 0px));
		}
	}

	/*
	 * A menu or sheet opened over a corner (marked `data-covers="top-right"`) has the corner while
	 * it is open: the buttons there step aside rather than lie over its controls.
	 */
	:global(body:has([data-covers~='top-right'])) [data-corner='top-right'],
	:global(body:has([data-covers~='bottom-right'])) [data-corner='bottom-right'],
	:global(body:has([data-covers~='bottom-left'])) [data-corner='bottom-left'] {
		display: none;
	}

	/* Just above the chat's folded bottom sheet on phones, and under it when it's pulled up. */
	:global(html[data-chat-dock='sheet']) [data-corner^='bottom'] {
		bottom: calc(var(--chat-sheet-rest, 0px) + var(--nav-inset));
		z-index: calc(var(--z-menu) - 1);
	}
</style>
