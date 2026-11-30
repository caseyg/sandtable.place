<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import Skeleton from './Skeleton.svelte';

	const { Story } = defineMeta({ title: 'Primitives/Skeleton', component: Skeleton });
</script>

<!-- The place of something on its way: it fills the box it is put in, and breathes (holding still for reduced motion). -->
<Story asChild name="On its way">
	<div style="display: flex; gap: 20px">
		<div style="width: 160px; height: 207px"><Skeleton label="Page 1, being drawn" /></div>
		<div style="width: 240px; height: 135px"><Skeleton label="Slide 2, being drawn" /></div>
	</div>
</Story>

<!-- Expected, but nothing is fetching or making it yet. -->
<Story asChild name="Still">
	<div style="width: 160px; height: 207px"><Skeleton still label="Page 1" /></div>
</Story>
