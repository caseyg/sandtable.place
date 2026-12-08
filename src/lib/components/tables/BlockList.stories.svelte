<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import { blocks } from '$lib/storybook/fixtures';
	import { blockKey, type Block } from '$lib/tables';
	import BlockList from './BlockList.svelte';

	const { Story } = defineMeta({ title: 'Tables/BlockList', component: BlockList, tags: ['!autodocs'] });

	const rows = [blocks.note, blocks.arenaImage, blocks.raindrop, blocks.book, blocks.wiki, blocks.arenaText].map((block) => ({ block }));
	const add = (added: Block[]) => console.log('add', added);
	const frame = 'width: 22rem; height: 30rem; padding: var(--space-4); border: 1px solid var(--border); display: flex;';
</script>

<!-- A click adds a line; shift-click selects a range, and ⌘ or Ctrl-click one line at a time. -->
<Story asChild name="Lines">
	<div style={frame}><BlockList groups={[{ rows }]} onadd={add} /></div>
</Story>

<!-- Three selected: dragging any of them takes all three, and the bar at the bottom adds them together. -->
<Story asChild name="Several selected">
	<div style={frame}><BlockList groups={[{ rows }]} onadd={add} selected={rows.slice(1, 4).map((row) => blockKey(row.block))} /></div>
</Story>

<!-- Lines already on the table stay where they are in the list, gray, and can't be added twice. A click on one goes to it on the table. -->
<Story asChild name="Some on the table">
	<div style={frame}><BlockList groups={[{ rows: rows.map((row, at) => ({ ...row, placed: at % 2 === 1 })) }]} onadd={add} ongoto={(block) => console.log('go to', block)} /></div>
</Story>

<!-- Under headings, with a note at the end of each line: the feed's days and times. -->
<Story asChild name="Grouped, with notes">
	<div style={frame}>
		<BlockList
			groups={[
				{ label: 'Today', rows: rows.slice(0, 2).map((row, at) => ({ ...row, note: ['2:10 pm', '9:41 am'][at] })) },
				{ label: 'Yesterday', rows: rows.slice(2, 5).map((row, at) => ({ ...row, note: ['8:15 pm', '1:02 pm', '7:30 am'][at], placed: at === 1 })) },
				{ label: 'Wednesday, Nov 25', rows: rows.slice(5).map((row) => ({ ...row, note: '11:48 am' })) }
			]}
			onadd={add}
		/>
	</div>
</Story>

<Story asChild name="Empty">
	<div style={frame}><BlockList groups={[{ rows: [] }]} onadd={add} empty="Nothing matches." /></div>
</Story>

<!-- Nothing has come yet: gray lines in the shape of the list hold its place, breathing one after another. -->
<Story asChild name="Loading">
	<div style={frame}><BlockList groups={[{ rows: [] }]} onadd={add} busy /></div>
</Story>

<!-- Some have come and more are on their way: a couple of gray lines under them. -->
<Story asChild name="More on the way">
	<div style={frame}><BlockList groups={[{ rows: rows.slice(0, 2) }]} onadd={add} busy /></div>
</Story>

<!-- Posts on X saved under their author's name: each line leads with what the post says, and names who said it underneath. -->
<Story asChild name="Posts on X">
	<div style={frame}>
		<BlockList
			groups={[{ rows: [
				{ kind: 'raindrop', url: 'https://twitter.com/CaseyG/status/1647637267383562241', title: 'Gary Chou (garychou)', meta: 'Raindrop · twitter.com · 2023-04-16', excerpt: 'Sad that beanie weather is behind us', icon: '💧' },
				{ kind: 'raindrop', url: 'https://twitter.com/CaseyG/status/1652873012851376129', title: 'Gary Chou (garychou)', meta: 'Raindrop · twitter.com · 2023-05-01', excerpt: 'This month has been bonkers (in a good way)', icon: '💧' },
				{ kind: 'raindrop', url: 'https://twitter.com/CaseyG/status/1691814793475240323', title: 'Gary Chou (garychou)', meta: 'Raindrop · twitter.com · 2023-08-17', excerpt: 'For everyone who is mostly sedentary WFH, give pigeon pose a try', icon: '💧' },
				{ kind: 'raindrop', url: 'https://twitter.com/CaseyG/status/1647679247169773569', title: 'Gary Chou (garychou)', meta: 'Raindrop · twitter.com · 2023-04-16', excerpt: 'I can only work on things in the (often random) order my brain allows me to', icon: '💧' },
				{ kind: 'raindrop', url: 'https://twitter.com/CaseyG/status/1641549391457824768', title: 'Gary Chou (garychou)', meta: 'Raindrop · twitter.com · 2023-03-31', excerpt: 'People often ask: "what exactly can I expect to learn from a Studio at @orbitalnyc?" Studios aren’t instructional courses with a set curriculum.', icon: '💧' },
				{ kind: 'raindrop', url: 'https://twitter.com/garychou/status/1202853651263430656', title: 'Twitter', meta: 'Raindrop · twitter.com · 2019-12-06', icon: '💧' },
				blocks.raindrop
			].map((block) => ({ block: block as Block })) }]}
			onadd={add}
		/>
	</div>
</Story>
