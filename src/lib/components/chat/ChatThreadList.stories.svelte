<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import ChatThreadList from './ChatThreadList.svelte';
	import { threads } from './fixtures';

	const { Story } = defineMeta({ title: 'Chat/ChatThreadList', component: ChatThreadList, args: { threads, now: threads[0].updatedAt + 300_000 } });
</script>

<Story name="Threads" />

<!-- Opened beside a table: the chats that changed it come first, set apart, voice notes among them marked with a microphone. -->
<Story name="Beside a table" args={{ here: threads.slice(1, 3), hereLabel: 'This table', compact: true, current: threads[1].id }} />

<Story name="Empty" args={{ threads: [] }} />
