<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import { blocks, clippingPictures, feedItems } from '$lib/storybook/fixtures';
	import { useClippingPictures } from '$lib/table-clipping';
	import type { Block } from '$lib/tables';
	import type { SourceFilter } from '$lib/table-sources';
	import { socialLinks } from '$lib/table-pieces';
	import { renderSocialSnapshotBody, type SocialSnapshot } from '$lib/social-snapshots';
	import BlockPicker from './BlockPicker.svelte';

	const { Story } = defineMeta({ title: 'Tables/BlockPicker', component: BlockPicker, tags: ['!autodocs'] });

	const all: Block[] = Object.values(blocks);
	useClippingPictures(clippingPictures);
	/** A page's passages: two whose clippings have been taken, and one still its words. */
	const passages = async (): Promise<Block[]> => [{ ...blocks.clipping, form: undefined }, { ...blocks.clippingLine, form: undefined }, { ...blocks.quote, url: '/2026/11/06/changelog/#:~:text=Third', excerpt: 'A third paragraph whose clipping hasn’t come yet, so it shows as its words.' }];
	/** Stands in for site search: filters the fixtures by kind and title. */
	async function search(query: string, filter: SourceFilter): Promise<Block[]> {
		if (!query.trim() && filter === 'all') return [];
		if (filter === 'readwise') return saved.filter((block) => block.title.toLowerCase().includes(query.trim().toLowerCase()));
		return all.filter((block) => (filter === 'all' || block.kind === filter) && block.title.toLowerCase().includes(query.trim().toLowerCase()));
	}
	/** Articles saved to Readwise, as the site's own copy answers them. */
	const saved: Block[] = [
		{ kind: 'link', url: 'https://www.robinsloan.com/lab/new-avenues/', title: 'New avenues for the internet', meta: 'Readwise · robinsloan.com · 2026-10-02', icon: '📖', excerpt: 'Notes on small, homemade software and the web as a place you can still build a house.', ref: 'readwise:document:01a' },
		{ kind: 'link', url: 'https://maggieappleton.com/garden-history', title: 'A brief history of digital gardens', meta: 'Readwise · maggieappleton.com · 2026-09-18', icon: '📖', excerpt: 'The phrase goes back to hypertext gardens in the nineties, and came round again with personal wikis.', ref: 'readwise:document:01b' },
		{ kind: 'link', url: 'https://readwise.io/bookreview/101', title: 'How Buildings Learn', meta: 'Readwise · 2026-08-30', icon: '📖', excerpt: 'All buildings are predictions. All predictions are wrong.', ref: 'readwise:book:101' }
	];
	const unavailable = async () => null;
	/** Stands in for reading a page: a picture, a social post and paragraphs. */
	const passage = (n: number, words: string): Block => ({ ...blocks.quote, url: `/wiki/aesthetic-crisis#:~:text=${n}`, excerpt: words });
	const longPage = async (): Promise<Block[]> => [
		passage(1, 'Like the society to which it has played the faithful servant, the university is bankrupt. This bankruptcy is not only financial.'),
		{ kind: 'link', url: 'https://example.org/budget', title: 'the budget cuts', meta: 'example.org', icon: '🔗' },
		passage(2, 'Incongruous architecture, the ghosts of vanished ideals, the vista of a dead future: these are the remains of the university.'),
		blocks.image,
		passage(3, 'We work and we borrow in order to work and to borrow. And the jobs we work toward are the jobs we already have.'),
		{ kind: 'link', url: 'https://example.org/debt', title: 'student debt', meta: 'example.org', icon: '🔗' },
		{ kind: 'link', url: 'https://example.org/work', title: 'a history of work', meta: 'example.org', icon: '🔗' },
		passage(4, 'It makes little sense, then, to think of the university as an ivory tower in Arcadia, as either idyllic or idle.')
	];
	const pieces = async (): Promise<Block[]> => [blocks.image, blocks.socialPost, blocks.quote, { ...blocks.quote, url: '/wiki/aesthetic-crisis#:~:text=Second', excerpt: 'A second paragraph, long enough to be taken on its own and set out beside the first.' }];
	/** A liked Bluesky post with two links in its words, a link card for the first, and a post it quotes. */
	const likedPost: SocialSnapshot = {
		version: 1, url: 'https://bsky.app/profile/octothorp.es/post/3xyz', platform: 'bluesky', published: '2026-11-19T12:00:00Z', fetchedAt: '2026-11-20T12:00:00Z', images: [],
		author: { name: 'Octothorpes Protocol', handle: '@octothorp.es', url: 'https://bsky.app/profile/octothorp.es' },
		html: '<p>beware of Brain Meth and aspire to Brain Coffee <a href="https://www.mmmx.cloud/brain-meth">www.mmmx.cloud/brain-meth</a> vs <a href="https://www.mmmx.cloud/brain-coffee">www.mmmx.cloud/brain-coffee</a></p>',
		preview: { url: 'https://www.mmmx.cloud/brain-meth', title: 'Brain Meth', description: 'Brain Meth is distinct from [[Brain Crack]] because it is productive. Not in the sense that it enables you to work logically towards your goals.' },
		quote: { version: 1, url: 'https://bsky.app/profile/shannonmattern.bsky.social/post/3abc', platform: 'bluesky', published: '2026-11-18T12:00:00Z', fetchedAt: '2026-11-20T12:00:00Z', images: [], author: { name: 'Shannon Mattern', handle: '@shannonmattern.bsky.social', url: 'https://bsky.app/profile/shannonmattern.bsky.social' }, html: '<p>Small, weird, local: a torch worth carrying.</p>' }
	};
	const liked: Block = { kind: 'post', url: '/2026/11/19/liked/', title: 'Post by Octothorpes Protocol', meta: 'like · 2026-11-19', icon: '⭐', excerpt: 'beware of Brain Meth and aspire to Brain Coffee' };
	/** Stands in for reading the like's page: the post it saved, then what that post leads to. */
	const postPieces = async (): Promise<Block[]> => {
		const body = new DOMParser().parseFromString(`<div class="body">${renderSocialSnapshotBody(likedPost)}</div>`, 'text/html').body;
		return [{ kind: 'post', url: likedPost.url, title: likedPost.author.name, meta: likedPost.author.handle, icon: '🦋', excerpt: 'beware of Brain Meth and aspire to Brain Coffee' }, ...socialLinks(body, location.origin)];
	};
	/** A clipping on the table, and what the Add menu offers of it: the links in its words, then its page's other passages. */
	const clipping: Block = { ...blocks.quote, title: 'Discomfort with Gold OA', url: 'https://example.com/essay#:~:text=If%20you%20are', excerpt: 'If you are someone like me, who keeps an eye on developments related to open access, you noticed that the University of California and Elsevier announced a pretty big deal, though not a Big Deal.' };
	const clippingPieces = async (): Promise<Block[]> => [
		{ kind: 'link', url: 'https://example.edu/uc-elsevier', title: 'announced a pretty big deal', meta: 'example.edu' },
		clipping,
		{ ...clipping, url: 'https://example.com/essay#:~:text=In%20this%20essay', excerpt: 'In this essay, I’m going to make the case that open access agreements that rely upon a pay-to-publish model are good for the groups who sign them.' }
	];
	const add = (added: Block[]) => console.log('add', added);
	const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
	/** Likeness that never answers: the list's place is held. */
	const looking = () => new Promise<Block[]>(() => {});
	/** A page that can't be read the first time it is asked for, and can the second. */
	let asked = 0;
	const unread = async (): Promise<Block[]> => {
		await wait(900);
		if (asked++ % 2 === 0) throw new Error('unread');
		return [blocks.quote, blocks.arenaImage];
	};
	/** Likeness found a part at a time: what looks like the picture, then what reads like it, which reorders the list. */
	const streamed = async (_things: unknown, onpart?: (found: Block[]) => void): Promise<Block[]> => {
		await wait(900);
		onpart?.([blocks.arenaImage, blocks.arenaLink]);
		await wait(1500);
		onpart?.([blocks.arenaLink, blocks.arenaImage, blocks.raindrop]);
		await wait(1500);
		return [blocks.arenaLink, blocks.raindrop, blocks.arenaImage, blocks.arenaText];
	};
	/** Search whose sources answer one after another: the site, then each of the owner's saves. */
	const slowSearch = async (query: string, filter: SourceFilter, _limit?: number, onpart?: (found: Block[]) => void): Promise<Block[]> => {
		const site = await search(query, filter);
		await wait(700);
		onpart?.(site);
		await wait(1400);
		onpart?.([...site, saved[0]]);
		await wait(1400);
		return [...site, ...saved];
	};
	/** A sticky's likes before: the model has to read it first. */
	const stickyBefore = async (): Promise<Block[]> => { await wait(1200); return [blocks.arenaImage, blocks.arenaLink, blocks.raindrop, blocks.arenaText]; };
	/** And now: what shares its words straight away, then the likes in meaning. */
	const stickyNow = async (_things: unknown, onpart?: (blocks: Block[]) => void): Promise<Block[]> => { onpart?.([blocks.arenaText, blocks.raindrop]); await wait(1200); return [blocks.arenaImage, blocks.arenaLink, blocks.raindrop, blocks.arenaText]; };
	/** Passages found inside a saved page, as likeness sets them out: quotes of it that open at their words. */
	const passageOf = (text: string): Block => ({ kind: 'quote', url: blocks.raindrop.url + '#:~:text=' + encodeURIComponent(text.split(' ').slice(0, 8).join(' ')), title: blocks.raindrop.title, meta: 'Raindrop · robinsloan.com', excerpt: text });
	const pagesOnly = async (): Promise<Block[]> => [blocks.raindrop, blocks.arenaLink, blocks.arenaText, blocks.arenaImage];
	const withPassages = async (): Promise<Block[]> => [
		blocks.raindrop,
		passageOf('A program written for four people at a kitchen table can skip everything a product needs: accounts, onboarding, growth. What is left is the part that does the thing, and that part is small.'),
		passageOf('The house metaphor holds: you can add a room when the family needs one, and nobody asks whether it scales.'),
		blocks.arenaLink, blocks.arenaText, blocks.arenaImage
	];
	/** Stands in for the week's posts and saves. */
	const recent = async (since: Date) => feedItems().filter((item) => Date.parse(item.at) >= since.getTime());
	/** Stands in for likeness by the stored vectors. */
	const similar = async (): Promise<Block[]> => [blocks.arenaImage, blocks.arenaLink, blocks.raindrop, blocks.arenaText];
	/** The same page saved in Readwise and in Raindrop, as likeness finds it: twice. */
	const twice = async (): Promise<Block[]> => [blocks.arenaLink, { ...blocks.raindrop, kind: 'link', url: 'https://robinsloan.com/lab/new-avenues?utm_source=newsletter', meta: 'Readwise · robinsloan.com · 2026-10-02', icon: '📖' }, blocks.arenaText, blocks.raindrop];
</script>

<Story asChild name="Results">
	<div class="dock"><BlockPicker {search} onadd={add} onclose={() => {}} query="a" /></div>
</Story>

<Story asChild name="Are.na, browsing">
	<div class="dock"><BlockPicker {search} onadd={add} onclose={() => {}} filter="arena" /></div>
</Story>

<!-- Signed in, the owner also gets Raindrop. -->
<Story asChild name="Owner, Raindrop">
	<div class="dock"><BlockPicker {search} onadd={add} onclose={() => {}} owner filter="raindrop" /></div>
</Story>

<!-- And what was saved to Readwise: articles by their whole text, and books highlighted elsewhere. -->
<Story asChild name="Owner, Readwise">
	<div class="dock"><BlockPicker {search} onadd={add} onclose={() => {}} owner filter="readwise" /></div>
</Story>

<!-- An address typed or pasted in the search box is offered as a link; Enter adds it too. -->
<Story asChild name="A link typed">
	<div class="dock"><BlockPicker {search} onadd={add} onclose={() => {}} query="tabletop.grantcuster.com" /></div>
</Story>

<!-- On a phone the menu is a sheet from under the navigation to the tools, and the list has what is left of it. -->
<Story asChild name="Phone">
	<div class="dock phone"><BlockPicker {search} {recent} onadd={add} onclose={() => {}} tab="recent" owner /></div>
</Story>

<Story asChild name="Empty query">
	<div class="dock"><BlockPicker {search} onadd={add} /></div>
</Story>

<!-- For Casey, the selected block's list starts with Screenshot: the whole page as a picture beside the block. -->
<Story asChild name="Screenshot of the selected page">
	<div class="dock"><BlockPicker {search} {pieces} source={blocks.wiki} onscreenshot={() => console.log('screenshot')} onadd={add} onclose={() => {}} /></div>
</Story>

<!-- A PDF selected: its first page, or all its pages, as pictures. -->
<Story asChild name="Pages of the selected PDF">
	<div class="dock"><BlockPicker {search} pieces={async () => []} source={{ ...blocks.wiki, kind: 'link', url: 'https://example.com/paper.pdf', title: 'A paper' }} onscreenshot={(pages) => console.log('pages', pages)} pdf onadd={add} onclose={() => {}} /></div>
</Story>

<!-- A page with nothing to take from it still offers its screenshot. -->
<Story asChild name="Screenshot, no pieces">
	<div class="dock"><BlockPicker {search} pieces={async () => []} source={blocks.wiki} onscreenshot={() => {}} shooting onadd={add} onclose={() => {}} /></div>
</Story>

<!-- A page being read for the first time: gray lines hold its pieces' place under the screenshot button. -->
<Story asChild name="Pieces, reading">
	<div class="dock"><BlockPicker {search} pieces={looking} similar={looking} source={blocks.arenaLink} onscreenshot={() => {}} recent={recent} onadd={add} onclose={() => {}} /></div>
</Story>

<!-- A page that couldn't be read says so, and can be asked for again. -->
<Story asChild name="Pieces, page not read">
	<div class="dock"><BlockPicker {search} pieces={unread} source={blocks.arenaLink} onscreenshot={() => {}} onadd={add} onclose={() => {}} /></div>
</Story>

<!-- A page that was read and has nothing to take says so beside Screenshot, in place of a blank list. -->
<Story asChild name="Pieces, nothing on the page">
	<div class="dock"><BlockPicker {search} pieces={async () => []} source={blocks.arenaLink} onscreenshot={() => {}} onadd={add} onclose={() => {}} /></div>
</Story>

<!-- Opened with a block selected: its page's pieces come first, and the ones already on the table are gray. -->
<Story asChild name="Pieces of the selected page">
	<div class="dock"><BlockPicker {search} {pieces} source={blocks.wiki} placed={[blocks.quote.url]} onadd={add} onclose={() => {}} /></div>
</Story>

<!-- A page's passages shown as their clippings, each loaded as it scrolls into view; one not yet taken shows its words. -->
<Story asChild name="Pieces as clippings">
	<div class="dock"><BlockPicker {search} pieces={passages} source={{ ...blocks.wiki, url: '/2026/11/06/changelog/', title: 'Changelog' }} onadd={add} onclose={() => {}} /></div>
</Story>

<!-- A long page: a box filters its pieces, passages of words carry no icon, and each link sits under the paragraph it is in. -->
<Story asChild name="A long page, filtered">
	<div class="dock"><BlockPicker {search} pieces={longPage} source={blocks.wiki} onscreenshot={() => {}} onadd={add} onclose={() => {}} /></div>
</Story>

<!-- A social post's pieces are also what it leads to: the links in its words, its link card and the post it quotes. One is on the table already. -->
<Story asChild name="Links in a social post">
	<div class="dock"><BlockPicker {search} pieces={postPieces} source={liked} placed={['= mmmx.cloud/brain-coffee']} onscreenshot={() => {}} onadd={add} onclose={() => {}} /></div>
</Story>

<!-- A clipping selected: the links in its words come first, as further pieces of it, then the rest of its page. -->
<Story asChild name="Links in a clipping">
	<div class="dock"><BlockPicker {search} pieces={clippingPieces} source={clipping} placed={[clipping.url]} onadd={add} onclose={() => {}} /></div>
</Story>

<!-- An Are.na channel selected: its pieces are the blocks it holds, in its order. One is on the table already. -->
<Story asChild name="Blocks of an Are.na channel">
	<div class="dock"><BlockPicker {search} pieces={async () => [blocks.arenaImage, blocks.arenaLink, blocks.arenaText]} source={blocks.arenaChannel} placed={[blocks.arenaLink.url]} onscreenshot={() => {}} onadd={add} onclose={() => {}} /></div>
</Story>

<!-- Blocks already on the table are gray in the results. -->
<Story asChild name="Placed blocks in gray">
	<div class="dock"><BlockPicker {search} onadd={add} placed={[blocks.article.url]} query="a" /></div>
</Story>

<!-- Without a search index (such as `vite dev` before a search build), links still work. -->
<Story asChild name="No search index">
	<div class="dock"><BlockPicker search={unavailable} onadd={add} query="cage" /></div>
</Story>

<!-- With a feed, the menu has a Recent list, and a button that keeps the picker open as a sidebar. -->
<Story asChild name="Recent, in the menu">
	<div class="dock"><BlockPicker {search} {recent} onadd={add} onclose={() => {}} onpin={() => {}} tab="recent" /></div>
</Story>

<!-- Kept open down the right of the page for a roundup: it opens on the week, and what is on the table is gray. -->
<Story asChild name="Sidebar" parameters={{ layout: 'fullscreen' }}>
	<div class="page"><BlockPicker {search} {recent} pinned onadd={add} onclose={() => {}} onpin={() => {}} placed={[blocks.arenaImage.url + ' ' + blocks.arenaImage.image, blocks.repost.url]} /></div>
</Story>

<!-- Opened with a block selected, the owner gets its page's pieces and what is saved that is like it, beside the week and search. -->
<Story asChild name="A block selected, every list">
	<div class="dock"><BlockPicker {search} {pieces} {similar} {recent} source={blocks.wiki} onadd={add} onclose={() => {}} /></div>
</Story>

<!-- A picture finds what looks like it. It has no page to take pieces from, so the picker opens on Similar. -->
<Story asChild name="Similar to a picture">
	<div class="dock"><BlockPicker {search} pieces={async () => []} {similar} source={blocks.arenaImage} placed={[blocks.raindrop.url]} onadd={add} onclose={() => {}} /></div>
</Story>

<!-- A link saved in two sources is one line that names both. -->
<Story asChild name="The same link from two sources">
	<div class="dock"><BlockPicker {search} pieces={async () => []} similar={twice} source={blocks.arenaImage} onadd={add} onclose={() => {}} /></div>
</Story>

<style>
	.page { min-height: 100vh; }
	.dock { width: 22rem; height: 36rem; }
	.dock.phone { width: 374px; height: 40rem; }
</style>

<!-- A sticky or text box selected: what reads like its words. -->
<Story asChild name="Similar to a sticky">
	<div class="dock"><BlockPicker {search} {pieces} {similar} {recent} like={[{ words: 'Why do kettles whistle? Something about steam and a narrow gap.' }]} linkFrom={['sticky']} onaddlinked={add} onadd={add} onclose={() => {}} /></div>
</Story>

<!-- Several things selected, of any kind: what is like more of them comes first. -->
<!-- Nothing found yet: gray lines in the shape of the list, in place of a word at the bottom. -->
<Story asChild name="Similar, looking">
	<div class="dock"><BlockPicker {search} similar={looking} source={blocks.arenaImage} onadd={add} onclose={() => {}} /></div>
</Story>

<!-- What is like the selection comes a part at a time: lines fade in, glide when a fuller answer reorders them, and gray lines wait under them until the last. -->
<Story asChild name="Similar, as it is found">
	<div class="dock"><BlockPicker {search} similar={streamed} source={blocks.arenaImage} onadd={add} onclose={() => {}} /></div>
</Story>

<!-- A sticky's likes as they came before: nothing but gray lines until the model has read the sticky (1.2 s, the usual wait measured on sandtable.place). -->
<Story asChild name="Similar, a sticky, waiting on the model">
	<div class="dock"><BlockPicker {search} similar={stickyBefore} like={[{ words: 'Why do kettles whistle? Something about steam and a narrow gap.' }]} onadd={add} onclose={() => {}} /></div>
</Story>

<!-- Now: what shares the sticky's words at once, then what is like it in meaning in its place. -->
<Story asChild name="Similar, a sticky, words first">
	<div class="dock"><BlockPicker {search} similar={stickyNow} like={[{ words: 'Why do kettles whistle? Something about steam and a narrow gap.' }]} onadd={add} onclose={() => {}} /></div>
</Story>

<!-- Before passages: what is like a sticky about homemade software is whole pages only. -->
<Story asChild name="Similar, pages only">
	<div class="dock"><BlockPicker {search} similar={pagesOnly} like={[{ words: 'software you make for your friends, like cooking a meal' }]} onadd={add} onclose={() => {}} /></div>
</Story>

<!-- Now: the paragraphs inside a page that are most like it, set in under that page; added, each is a clipping of its page. -->
<Story asChild name="Similar, with passages">
	<div class="dock"><BlockPicker {search} similar={withPassages} like={[{ words: 'software you make for your friends, like cooking a meal' }]} onadd={add} onclose={() => {}} /></div>
</Story>

<!-- The owner's search: the site's results first, then each of the saved sources under them as it answers. -->
<Story asChild name="Search, as it is found">
	<div class="dock"><BlockPicker search={slowSearch} owner onadd={add} query="a" /></div>
</Story>

<Story asChild name="Similar to several things">
	<div class="dock"><BlockPicker {search} {pieces} {similar} {recent} like={[{ block: blocks.wiki }, { words: 'Why do kettles whistle?' }, { block: blocks.arenaImage }]} placed={[blocks.raindrop.url]} linkFrom={['a', 'b', 'c']} onaddlinked={add} onadd={add} onclose={() => {}} /></div>
</Story>
