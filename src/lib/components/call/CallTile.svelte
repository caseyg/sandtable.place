<script lang="ts">
	import Icon from '../ui/Icon.svelte';
	import MoreMenu from '../ui/MoreMenu.svelte';
	import { initials } from '$lib/call';

	interface Props {
		name: string;
		/** Their sound and picture. Left out, the tile shows who it is and nothing plays. */
		stream?: MediaStream;
		/** Whether their camera and microphone are on. */
		video?: boolean;
		audio?: boolean;
		/** This page's own tile: its picture is mirrored, and its sound is never played back. */
		self?: boolean;
		/** Still being reached, or lost. */
		state?: 'connecting' | 'connected' | 'failed';
		/** The owner's: takes this person off the call and takes their invitation back. Given, the tile has a ⋯ menu. */
		onremove?: () => void;
		/** Their view of the table can be followed: their cursor's color, and whether it is being followed now. */
		follow?: { color: string; on: boolean };
		/** The tile was pressed: follow their view, or stop. */
		onfollow?: () => void;
	}

	let { name, stream, video = false, audio = true, self = false, state = 'connected', onremove, follow, onfollow }: Props = $props();

	// One element plays both: with the camera off it is hidden and still heard.
	function play(node: HTMLVideoElement, given: MediaStream | undefined) {
		const set = (next: MediaStream | undefined) => {
			if (node.srcObject !== (next ?? null)) node.srcObject = next ?? null;
			if (next) void node.play().catch(() => {});
		};
		set(given);
		return { update: set, destroy: () => { node.srcObject = null; } };
	}
</script>

<!-- One person on a call: their camera's picture, or their initials when it is off, with their name along the bottom. -->
<figure class="call-tile" class:call-tile--dim={state !== 'connected'} class:call-tile--followed={follow?.on} style:--follow-color={follow?.color} aria-label={name}>
	{#if stream}
		<!-- svelte-ignore a11y_media_has_caption -->
		<video use:play={stream} class:mirrored={self} class:hidden={!video} autoplay playsinline muted={self}></video>
	{/if}
	{#if !video || !stream}<span class="initials" aria-hidden="true">{initials(name)}</span>{/if}
	{#if follow && onfollow}<button type="button" class="follow" aria-pressed={follow.on} aria-label="Follow {name}’s view" title={follow.on ? 'Stop following' : 'Follow'} onclick={onfollow}></button>{/if}
	{#if onremove}
		<span class="more"><MoreMenu label={`Actions for ${name}`} title={name} size="sm" align="end" items={[{ value: 'remove', label: 'Remove access', destructive: true }]} onAction={() => onremove()} /></span>
	{/if}
	<figcaption>
		{#if !audio}<Icon name="mic-off" size={12} />{/if}
		<span class="name">{name}</span>
		{#if state === 'connecting'}<span class="state">Connecting…</span>{:else if state === 'failed'}<span class="state">Lost</span>{/if}
	</figcaption>
</figure>

<style>
	.call-tile {
		position: relative;
		display: grid;
		place-items: center;
		box-sizing: border-box;
		width: 100%;
		aspect-ratio: 4 / 3;
		margin: 0;
		overflow: hidden;
		border: 1px solid var(--border);
		border-radius: var(--radius-md);
		background: var(--surface-3);
		color: var(--text-secondary);
		font-size: var(--fs-xs);
	}

	/* While their view is followed, the tile is ringed in their color, like the canvas. */
	.call-tile--followed {
		outline: 3px solid var(--follow-color);
		outline-offset: -3px;
	}

	/* The whole tile is the button. */
	.follow {
		position: absolute;
		inset: 0;
		padding: 0;
		border: 0;
		border-radius: inherit;
		background: none;
		cursor: pointer;
	}

	.follow:focus-visible {
		outline: 2px solid var(--accent);
		outline-offset: -2px;
	}

	.call-tile--dim .initials,
	.call-tile--dim video {
		opacity: 0.45;
	}

	video {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		object-fit: cover;
	}

	video.mirrored {
		transform: scaleX(-1);
	}

	video.hidden {
		visibility: hidden;
	}

	.initials {
		font-size: var(--fs-xl);
		font-weight: var(--fw-medium);
		color: var(--text-primary);
	}

	.more {
		position: absolute;
		top: var(--space-1);
		right: var(--space-1);
		border-radius: var(--radius-sm);
		background: var(--bg-primary);
	}

	figcaption {
		position: absolute;
		left: var(--space-1);
		right: var(--space-1);
		bottom: var(--space-1);
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 2px var(--space-1);
		min-width: 0;
		/* Drawn over the tile's button, and pressed through to it. */
		pointer-events: none;
	}

	figcaption > :global(*) {
		flex: none;
	}

	.name,
	.state {
		padding: 1px var(--space-1);
		border-radius: var(--radius-sm);
		background: var(--bg-primary);
		color: var(--text-primary);
		white-space: nowrap;
	}

	.name {
		flex: 0 1 auto;
		min-width: 0;
		max-width: 100%;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	figcaption :global(svg) {
		box-sizing: content-box;
		padding: 2px;
		border-radius: var(--radius-sm);
		background: var(--bg-primary);
		color: var(--text-primary);
	}
</style>
