<script lang="ts">
	import { Button, FloatingBar } from '$lib/components/ui';
	import type { Followable } from '$lib/here.svelte';

	interface Props {
		/** The others on a table whose view can be followed. */
		people: Followable[];
		/** One of them was pressed: follow their view, or stop if it is being followed. */
		onfollow?: (id: string) => void;
		/** The most shown; a page's count says how many there are in all. */
		most?: number;
	}

	let { people, onfollow, most = 5 }: Props = $props();

	const shown = $derived(people.slice(0, most));
</script>

<!--
	The other people on a table, each a dot in their cursor's color. Pressing one follows their
	view; the one being followed is ringed, and pressing it again lets go.
-->
<FloatingBar label="People here" size="sm" class="presence-people">
	{#each shown as person, index (person.id)}
		<Button variant="quiet" class="presence-person" pressed={person.following} aria-label="Follow person {index + 1}’s view" label={person.following ? 'Stop following' : 'Follow'} onclick={() => onfollow?.(person.id)}>
			<span class="dot" style:--person-color={person.color}></span>
		</Button>
	{/each}
</FloatingBar>

<style>
	/* The pinned button beside it sets its own buttons' look; these stay the bar's. */
	:global(.floating-button .presence-people .button.presence-person),
	:global(.presence-people .button.presence-person) {
		width: calc(var(--floating-bar-height) - 2 * var(--space-1) - 2px);
		min-width: 0;
		height: calc(var(--floating-bar-height) - 2 * var(--space-1) - 2px);
		padding: 0;
		border: 0;
		border-radius: var(--radius-sm);
		background: none;
		box-shadow: none;
	}

	.dot {
		box-sizing: border-box;
		width: 1rem;
		height: 1rem;
		border: 1px solid var(--border-strong);
		border-radius: 50%;
		background: var(--person-color);
	}

	:global(.presence-person[aria-pressed='true']) .dot {
		outline: 2px solid var(--person-color);
		outline-offset: 2px;
	}

	@media (hover: hover) {
		:global(.floating-button .presence-people .button.presence-person:hover) {
			background: var(--surface-2);
		}
	}

	/* A phone's corner has room for three. */
	@media (max-width: 600px) {
		:global(.presence-people .presence-person:nth-child(n + 4)) {
			display: none;
		}
	}
</style>
