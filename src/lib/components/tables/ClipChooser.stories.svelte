<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import { blocks, clippingParagraphs } from '$lib/storybook/fixtures';
	import ClipChooser from './ClipChooser.svelte';
	import ClipWords from './ClipWords.svelte';

	const { Story } = defineMeta({ title: 'Tables/ClipChooser', component: ClipChooser, tags: ['!autodocs'], parameters: { layout: 'fullscreen' } });
	let chosen = $state('');
</script>

<!--
	A clipping opened to change its words (a double-click or double-tap on a table): the paragraphs
	around them, its own words marked, a handle at each end to drag. Clip photographs the words chosen.
-->
<Story asChild name="Clipping, choosing words">
	<ClipChooser left={24} top={24} paragraphs={clippingParagraphs} selected={blocks.clippingLine.excerpt ?? ''} onchange={(words) => (chosen = words)} onclip={() => {}} />
	<output class="chosen">{chosen}</output>
</Story>

<!-- A plain quote opened: all of its words chosen, to take fewer. Its page couldn't be read, so its own words are all there is. -->
<Story asChild name="Quote, its own words">
	<ClipChooser left={24} top={24} paragraphs={[blocks.clipping.excerpt ?? '']} selected={blocks.clipping.excerpt ?? ''} onclip={() => {}} />
</Story>

<!-- On a phone it is as wide as the window allows, and stays inside it. -->
<Story asChild name="Phone" globals={{ viewport: { value: 'mobile1' } }}>
	<ClipChooser left={300} top={500} paragraphs={clippingParagraphs} selected={blocks.clippingLine.excerpt ?? ''} onclip={() => {}} />
</Story>

<!-- The words alone, as the chooser holds them. -->
<Story asChild name="Words">
	<div class="words"><ClipWords paragraphs={clippingParagraphs} selected={blocks.clipping.excerpt ?? ''} /></div>
</Story>

<style>
	.chosen { position: fixed; inset: auto 24px 24px; font-size: var(--fs-xs); }
	.words { width: 22rem; padding: var(--space-4) var(--space-4) var(--space-6); }
</style>
