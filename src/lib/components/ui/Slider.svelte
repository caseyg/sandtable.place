<script lang="ts">
	import { Slider, SliderControl, SliderIndicator, SliderThumb, SliderTrack } from '@ui-sdk/svelte/slider';

	interface Props {
		/** Supports bind:value. */
		value?: number;
		min?: number;
		max?: number;
		step?: number;
		/** Names the thumb for assistive technology, such as “Version”. */
		label: string;
		/** What the value is in words, read out in place of the number: “28 Nov, 14:32”. */
		valueText?: string;
		disabled?: boolean;
		onchange?: (value: number) => void;
		class?: string;
	}

	let { value = $bindable(0), min = 0, max = 100, step = 1, label, valueText, disabled = false, onchange, class: className = '' }: Props = $props();
</script>

<!-- One number picked along a line, by dragging the thumb, pressing the line, or the arrow keys. It takes the width it is given. -->
<Slider class="slider {className}" bind:value {min} {max} {step} {disabled} onValueChange={(next) => onchange?.(Number(next))}>
	<SliderControl class="slider-control">
		<SliderTrack class="slider-track">
			<SliderIndicator class="slider-indicator" />
			<SliderThumb class="slider-thumb" aria-label={label} aria-valuetext={valueText} />
		</SliderTrack>
	</SliderControl>
</Slider>

<style>
	:global(.slider) {
		display: block;
		min-width: 4rem;
	}

	/* Taller than the line, so a press near it lands. */
	:global(.slider-control) {
		display: flex;
		align-items: center;
		height: 1.5rem;
		/* Half a thumb at each end, so the thumb stays inside at the ends. */
		padding: 0 0.4375rem;
		cursor: pointer;
		touch-action: none;
	}

	:global(.slider-track) {
		position: relative;
		width: 100%;
		height: 4px;
		border-radius: var(--radius-full);
		background: var(--border-strong);
	}

	:global(.slider-indicator) {
		height: 100%;
		border-radius: inherit;
		background: var(--text-secondary);
	}

	:global(.slider-thumb) {
		width: 0.875rem;
		height: 0.875rem;
		border-radius: var(--radius-full);
		background: var(--text-primary);
		box-shadow: 0 1px 4px rgb(0 0 0 / 0.3);
	}

	:global(.slider-thumb:has(:focus-visible)) {
		outline: var(--focus-ring);
		outline-offset: 2px;
	}

	:global(.slider[data-disabled] .slider-control) {
		cursor: default;
		opacity: 0.5;
	}
</style>
