<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import SourceCard from './SourceCard.svelte';
	import { sourceInfo, type SourceId, type SourceLinkView } from '$lib/source-links';

	const { Story } = defineMeta({ title: 'Account/SourceCard', component: SourceCard, tags: ['!autodocs'] });

	const info = (id: SourceId) => sourceInfo(id)!;
	const nothing = () => {};
	const arena: SourceLinkView = { source: 'arena', account: 'casey', connected: true, scope: { span: 'week', from: '2026-11-24T00:00:00.000Z' }, linked: '2026-11-24T00:00:00.000Z' };
	const survey = { items: 1840, pictures: 1290, approximate: true, places: [{ id: 'mood', name: 'Mood', count: 412 }, { id: 'reading', name: 'Reading', count: 960 }, { id: 'kitchens', name: 'Kitchens', count: 468 }] };
</script>

<!-- Closed: one row each, saying where it stands. -->
<Story asChild name="Closed">
	<div style="display: grid; gap: 12px; max-width: 40rem; padding: 16px">
		{#each ['arena', 'raindrop', 'bluesky', 'mastodon', 'readwise', 'websites'] as const as id (id)}
			<SourceCard info={info(id)} link={id === 'arena' ? arena : id === 'mastodon' ? { source: 'mastodon', account: 'casey@social.coop', scope: {}, linked: '2026-11-20T00:00:00.000Z' } : undefined} status={id === 'arena' ? ({ source: 'arena', name: 'Are.na', documents: 212, synced: '2026-12-01T21:40:00Z', linked: true, configured: true } as never) : undefined} connectReady={id !== 'raindrop'} onconnect={nothing} onlink={nothing} onunlink={nothing} onsurvey={nothing} />
		{/each}
	</div>
</Story>

<!-- Opened before connecting: how far back to copy is chosen beside the button, past week to start. -->
<Story asChild name="Not linked yet">
	<div style="display: grid; gap: 16px; max-width: 40rem; padding: 16px">
		<SourceCard info={info('raindrop')} open connectReady onconnect={nothing} onlink={nothing} onunlink={nothing} onsurvey={nothing} />
		<SourceCard info={info('bluesky')} open connectReady onconnect={nothing} onlink={nothing} onunlink={nothing} onsurvey={nothing} />
		<SourceCard info={info('readwise')} open onlink={nothing} onunlink={nothing} onsurvey={nothing} />
	</div>
</Story>

<!-- Linked: the same choice is under "What to include", with dates for anything else. -->
<Story asChild name="Linked">
	<div style="display: grid; gap: 16px; max-width: 40rem; padding: 16px">
		<SourceCard info={info('arena')} open link={arena} {survey} connectReady onconnect={nothing} onlink={nothing} onunlink={nothing} onsurvey={nothing} />
	</div>
</Story>
