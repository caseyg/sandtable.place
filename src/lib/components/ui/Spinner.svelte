<script lang="ts">
	interface Props {
		/** What is under way, for screen readers. */
		label: string;
		/** Laid over whatever it is put in, in the middle, instead of sitting in the line. */
		over?: boolean;
		/** How wide the ring is, in pixels. */
		size?: number;
		[key: string]: unknown;
	}

	let { label, over = false, size = 20, ...rest }: Props = $props();
</script>

<!--
	Work whose length isn't known and that has no bar to fill: a ring that turns. `over` lays it
	across its parent (which must be positioned), over what the work will replace.
-->
<span class="spinner" class:over role="progressbar" aria-label={label} style:--size="{size}px" {...rest}>
	<span class="ring"></span>
</span>

<style>
	.spinner {
		display: inline-flex;
		vertical-align: middle;
	}

	.over {
		position: absolute;
		inset: 0;
		display: flex;
		align-items: center;
		justify-content: center;
		pointer-events: none;
	}

	/* Over words or a picture, the ring sits on a round plate of the page's ground, drawn like a floating bar, so it reads. */
	.over .ring {
		outline: calc(var(--size) / 3) solid var(--bg-primary);
		background: var(--bg-primary);
		box-shadow: 0 3px 12px calc(var(--size) / 3) rgb(0 0 0 / 0.14);
	}

	.ring {
		box-sizing: border-box;
		inline-size: var(--size);
		block-size: var(--size);
		border-radius: 50%;
		border: max(2px, calc(var(--size) / 9)) solid var(--border);
		border-block-start-color: var(--text-secondary);
		/* A turn alone, so many of them on a canvas cost the compositor and nothing else. */
		animation: turn 0.8s linear infinite;
	}

	@keyframes turn {
		to { rotate: 1turn; }
	}

	@media (prefers-reduced-motion: reduce) {
		.ring { animation-duration: 4s; }
	}
</style>
