<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import Spinner from './Spinner.svelte';

	const { Story } = defineMeta({ title: 'Primitives/Spinner', component: Spinner, parameters: { docs: { story: { height: '120px' } } } });
</script>

<!-- Work whose length isn't known: a ring that turns (slowly, for reduced motion). -->
<Story name="In the line" args={{ label: 'Taking the clipping' }} />

<Story name="Larger" args={{ label: 'Taking the clipping', size: 36 }} />

<!-- Laid over what the work will replace, in the middle of it. -->
<Story asChild name="Over something">
	<div style="position: relative; width: 240px; height: 96px; border: 1px solid var(--border)">
		<Spinner over label="Taking the clipping" />
	</div>
</Story>
