<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import HillSpark from './HillSpark.svelte';

	const { Story } = defineMeta({ title: 'Primitives/HillSpark', component: HillSpark, tags: ['!autodocs'] });
</script>

<!-- The hill chart at the size of a word, as beside the "Drafts" heading on /posts while the chart is folded away. -->
<Story name="A few dots" args={{ xs: [22, 46, 71, 90] }} />
<Story name="Both feet and the top" args={{ xs: [0, 50, 100] }} />
<Story name="Empty" args={{ xs: [] }} />
<Story asChild name="Beside a heading">
	<p style="display:flex;align-items:center;gap:var(--space-2);margin:0">Drafts <HillSpark xs={[22, 46, 71, 90]} /></p>
</Story>
