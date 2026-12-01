<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import SourceCard from './SourceCard.svelte';
	import { sourceInfo, type SourceId, type SourceLinkView } from '$lib/source-links';

	const { Story } = defineMeta({ title: 'Account/SourceCard', component: SourceCard, tags: ['!autodocs'] });

	const info = (id: SourceId) => sourceInfo(id)!;
	const nothing = () => {};
	const arena: SourceLinkView = { source: 'arena', account: 'casey', connected: true, scope: { span: 'week', from: '2026-11-24T00:00:00.000Z' }, linked: '2026-11-24T00:00:00.000Z' };
	const survey = { items: 1840, pictures: 1290, approximate: true, places: [{ id: 'mood', name: 'Mood', count: 412 }, { id: 'reading', name: 'Reading', count: 960 }, { id: 'kitchens', name: 'Kitchens', count: 468 }] };
	const readwiseSurvey = { items: 5400, pictures: 3200, places: [{ id: 'new', name: 'Inbox', count: 310 }, { id: 'later', name: 'Later', count: 890 }, { id: 'shortlist', name: 'Shortlist', count: 40 }, { id: 'archive', name: 'Archive', count: 3900 }, { id: 'highlights', name: 'Highlights', count: 260 }] };
	const readwiseStatus = { source: 'readwise', name: 'Readwise and Reader', documents: 5212, synced: '2026-12-01T22:20:00Z', linked: true, configured: true } as never;
	const readwise = (hook?: SourceLinkView['hook']): SourceLinkView => ({ source: 'readwise', hasToken: true, scope: { span: 'year', from: '2025-12-01T00:00:00.000Z' }, linked: '2026-11-30T00:00:00.000Z', ...(hook ? { hook } : {}) });
	const token = 'pQ7vX2mK9sLr4TzW8yBn3cHd6FgJ1aEu5oVi0qRtYkM';
	const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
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

<!-- Readwise's webhook: the closed line says whether it's on; opened, the address to copy and what to tick in Readwise. -->
<Story asChild name="Readwise webhook">
	<div style="display: grid; gap: 16px; max-width: 40rem; padding: 16px">
		<SourceCard info={info('readwise')} open link={readwise()} survey={readwiseSurvey} status={readwiseStatus} onlink={nothing} onunlink={nothing} onsurvey={nothing} onhook={nothing} origin="https://sandtable.place" />
		<SourceCard info={info('readwise')} open hookOpen link={readwise()} survey={readwiseSurvey} status={readwiseStatus} onlink={nothing} onunlink={nothing} onsurvey={nothing} onhook={nothing} origin="https://sandtable.place" />
		<SourceCard info={info('readwise')} open hookOpen link={readwise({ token, made: minutesAgo(3) })} survey={readwiseSurvey} status={readwiseStatus} onlink={nothing} onunlink={nothing} onsurvey={nothing} onhook={nothing} origin="https://sandtable.place" />
		<SourceCard info={info('readwise')} open hookOpen link={readwise({ token, made: minutesAgo(30), last: { at: minutesAgo(2), event: 'reader.non_feed_document.created' }, count: 14, hasSecret: true })} survey={readwiseSurvey} status={readwiseStatus} onlink={nothing} onunlink={nothing} onsurvey={nothing} onhook={nothing} origin="https://sandtable.place" />
	</div>
</Story>

<!-- The same, before the webhook existed: what a linked Readwise looked like. -->
<Story asChild name="Readwise linked">
	<div style="display: grid; gap: 16px; max-width: 40rem; padding: 16px">
		<SourceCard info={info('readwise')} open link={readwise()} survey={readwiseSurvey} status={readwiseStatus} onlink={nothing} onunlink={nothing} onsurvey={nothing} />
	</div>
</Story>

<!-- Asked for the past year: the week is copied, and the year waits for a yes with its count and cost. -->
<Story asChild name="Waiting for a yes">
	<div style="display: grid; gap: 16px; max-width: 40rem; padding: 16px">
		<SourceCard info={info('raindrop')} open link={{ source: 'raindrop', account: 'Casey', connected: true, scope: { span: 'week', from: '2026-11-24T00:00:00.000Z' }, count: { items: 14, pictures: 11 }, pending: { scope: { span: 'year', from: '2025-12-01T00:00:00.000Z' }, count: { items: 4212, pictures: 3370 } }, linked: '2026-12-01T00:00:00.000Z' }} survey={{ items: 61800, pictures: 49440, approximate: true, places: [{ id: '5', name: 'Reading', count: 4222 }, { id: '6', name: 'Import', count: 49579 }] }} connectReady onconnect={nothing} onlink={nothing} onunlink={nothing} onsurvey={nothing} />
	</div>
</Story>
