<script lang="ts" module>
	import { sourceInfo } from '$lib/source-links';

	/** Services with a logo of their own in `static/logos/` (their favicons). */
	const LOGOS = new Set(['arena', 'bluesky', 'mastodon', 'raindrop', 'readwise']);
	const GLYPHS: Record<string, string> = { uploads: '🖼️', apps: '🧩', websites: '🌐', bookmarks: '🔖' };
</script>

<script lang="ts">
	/** A service's logo at favicon size, or its glyph when it has none. Decorative: say its name beside it. */
	let { source, size = 16 }: { source: string; size?: number } = $props();
	const glyph = $derived(GLYPHS[source] ?? sourceInfo(source)?.icon ?? '•');
</script>

{#if LOGOS.has(source)}
	<img class="logo" src="/logos/{source}.png" alt="" width={size} height={size} style:--size="{size}px" />
{:else}
	<span class="logo glyph" aria-hidden="true" style:--size="{size}px">{glyph}</span>
{/if}

<style>
	.logo {
		display: inline-block;
		width: var(--size);
		height: var(--size);
		flex: none;
		vertical-align: -0.15em;
		border-radius: 3px;
		object-fit: contain;
	}

	.glyph {
		font-size: calc(var(--size) * 0.85);
		line-height: var(--size);
		text-align: center;
	}
</style>
