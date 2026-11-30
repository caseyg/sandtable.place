<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import HillChart, { type HillChartDot } from './HillChart.svelte';

	const { Story } = defineMeta({ title: 'Primitives/HillChart', component: HillChart, tags: ['!autodocs'] });

	const start: HillChartDot[] = [
		{ key: 'a', label: 'Notes on keeping a wiki in public', x: 22, href: '#a' },
		{ key: 'b', label: 'What tables are for', x: 46, href: '#b' },
		{ key: 'c', label: '2026-11-28 Changelog', x: 71, href: '#c' },
		{ key: 'd', label: 'A reply about feeds', x: 90, href: '#d' }
	];
	const stacked: HillChartDot[] = [
		{ key: 'a', label: 'First idea', x: 0 },
		{ key: 'b', label: 'Second idea', x: 0 },
		{ key: 'c', label: 'Third idea', x: 1 },
		{ key: 'd', label: 'A draft with a very long title that has to be cut short somewhere', x: 50 },
		{ key: 'e', label: 'Nearly out the door', x: 100 }
	];
</script>

<script lang="ts">
	let dots = $state(start);
	let last = $state('nothing yet');
	const move = (key: string, x: number) => { dots = dots.map((dot) => (dot.key === key ? { ...dot, x } : dot)); last = `${key} to ${x}`; };
</script>

<!-- What a visitor sees: dots only. Hover, focus or tap one for its label. -->
<Story name="Read only" args={{ dots: start, label: 'Drafts in progress' }} />

<!-- Editable: drag a dot along the hill, or focus it and press Left and Right (Shift for bigger steps, Home and End for the feet). A press without a drag follows the dot's link; a right-click reports `onmenu`. -->
<Story asChild name="Editable">
	<HillChart {dots} label="Drafts" editable onmove={move} onmenu={(key) => (last = `menu for ${key}`)} />
	<p class="said">Last: {last}</p>
</Story>

<!-- The one the page is about is larger, with a stronger label. -->
<Story name="Current" args={{ dots: start.map((dot) => ({ ...dot, current: dot.key === 'b' })), label: 'Drafts', editable: true }} />

<!-- Dots at one place stack upward; long labels are cut; labels past the top read back toward the middle. -->
<Story name="Stacked and long" args={{ dots: stacked, label: 'Drafts', editable: true }} />

<!-- Less height, for a panel. -->
<Story name="Compact" args={{ dots: start, label: 'Drafts', editable: true, compact: true }} />

<Story name="Empty" args={{ dots: [], label: 'Drafts' }} />

<Story name="Phone" args={{ dots: stacked, label: 'Drafts', editable: true }} globals={{ viewport: { value: 'mobile1' } }} />

<style>
	.said { color: var(--text-muted); font-size: var(--fs-sm); }
</style>
