<script lang="ts">
	import { clampX, hillHeight } from '$lib/draft-hill';

	interface Props {
		/** Where each dot stands, 0 to 100. */
		xs: number[];
	}
	let { xs }: Props = $props();

	const W = 56, H = 14, PAD = 3;
	const px = (x: number) => PAD + (clampX(x) / 100) * (W - 2 * PAD);
	const py = (x: number) => H - PAD - hillHeight(x) * (H - 2 * PAD);
	const path = Array.from({ length: 26 }, (_, step) => `${step ? 'L' : 'M'}${px(step * 4).toFixed(1)} ${py(step * 4).toFixed(1)}`).join(' ');
</script>

<!-- A hill chart the size of a word, for beside a heading: the hill and its dots, nothing to press. Decorative; say the count in words nearby. -->
<svg class="hill-spark" viewBox="0 0 {W} {H}" width={W} height={H} aria-hidden="true">
	<path d={path} />
	{#each xs as x, index (index)}<circle cx={px(x)} cy={py(x)} r="2" />{/each}
</svg>

<style>
	.hill-spark { flex: none; display: block; overflow: visible; }
	path { fill: none; stroke: var(--border-strong); stroke-width: 1; }
	circle { fill: var(--text-primary); }
</style>
