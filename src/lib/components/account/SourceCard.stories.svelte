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

<!-- Before connecting: how far back to copy is chosen beside the button, past week to start. -->
<Story asChild name="Not linked yet">
	<div style="display: grid; gap: 16px; max-width: 40rem; padding: 16px">
		<SourceCard info={info('raindrop')} connectReady onconnect={nothing} onlink={nothing} onunlink={nothing} onsurvey={nothing} />
		<SourceCard info={info('bluesky')} connectReady onconnect={nothing} onlink={nothing} onunlink={nothing} onsurvey={nothing} />
		<SourceCard info={info('readwise')} onlink={nothing} onunlink={nothing} onsurvey={nothing} />
	</div>
</Story>

<!-- Linked: the same choice is under "What to include", with dates for anything else. -->
<Story asChild name="Linked">
	<div style="display: grid; gap: 16px; max-width: 40rem; padding: 16px">
		<SourceCard info={info('arena')} link={arena} {survey} connectReady onconnect={nothing} onlink={nothing} onunlink={nothing} onsurvey={nothing} />
	</div>
</Story>
