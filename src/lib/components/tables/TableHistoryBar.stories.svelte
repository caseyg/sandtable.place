<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import TableHistoryBar, { type HistoryMoment } from './TableHistoryBar.svelte';

	const { Story } = defineMeta({ title: 'Tables/TableHistoryBar', tags: ['autodocs'] });

	const today = new Date('2026-11-29T12:00:00');
	/** A table worked on over three days, a version every few minutes, and the table as it is. */
	const moments: HistoryMoment[] = [
		...Array.from({ length: 24 }, (_, n) => ({ at: new Date(Date.parse('2026-11-27T09:10:00') + n * 2.1 * 3_600_000).toISOString() })),
		{ at: today.toISOString(), now: true }
	];
</script>

<script lang="ts">
	let index = $state(15);
	let playing = $state(false);
	$effect(() => {
		if (!playing) return;
		const timer = setInterval(() => {
			if (index >= moments.length - 1) playing = false;
			else index += 1;
		}, 350);
		return () => clearInterval(timer);
	});
</script>

<!-- Drag the line, or play it: the time says which version is shown, and Restore brings it back. -->
<Story name="Scrubbing" asChild>
	<div style="position: relative; height: 12rem">
		<TableHistoryBar {moments} bind:index {playing} onplay={(on) => { if (on && index >= moments.length - 1) index = 0; playing = on; }} {today} />
	</div>
</Story>

<!-- At the right end the table is as it is now, and there is nothing to restore. -->
<Story name="Now" asChild>
	<div style="position: relative; height: 12rem"><TableHistoryBar {moments} index={moments.length - 1} {today} /></div>
</Story>

<Story name="Playing" asChild>
	<div style="position: relative; height: 12rem"><TableHistoryBar {moments} index={6} playing {today} /></div>
</Story>

<!-- A version from another year says so. -->
<Story name="Long ago" asChild>
	<div style="position: relative; height: 12rem"><TableHistoryBar moments={[{ at: '2025-03-02T08:05:00' }, ...moments]} index={0} {today} /></div>
</Story>

<!-- A table with no versions kept yet: only itself. -->
<Story name="No versions yet" asChild>
	<div style="position: relative; height: 12rem"><TableHistoryBar moments={[{ at: today.toISOString(), now: true }]} index={0} {today} /></div>
</Story>

<Story name="Reading" asChild>
	<div style="position: relative; height: 12rem"><TableHistoryBar moments={[{ at: today.toISOString(), now: true }]} index={0} loading {today} /></div>
</Story>

<Story name="Version unreadable" asChild>
	<div style="position: relative; height: 12rem"><TableHistoryBar {moments} index={3} error="That version couldn’t be read." {today} /></div>
</Story>

<Story name="Phone" asChild>
	<div style="position: relative; width: 390px; height: 12rem; border: 1px dashed var(--border)"><TableHistoryBar {moments} index={15} {today} /></div>
</Story>
