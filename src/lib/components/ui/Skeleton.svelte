<script lang="ts">
	interface Props {
		/** What is on its way, for screen readers. */
		label: string;
		/** Still, for something that is expected but not being fetched or made yet. */
		still?: boolean;
		[key: string]: unknown;
	}

	let { label, still = false, ...rest }: Props = $props();
</script>

<!--
	The place of something that is on its way: a gray box, filling whatever it is put in, that
	breathes until what it stands for arrives. Its size is its parent's, so nothing moves when the
	real thing takes its place.
-->
<span class="skeleton" class:still role="img" aria-label={label} {...rest}></span>

<style>
	.skeleton {
		display: block;
		inline-size: 100%;
		block-size: 100%;
		background: var(--border);
		/* Opacity alone, so dozens of them on a canvas cost the compositor and nothing else. */
		animation: breathe 1.4s ease-in-out infinite alternate;
	}

	.still {
		animation: none;
		opacity: 0.6;
	}

	@keyframes breathe {
		from { opacity: 0.35; }
		to { opacity: 0.9; }
	}

	@media (prefers-reduced-motion: reduce) {
		.skeleton { animation: none; opacity: 0.6; }
	}
</style>
