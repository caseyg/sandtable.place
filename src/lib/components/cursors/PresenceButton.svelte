<script lang="ts">
	import { FloatingButton, type FloatingCorner } from '$lib/components/ui';
	import type { Followable } from '$lib/here.svelte';
	import PresencePeople from './PresencePeople.svelte';

	interface Props {
		/** Other visitors on the page. */
		others: number;
		/** On a table: the others whose view can be followed, each shown in their cursor's color. */
		people?: Followable[];
		/** One of them was pressed: follow their view, or stop if it is being followed. */
		onfollow?: (id: string) => void;
		/** Whether your pointer is on the page, so you can chat by it. Never on a touch screen. */
		canChat?: boolean;
		onclick?: () => void;
		/** The corner it floats in, beside the chat's button when that is there too. Leave out to show it in place. */
		corner?: FloatingCorner;
	}

	let { others, people = [], onfollow, canChat = false, onclick, corner }: Props = $props();
</script>

{#snippet faces()}<PresencePeople {people} {onfollow} />{/snippet}

<!-- How many others are reading this page, and the key that opens cursor chat. On a table, the others stand beside it, to follow. -->
<FloatingButton class="presence" icon="chat" {corner} beside {onclick} disabled={!canChat} aria-keyshortcuts={canChat ? 'C' : undefined} lead={people.length ? faces : undefined}>
	{others === 1 ? '1 other here' : `${others} others here`}{#if canChat}<span class="hint"> · Press C to chat</span>{/if}
</FloatingButton>

<style>
	/* Without a pointer to chat by it only says who is here, so it isn't drawn as switched off. */
	:global(.presence .button[data-disabled]) {
		opacity: 1;
		cursor: default;
	}

	.hint {
		color: var(--text-muted);
		font-weight: var(--fw-regular);
	}
</style>
