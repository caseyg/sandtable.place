<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import Slider from './Slider.svelte';

	const { Story } = defineMeta({ title: 'Primitives/Slider', tags: ['autodocs'] });
</script>

<!-- Drag the thumb, press the line, or use the arrow keys. -->
<Story name="Default" asChild>
	<div style="width: 20rem"><Slider label="Volume" value={40} /></div>
</Story>

<!-- A few steps: the thumb lands on each. -->
<Story name="Steps" asChild>
	<div style="width: 20rem"><Slider label="Version" min={0} max={6} value={4} valueText="28 Nov, 14:32" /></div>
</Story>

<Story name="At the ends" asChild>
	<div style="display: grid; gap: var(--space-3); width: 20rem">
		<Slider label="Start" value={0} />
		<Slider label="End" value={100} />
	</div>
</Story>

<Story name="Disabled" asChild>
	<div style="width: 20rem"><Slider label="Volume" value={40} disabled /></div>
</Story>
