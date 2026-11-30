<script lang="ts">
	import { Field, FieldDescription, FieldLabel } from '@ui-sdk/svelte/field';
	import { Input } from '@ui-sdk/svelte/input';
	import { Textarea } from '@ui-sdk/svelte/textarea';

	interface Props {
		label: string;
		value?: string;
		hint?: string;
		/** Keeps the label for assistive technology only, where a placeholder or the place says enough. */
		hideLabel?: boolean;
		/** Renders a textarea that grows with its text. */
		multiline?: boolean;
		/** Monospace, for tokens and other literal strings. */
		mono?: boolean;
		/** Selects the whole value when the field takes focus, so typing replaces it. For renaming. */
		selectOnFocus?: boolean;
		[key: string]: unknown;
	}

	let { label, value = $bindable(''), hint, hideLabel = false, multiline = false, mono = false, selectOnFocus = false, ...rest }: Props = $props();

	function onfocus(event: FocusEvent) {
		(rest.onfocus as ((event: FocusEvent) => void) | undefined)?.(event);
		if (!selectOnFocus) return;
		const control = event.currentTarget as HTMLInputElement | HTMLTextAreaElement;
		// A range, not select(): iOS Safari ignores select() on a field focused from code.
		const selectAll = () => {
			if (document.activeElement !== control) return;
			try {
				control.setSelectionRange(0, control.value.length);
			} catch {
				control.select();
			}
		};
		selectAll();
		// Again next frame, for a value that arrives as the field opens.
		requestAnimationFrame(selectAll);
	}
</script>

<Field class="text-field">
	<FieldLabel class={hideLabel ? 'visually-hidden' : 'text-field-label'}>{label}</FieldLabel>
	{#if multiline}
		<Textarea class="text-field-control {mono ? 'mono' : ''}" bind:value autoResize {...rest} {onfocus} />
	{:else}
		<Input class="text-field-control {mono ? 'mono' : ''}" bind:value {...rest} {onfocus} />
	{/if}
	{#if hint}<FieldDescription class="text-field-hint">{hint}</FieldDescription>{/if}
</Field>

<style>
	:global(.text-field) {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
		margin: var(--space-3) 0;
	}

	:global(.text-field-label) {
		color: var(--text-secondary);
		font-size: var(--fs-sm);
		line-height: var(--lh-snug);
	}

	:global(.text-field-control) {
		box-sizing: border-box;
		width: 100%;
		padding: 0.5rem 0.65rem;
		border: 1px solid var(--border-strong);
		border-radius: var(--radius-sm);
		background: var(--surface-sunken);
		color: inherit;
		font: inherit;
		line-height: var(--lh-normal);
		transition: border-color var(--duration) var(--ease);
	}

	:global(.text-field-control:hover:not([data-disabled])),
	:global(.text-field-control:focus) {
		border-color: var(--text-primary);
	}

	:global(.text-field-control[data-disabled]) {
		opacity: 0.5;
	}

	:global(textarea.text-field-control) {
		min-height: 5rem;
		max-height: 20rem;
		resize: vertical;
	}

	:global(.text-field-control.mono) {
		font-family: var(--font-mono);
		font-size: 0.9em;
	}

	:global(.text-field-hint) {
		margin: 0;
		color: var(--text-muted);
		font-size: var(--fs-xs);
		line-height: var(--lh-snug);
	}
</style>
