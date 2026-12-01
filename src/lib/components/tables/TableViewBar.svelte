<script lang="ts">
	import { BARS_BUTTON, type TableBars } from '$lib/table-bars';
	import { CAMERA_CHOICES, type TableCamera } from '$lib/table-camera';
	import Button from '../ui/Button.svelte';
	import ChoiceMenu from '../ui/ChoiceMenu.svelte';
	import FloatingBar from '../ui/FloatingBar.svelte';

	interface Props {
		/** With `onundo` and `onredo`, the bar has undo and redo; without, only the view. */
		canUndo?: boolean;
		canRedo?: boolean;
		onundo?: () => void;
		onredo?: () => void;
		onfit?: () => void;
		/** With `oncamera`, what the view does while the chat or a voice note works on the table, beside Fit to screen. */
		camera?: TableCamera;
		oncamera?: (camera: TableCamera) => void;
		/**
		 * Which bars float over the table. With `onbars`, the bar leads with the button that puts
		 * them away; once any are away the bar is that button alone, faint, in the same place.
		 */
		bars?: TableBars;
		onbars?: () => void;
		/** With `onunplaced`, a switch that marks what on the table isn't in any of the viewer's places yet, and how many there are while it is on. */
		unplaced?: { on: boolean; count?: number; busy?: boolean };
		onunplaced?: (on: boolean) => void;
	}

	let { canUndo = false, canRedo = false, onundo, onredo, onfit, camera = 'follow', oncamera, bars = 'all', onbars, unplaced, onunplaced }: Props = $props();
</script>

<!-- A table's history and view, apart from the tools that make things: undo, redo, fit to screen, and for the owner what the camera does while the chat or a voice note works. Visitors get the view alone. It also holds the switch for which bars show. -->
<FloatingBar label="History and view" size="sm" faint={bars !== 'all'} class="table-view-bar">
	{#if onbars}
		<Button variant="icon" icon={BARS_BUTTON[bars].icon} label={BARS_BUTTON[bars].next} onclick={onbars} />
	{/if}
	{#if bars === 'all'}
		{#if onbars}<span class="floating-bar-divider" aria-hidden="true"></span>{/if}
		{#if onundo && onredo}
			<Button variant="icon" icon="undo" label="Undo" disabled={!canUndo} onclick={onundo} />
			<Button variant="icon" icon="redo" label="Redo" disabled={!canRedo} onclick={onredo} />
			<span class="floating-bar-divider" aria-hidden="true"></span>
		{/if}
		<Button variant="icon" icon="fit" label="Fit to screen" onclick={onfit} />
		{#if unplaced && onunplaced}
			<Button variant="icon" icon={unplaced.on ? 'eye-off' : 'eye'} pressed={unplaced.on} aria-busy={unplaced.busy} label={unplaced.on ? `Stop marking what isn’t in your places${unplaced.count !== undefined ? ` (${unplaced.count})` : ''}` : 'Mark what isn’t in your places'} onclick={() => onunplaced(!unplaced.on)} />
		{/if}
		{#if oncamera}
			<ChoiceMenu label="Camera" choices={CAMERA_CHOICES} value={camera} onchange={(next) => oncamera(next as TableCamera)} side="top" align="start" />
		{/if}
	{/if}
</FloatingBar>
