<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import { stageTags, type StagedTags } from '$lib/tag-edits';
	import TagPopover, { type TagTarget } from './TagPopover.svelte';

	const { Story } = defineMeta({ title: 'Tags/TagPopover', component: TagPopover, tags: ['!autodocs'] });

	const noop = () => {};
	const suggestions = ['changelog', 'indieweb', 'reading', 'research', 'tables'];
	const one: TagTarget[] = [{ ref: 'post:/2026/11/13/against-disliteracy/', tags: ['reading', 'tables'] }];
	const several: TagTarget[] = [
		{ ref: 'post:/2026/11/13/against-disliteracy/', tags: ['reading', 'tables'] },
		{ ref: 'raindrop:101', tags: ['reading', 'research', 'indieweb'] },
		{ ref: 'readwise:book:7', tags: ['reading'] }
	];
</script>

<script lang="ts">
	// A working editor: adding and removing change what it shows, as on a table.
	let staged = $state<StagedTags>({});
	const known = Object.fromEntries(several.map((target) => [target.ref, target.tags]));
	const refs = several.map((target) => target.ref);
	const live = $derived(several.map((target) => ({ ...target, edit: staged[target.ref] })));
</script>

<!-- One thing: each tag is a button that takes it off; the field adds one. Save waits for a change. -->
<Story asChild name="One thing">
	<TagPopover targets={one} {suggestions} onadd={noop} onremove={noop} onsave={noop} onclose={noop} />
</Story>

<!-- Several together: a tag only some of them have says how many. Try it: removed tags are struck through and come back with a press, added ones are outlined. -->
<Story asChild name="Several things">
	<TagPopover targets={live} {suggestions} onadd={(tags) => (staged = stageTags(staged, refs, { add: tags }, known))} onremove={(tag) => (staged = stageTags(staged, refs, { remove: [tag] }, known))} onsave={() => (staged = {})} onclose={noop} />
</Story>

<Story asChild name="With changes">
	<TagPopover targets={[{ ...one[0], edit: { add: ['indieweb'], remove: ['tables'] } }]} {suggestions} onadd={noop} onremove={noop} onsave={noop} onclose={noop} />
</Story>

<Story asChild name="No tags yet">
	<TagPopover targets={[{ ref: 'raindrop:102', tags: [] }]} {suggestions} onadd={noop} onremove={noop} onsave={noop} onclose={noop} />
</Story>

<Story asChild name="Reading">
	<TagPopover targets={[{ ref: 'raindrop:102' }]} reading onadd={noop} onremove={noop} onsave={noop} onclose={noop} />
</Story>

<Story asChild name="Could not save">
	<TagPopover targets={[{ ...one[0], edit: { add: ['indieweb'], remove: [] } }]} problem="Raindrop couldn’t be reached." onadd={noop} onremove={noop} onsave={noop} onclose={noop} />
</Story>

<Story asChild name="Phone">
	<div style="width: 18rem;"><TagPopover targets={several} {suggestions} onadd={noop} onremove={noop} onsave={noop} onclose={noop} /></div>
</Story>
