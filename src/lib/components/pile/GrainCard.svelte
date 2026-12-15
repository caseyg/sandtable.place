<script lang="ts" module>
	/** One thing processing adds to a save. `value` stays null until it is done. */
	export interface GrainRow {
		label: string;
		value: string | { tags: string[] } | { vector: number[]; note: string } | null;
		/** Room for a few lines, kept whether or not it is filled, so the card doesn't jump. */
		long?: boolean;
	}

	/** Bars for a save's vector: a steady scribble from its id, or the first of the real numbers. */
	export function vectorBars(from: string | number[]): number[] {
		if (typeof from !== 'string') {
			const some = from.slice(0, 28).map((value) => Math.abs(value));
			const most = Math.max(...some, 1e-9);
			return some.map((value) => 0.15 + (value / most) * 0.85);
		}
		let seed = 7;
		for (const letter of from) seed = (seed * 31 + letter.charCodeAt(0)) >>> 0;
		return Array.from({ length: 28 }, () => { seed = (seed * 1664525 + 1013904223) >>> 0; return 0.2 + (seed / 4294967296) * 0.8; });
	}
</script>

<script lang="ts">
	/**
	 * A save, as it is processed: where it came from, its title and address, and a row for each
	 * thing processing adds, filled in as it is done. Shown beside the neck of the hourglass.
	 */
	let { color, from, title, url, status, nth = '', rows, shot = false, image = null }: {
		color: string;
		from: string;
		title: string;
		url: string;
		status: string;
		nth?: string;
		rows: GrainRow[];
		/** Whether its screenshot is taken, and the picture when there is a real one. */
		shot?: boolean;
		image?: string | null;
	} = $props();
</script>

<header>
	<div class="thumb" class:kept={shot} style:--tint={color}>
		{#if shot && image}<img src={image} alt="" />{:else}<i></i><i></i><i></i><i></i>{/if}
	</div>
	<div class="what">
		<p class="from"><span class="dot" style:background={color}></span>{from}</p>
		<h3>{title}</h3>
		<p class="url">{url}</p>
	</div>
</header>
<p class="status"><span>{status}</span>{#if nth}<span class="nth">{nth}</span>{/if}</p>
<dl>
	{#each rows as row (row.label)}
		<div class:done={row.value !== null} class:long={row.long}>
			<dt>{row.label}</dt>
			<dd>
				{#if row.value === null}{:else if typeof row.value === 'string'}{row.value}
				{:else if 'tags' in row.value}<span class="tags">{#each row.value.tags as tag (tag)}<span>{tag}</span>{/each}</span>
				{:else}<span class="vector">{#each row.value.vector as height, n (n)}<i style:height="{Math.round(height * 100)}%"></i>{/each}</span><span class="dims">{row.value.note}</span>{/if}
			</dd>
		</div>
	{/each}
</dl>

<style>
	p, h3, dl, dd { margin: 0; }
	header { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: var(--space-3); align-items: start; }
	.what { display: grid; gap: 2px; min-width: 0; }
	.from { display: flex; align-items: center; gap: var(--space-2); font-size: var(--fs-xs); color: var(--text-secondary); }
	.from, h3, .url { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
	h3 { font-size: 1.25em; line-height: 1.25; font-weight: 600; }
	.url { font-family: var(--font-mono); font-size: var(--fs-2xs); color: var(--text-muted); }
	.dot { width: 0.7rem; height: 0.7rem; border-radius: 3px; flex: none; display: inline-block; }
	/* The screenshot: an empty frame until it is taken, then a small page. */
	.thumb { width: 4.8em; aspect-ratio: 4 / 3; border-radius: 5px; border: 1px dashed var(--border-strong); padding: 6px; display: grid; gap: 3px; align-content: start; overflow: hidden; }
	.thumb i { display: block; height: 3px; border-radius: 2px; background: rgb(0 0 0 / 0.35); opacity: 0; }
	.thumb i:first-child { height: 9px; background: var(--tint); }
	.thumb i:nth-child(3) { width: 80%; }
	.thumb i:nth-child(4) { width: 55%; }
	.thumb.kept { border-style: solid; border-color: transparent; background: rgb(255 255 255 / 0.92); }
	.thumb.kept i { opacity: 1; }
	.thumb:has(img) { padding: 0; }
	.thumb img { display: block; width: 100%; height: 100%; object-fit: cover; object-position: top; }
	.status { display: flex; justify-content: space-between; gap: var(--space-3); font-size: var(--fs-xs); text-transform: uppercase; letter-spacing: 0.08em; color: var(--text-secondary); }
	.nth { color: var(--text-muted); white-space: nowrap; }
	dl { display: grid; }
	dl div { display: grid; grid-template-columns: 6.2em minmax(0, 1fr); gap: var(--space-2); padding: 0.35em 0; border-top: 1px solid var(--border-subtle); min-height: 1.4em; box-sizing: content-box; }
	dl div.long { min-height: 4.2em; }
	dt { color: var(--text-muted); white-space: nowrap; }
	dt::before { content: '○'; display: inline-block; width: 1.3em; }
	.done dt { color: var(--text-primary); }
	.done dt::before { content: '●'; }
	dd { min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; display: flex; align-items: center; gap: var(--space-2); }
	.long dd { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; line-clamp: 3; white-space: normal; }
	.vector { display: inline-flex; align-items: end; gap: 1px; height: 1.1em; }
	.vector i { display: block; width: 3px; background: currentColor; opacity: 0.85; }
	.dims { color: var(--text-muted); }
	.tags { display: flex; gap: var(--space-1); overflow: hidden; }
	.tags span { padding: 0 var(--space-2); border-radius: 999px; background: rgb(255 255 255 / 0.16); white-space: nowrap; }
	@media (max-width: 900px) {
		.thumb { width: 3.6em; padding: 4px; gap: 2px; }
		.thumb i:first-child { height: 6px; }
		dl div { padding: 0.2em 0; }
		dl div.long { min-height: 2.8em; }
		.long dd { -webkit-line-clamp: 2; line-clamp: 2; }
	}
</style>
