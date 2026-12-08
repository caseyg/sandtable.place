<script lang="ts">
	import { blockIcon, KIND_LABEL, type Block } from '$lib/tables';
	import { cropPlacement, type PictureCrop } from '$lib/table-crop';
	import { fetchSourcePost, isSitePostLink, isSocialPiece, isSourcePost, sourceView, type SourceView } from '$lib/table-post-source';
	import { clippingSrc, isClipping } from '$lib/table-clipping';
	import { sizedPicture } from '$lib/table-render';
	import ArenaBlock from './ArenaBlock.svelte';
	import Clipping from './Clipping.svelte';
	import SocialBlock from './SocialBlock.svelte';
	import SourceCard from './SourceCard.svelte';
	import Skeleton from '../ui/Skeleton.svelte';
	import Spinner from '../ui/Spinner.svelte';
	import Icon from '../ui/Icon.svelte';
	import { isBareTweetTitle, isTweetUrl } from '$lib/post-words';

	interface Props {
		block: Block;
		/**
		 * `tile` fills the box it is given: a block on a table, or a table's thumbnail. Pictures lead
		 * where there is one; text blocks are outlined in the site's blue. `row` is a line in a list of results.
		 */
		layout?: 'tile' | 'row';
		/** In a row, a passage of words is drawn without an icon (only what has a picture or leads somewhere carries one) and without its page's name, which every passage in the list shares. */
		lean?: boolean;
		/**
		 * In a row, leads with the block's words rather than its title, which is then named on the line
		 * underneath: for a list where several lines share one title. A post on X always leads with its words.
		 */
		saying?: boolean;
		/** Draws the tile without its text, for thumbnails too small to read. */
		bare?: boolean;
		/** Shows the block's details: its source line (site, author, year) and the kind tile in the corner. */
		details?: boolean;
		/**
		 * How a note, like or repost reads where it came from. Tiles fetch it themselves (`fetchSourcePost`);
		 * stories pass it in, and null keeps the plain tile.
		 */
		source?: SourceView;
		/** A clipping's picture, where it isn't the one the site serves for its words (`clippingSrc`): stories pass one in. */
		clipSrc?: string;
		/** The part of the picture a tile shows (`$lib/table-crop`); without one, a picture block shows all of it. */
		crop?: PictureCrop | null;
		/**
		 * The width of the copy of a whole-page screenshot to show (`screenshotWidth`): the canvas says
		 * how large the block is drawn. Without one, the lightest copy. Other pictures have one size.
		 */
		pictureWidth?: number;
		/**
		 * The block's picture is being made (a PDF's page, set down before it is drawn): until it has
		 * one, the tile is an empty page that breathes, the size its picture will be.
		 */
		arriving?: boolean;
		/** A clipping shown as still being taken, whatever its picture says: stories pass it. */
		taking?: boolean;
		class?: string;
	}

	let { block, layout = 'tile', bare = false, details = true, lean = false, saying = false, source, clipSrc, crop = null, pictureWidth, arriving = false, taking = false, class: className = '' }: Props = $props();

	// A tile draws a block like its source where it has one: a Bluesky or Mastodon post as that post, the site's
	// notes as they read on the site, Are.na as Are.na. Rows (the picker) and bare thumbnails stay plain.
	const native = $derived(layout === 'tile' && !bare);
	let fetched = $state<SourceView>(null);
	$effect(() => {
		fetched = null;
		// A plain link to one of the site's posts (an older table's) draws as that post too.
		if (!native || source !== undefined || !(isSourcePost(block) || isSitePostLink(block))) return;
		let current = true;
		void fetchSourcePost(block.url).then((post) => {
			if (current) fetched = sourceView(post);
		});
		return () => {
			current = false;
		};
	});
	const view = $derived(source === undefined ? fetched : source);

	let failed = $state(false);
	let loaded = $state(false);

	/** Pictures fade in as they arrive rather than popping in; one already loaded shows at once. */
	function arrive(img: HTMLImageElement) {
		if (img.complete && img.naturalWidth) loaded = true;
	}
	const image = $derived(failed ? undefined : sizedPicture(block.image, pictureWidth));
	/** Waiting for its picture: only a tile, and only while it has none. */
	const waiting = $derived(arriving && !image && layout === 'tile');
	/** A whole-page screenshot on its way (`screenshotBlock`): drawn as a browser window, with a camera at work in it. */
	const shooting = $derived(waiting && block.kind === 'image' && !!block.meta?.startsWith('Whole page'));
	const shotHost = $derived.by(() => {
		try { return new URL(block.url).host.replace(/^www\./, ''); } catch { return block.url; }
	});
	const tone = $derived(image || waiting ? 'picture' : 'text');
	// The whole picture, set behind the window its crop leaves.
	const placed = $derived(crop && image && layout === 'tile' ? cropPlacement(crop) : null);
	// A quote leads with its words and names the page they come from underneath.
	const quote = $derived(block.kind === 'quote' && !!block.excerpt);
	// A post's title names only who wrote it, so in a list it leads with what it says, and the line under it says who.
	const tweet = $derived(isTweetUrl(block.url));
	const said = $derived(layout === 'row' && !quote && !!block.excerpt?.trim() && (saying || tweet));
	const heading = $derived(quote || said ? block.excerpt! : block.title);
	const line = $derived(quote ? block.title : said ? saidLine() : block.meta);

	/** Who said it, then where it was kept and when; a post's site goes without saying. */
	function saidLine() {
		const parts = (block.meta ?? '').split(' · ').map((part) => part.trim()).filter((part) => part && !(tweet && /^(?:(?:www\.|mobile\.)?(?:twitter|x)\.com)$/i.test(part)));
		const who = tweet && isBareTweetTitle(block.title) ? '' : block.title.trim();
		return [who, ...parts].filter(Boolean).join(' · ');
	}
	const wordy = $derived(lean && layout === 'row' && block.kind === 'quote' && !image);
</script>

{#snippet plain()}
<article class="block-card block-card--{layout} block-card--{tone} block-card--{block.kind} {className}" class:bare class:plain={!details} class:wordy class:said data-kind={block.kind}>
	{#if image}
		<div class="media" class:cropped={!!placed}>
			<!-- Until the picture has come in, the place it fills breathes, rather than standing empty. -->
			{#if !loaded && layout === 'tile'}<div class="under"><Skeleton label="{block.title}, loading" /></div>{/if}
			<img src={image} alt="" loading="lazy" decoding="async" draggable="false" class:loaded style:width={placed?.width} style:height={placed?.height} style:left={placed?.left} style:top={placed?.top} use:arrive onload={() => (loaded = true)} onerror={() => (failed = true)} />
		</div>
	{:else if waiting}
		<!-- Its picture is still being made: a bar runs along its top, slowing as it goes, so the wait is seen to move. -->
		{#if shooting}
			<!-- A screenshot being taken: a browser window at the page's address, a camera at work in it, and the bar along its top. -->
			<div class="media shooting">
				<div class="window" aria-hidden="true"><span class="dots"><i></i><i></i><i></i></span><span class="address">{shotHost}</span></div>
				<div class="page"><Skeleton label="{block.title}, being taken" /><span class="progress" aria-hidden="true"></span></div>
				<div class="camera" aria-hidden="true"><Icon name="camera" size={30} /><Spinner label="Taking the screenshot" size={64} /></div>
			</div>
		{:else}
			<div class="media"><Skeleton label="{block.title}, on its way" /><span class="progress" aria-hidden="true"></span></div>
		{/if}
	{/if}
	<!-- With details hidden a picture is only itself; text blocks keep their words. -->
	{#if !bare && !waiting && !(image && !details && layout === 'tile')}
		<div class="body">
			<h3 class="title">{heading}</h3>
			{#if line && details && !(lean && quote)}<p class="meta">{line}</p>{/if}
			{#if block.excerpt && layout === 'tile' && !image && !quote}<p class="excerpt">{block.excerpt}</p>{/if}
		</div>
	{/if}
	{#if details && !wordy}<span class="tile" role="img" aria-label={KIND_LABEL[block.kind]} title={KIND_LABEL[block.kind]}>{blockIcon(block)}</span>{/if}
</article>
{/snippet}

{#if native && (view || isSocialPiece(block))}
	<SocialBlock {block} {view} {details} />
{:else if native && block.form === 'card'}
	<SourceCard {block} {details} />
{:else if native && block.kind === 'arena'}
	<ArenaBlock {block} {details} {arriving} />
{:else if native && isClipping(block)}
	<!-- A clipping is the words as their page prints them; until that picture is here, the quote as text. -->
	<Clipping src={clipSrc ?? clippingSrc(block)} alt={block.excerpt ?? ''} fallback={plain} {taking} />
{:else}
	{@render plain()}
{/if}

<style>
	.block-card {
		position: relative;
		box-sizing: border-box;
		overflow: hidden;
		color: var(--text-primary);
		font-family: var(--font-sans);
		font-weight: var(--fw-regular);
		line-height: var(--lh-snug);
		text-align: left;
	}

	/* A tile fills its box: a block on the canvas sizes it, and so does a thumbnail. */
	.block-card--tile {
		display: flex;
		flex-direction: column;
		width: 100%;
		height: 100%;
		border-radius: var(--radius-sm);
	}

	/* Text blocks are outlined in the site's blue on the gray ground, so their text stays easy to read. */
	.block-card--tile.block-card--text {
		border: 2px solid var(--accent);
		background: var(--bg-primary);
	}

	.block-card--tile.block-card--picture {
		background: var(--surface-sunken);
	}

	.block-card--tile .media {
		flex: 1;
		min-height: 0;
		position: relative;
	}

	.media .under {
		position: absolute;
		inset: 0;
	}

	.media .under + img {
		position: relative;
	}

	/* A page's place on the gray table is a pale page, breathing, so it reads as something arriving. */
	.block-card--tile .media :global(.skeleton) {
		background: color-mix(in srgb, white 70%, transparent);
	}

	/* Most of the way in the few seconds a capture takes, then creeping: never full until it is done. */
	.progress {
		position: absolute;
		inset: 0 0 auto 0;
		block-size: 5px;
		background: var(--accent);
		transform-origin: left;
		transform: scaleX(0);
		animation: progress 12s cubic-bezier(0.1, 0.7, 0.2, 1) forwards;
	}

	/* The browser window a screenshot is taken in: a bar of three dots and the page's address above a pale page. */
	.media.shooting {
		display: flex;
		flex-direction: column;
		border-radius: 10px;
		overflow: hidden;
		background: color-mix(in srgb, white 82%, transparent);
		box-shadow: 0 1px 0 color-mix(in srgb, black 8%, transparent), 0 8px 24px -12px color-mix(in srgb, black 30%, transparent);
		animation: window-in 320ms cubic-bezier(0.2, 0.8, 0.2, 1) both;
	}

	.window {
		display: flex;
		align-items: center;
		gap: 10px;
		flex: none;
		block-size: 30px;
		padding-inline: 10px;
		background: color-mix(in srgb, white 94%, black);
		border-block-end: 1px solid color-mix(in srgb, black 8%, transparent);
	}

	.dots {
		display: flex;
		gap: 5px;
	}

	.dots i {
		inline-size: 9px;
		block-size: 9px;
		border-radius: 50%;
		background: color-mix(in srgb, black 18%, transparent);
	}

	.address {
		flex: 1;
		min-inline-size: 0;
		overflow: hidden;
		padding: 3px 10px;
		border-radius: 999px;
		background: color-mix(in srgb, white 70%, transparent);
		color: rgb(0 0 0 / 0.55);
		font: 500 11px/1.2 var(--font-sans, system-ui);
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.shooting .page {
		position: relative;
		flex: 1;
	}

	.shooting .page :global(.skeleton) {
		position: absolute;
		inset: 0;
		background: transparent;
	}

	/* The camera sits where the eye goes first, a ring turning around it. */
	.camera {
		position: absolute;
		inset-block-start: max(30px, 22%);
		inset-inline: 0;
		display: grid;
		place-items: center;
		/* Dark ink on the pale page; the ring turns in the colour of actions. */
		color: rgb(0 0 0 / 0.45);
		--border: rgb(0 0 0 / 0.1);
		--text-secondary: var(--accent);
		pointer-events: none;
	}

	.camera > :global(*) {
		grid-area: 1 / 1;
	}

	@keyframes window-in {
		from { opacity: 0; transform: scale(0.92); }
	}

	@keyframes progress {
		from { transform: scaleX(0.04); }
		to { transform: scaleX(0.94); }
	}

	@media (prefers-reduced-motion: reduce) {
		.media.shooting {
			animation: none;
		}

		.progress {
			animation-duration: 0s;
			transform: scaleX(0.5);
			opacity: 0.6;
		}
	}

	.media img {
		opacity: 0;
		transition: opacity var(--duration) ease-out;
		display: block;
		width: 100%;
		height: 100%;
		object-fit: cover;
		object-position: top;
	}

	.media img.loaded {
		opacity: 1;
	}

	@media (prefers-reduced-motion: reduce) {
		.media img {
			transition: none;
		}
	}

	/* A book is its cover, and an image is itself: whole, never cropped. */
	.block-card--book .media img,
	.block-card--image .media img {
		object-fit: contain;
		object-position: center;
	}

	/* A cropped picture: the media box is a window on the part kept. */
	.block-card--tile .media.cropped {
		position: relative;
		overflow: hidden;
	}

	.block-card--tile .media.cropped img {
		position: absolute;
		max-width: none;
		object-fit: cover;
	}

	.block-card--tile .body {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
		min-height: 0;
		padding: var(--space-3);
		padding-right: calc(var(--space-3) + 1.75rem);
	}

	/* Without its corner tile, the text runs the block's whole width. */
	.plain.block-card--tile .body {
		padding-right: var(--space-3);
	}

	.block-card--tile.block-card--text .body {
		flex: 1;
	}

	.block-card--tile.block-card--picture .body {
		padding: var(--space-2) var(--space-3);
		background: rgb(0 0 0 / 0.35);
	}

	.title {
		margin: 0;
		font-size: var(--fs-base);
		font-weight: var(--fw-semibold);
		line-height: var(--lh-tight);
		display: -webkit-box;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 3;
		line-clamp: 3;
		overflow: hidden;
	}

	/* A quote's words read as text, not a heading, and run as long as the block allows. */
	.block-card--quote .title {
		flex: 1;
		min-height: 0;
		font-weight: var(--fw-regular);
		line-height: var(--lh-normal);
		-webkit-line-clamp: unset;
		line-clamp: unset;
		mask-image: linear-gradient(to bottom, black 80%, transparent);
	}

	.block-card--row.block-card--quote .title {
		-webkit-line-clamp: 3;
		line-clamp: 3;
		mask-image: none;
	}

	.block-card--picture .title {
		font-size: var(--fs-sm);
		-webkit-line-clamp: 2;
		line-clamp: 2;
	}

	.meta {
		margin: 0;
		color: var(--text-muted);
		font-size: var(--fs-xs);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.block-card--text .meta {
		color: var(--text-secondary);
	}

	.excerpt {
		flex: 1;
		min-height: 0;
		margin: var(--space-1) 0 0;
		color: var(--text-secondary);
		font-size: var(--fs-sm);
		line-height: var(--lh-normal);
		overflow: hidden;
		mask-image: linear-gradient(to bottom, black 70%, transparent);
	}

	/* The square emoji tile in the top-right corner, as on the rest of the site. */
	.tile {
		position: absolute;
		top: var(--space-2);
		right: var(--space-2);
		display: grid;
		place-items: center;
		width: 1.75rem;
		height: 1.75rem;
		border-radius: var(--radius-sm);
		background: var(--bg-primary);
		font-size: var(--fs-sm);
		line-height: 1;
	}

	.bare .tile {
		display: none;
	}

	/* A row: a small picture or tile, then the title and its line. */
	.block-card--row {
		display: grid;
		grid-template-columns: 2.75rem 1fr;
		align-items: center;
		gap: var(--space-3);
		padding: var(--space-2);
		border-radius: var(--radius-sm);
	}

	.block-card--row .media {
		grid-row: 1;
		grid-column: 1;
		width: 2.75rem;
		height: 2.75rem;
		border-radius: var(--radius-sm);
		overflow: hidden;
		background: var(--surface-sunken);
	}

	.block-card--row .tile {
		position: static;
		grid-row: 1;
		grid-column: 1;
		width: 2.75rem;
		height: 2.75rem;
		background: var(--accent);
		font-size: var(--fs-lg);
	}

	.block-card--row.block-card--picture .tile {
		display: none;
	}

	.block-card--row .body {
		grid-column: 2;
		min-width: 0;
	}

	.block-card--row.wordy {
		grid-template-columns: 1fr;
	}

	.block-card--row.wordy .body {
		grid-column: 1;
	}

	.block-card--row .title {
		font-size: var(--fs-sm);
		-webkit-line-clamp: 2;
		line-clamp: 2;
	}

	/* What a post says reads as words, not a heading; who said it is on the line under it. */
	.block-card--row.said .title {
		font-weight: var(--fw-regular);
		line-height: var(--lh-snug);
	}
</style>
