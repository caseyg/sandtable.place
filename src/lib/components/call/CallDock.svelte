<script module lang="ts">
	/** Someone on a call, as its tiles show them. */
	export interface CallTileView {
		id: string;
		name: string;
		audio: boolean;
		video: boolean;
		stream?: MediaStream;
		state?: 'connecting' | 'connected' | 'failed';
		/** Their view of the table can be followed: their cursor's color, and whether it is being followed now. */
		follow?: { color: string; on: boolean };
	}
</script>

<script lang="ts">
	import ActionMenu from '../ui/ActionMenu.svelte';
	import Button from '../ui/Button.svelte';
	import FloatingBar from '../ui/FloatingBar.svelte';
	import Icon from '../ui/Icon.svelte';
	import InlineForm from '../ui/InlineForm.svelte';
	import Notice from '../ui/Notice.svelte';
	import Popover from '../ui/Popover.svelte';
	import CallTile from './CallTile.svelte';

	interface Props {
		/** `open`: not on the call. `joining`: asking for the microphone. `joined`: on it. */
		status: 'open' | 'joining' | 'joined';
		/** The owner joins in one press and can invite; a guest is asked what to be called. */
		role: 'owner' | 'guest';
		/** Everyone else on the call. */
		people: CallTileView[];
		/** This page's own microphone, camera and picture, once joined. */
		self?: { name: string; audio: boolean; video: boolean; stream?: MediaStream };
		/** The name a guest went by last time. */
		name?: string;
		/** No room for one more. */
		full?: boolean;
		/** For a guest: the owner's voice note is writing down what is said. */
		listening?: boolean;
		/** Why joining failed or the call ended. */
		notice?: string;
		onjoin?: (name?: string) => void;
		onleave?: () => void;
		onaudio?: (on: boolean) => void;
		onvideo?: (on: boolean) => void;
		/** Makes a link that lets whoever opens it join; left out, nobody can be invited from here. */
		oninvite?: (edit: boolean) => Promise<string | undefined>;
		/** The owner's: ends the call for everyone on it. */
		onend?: () => void;
		/** The owner's: takes someone off the call and takes their invitation back. */
		onremove?: (id: string) => void;
		/** Someone's tile was pressed: follow their view of the table, or stop. */
		onfollow?: (id: string) => void;
		/**
		 * The owner's: sound from their computer (a lecture or another call in a tab) brought onto the
		 * call to be written down. `shareable`: this browser can share sound at all.
		 */
		sound?: { shareable: boolean; sharing: boolean; name: string; writing: boolean };
		onsound?: (on: boolean) => void;
	}

	let { status, role, people, self, name = $bindable(''), full = false, listening = false, notice = '', onjoin, onleave, onaudio, onvideo, oninvite, onend, onremove, onfollow, sound, onsound }: Props = $props();

	let asking = $state(false);
	let invited = $state<'' | 'copied' | 'failed'>('');
	let inviting = $state(false);
	const joined = $derived(status === 'joined');
	const here = $derived(people.length);
	const joinLabel = $derived(full ? 'Call is full' : status === 'joining' ? 'Joining…' : here ? `Join call (${here})` : 'Join call');

	async function invite(edit: boolean) {
		if (!oninvite || inviting) return;
		inviting = true;
		try {
			const url = await oninvite(edit);
			if (!url) throw new Error('No link');
			await navigator.clipboard.writeText(url);
			invited = 'copied';
		} catch {
			invited = 'failed';
		}
		inviting = false;
		setTimeout(() => (invited = ''), 2500);
	}

	function named(value: string) {
		asking = false;
		onjoin?.(value);
	}
</script>

<!--
	A call at a table: one bar to join it, then the microphone, the camera and leaving, with a tile
	for everyone on it underneath. Gray, like every control over the canvas.
-->
<div class="call-dock">
	<FloatingBar label="Call">
		{#if joined}
			<Button variant="icon" icon={self?.audio ? 'mic' : 'mic-off'} label={self?.audio ? 'Mute' : 'Unmute'} pressed={!!self?.audio} onclick={() => onaudio?.(!self?.audio)} />
			<Button variant="icon" icon={self?.video ? 'video' : 'video-off'} label={self?.video ? 'Turn camera off' : 'Turn camera on'} pressed={!!self?.video} onclick={() => onvideo?.(!self?.video)} />
			{#if sound && onsound}
				<Button variant="icon" icon={sound.sharing ? 'volume' : 'volume-off'} label={sound.sharing ? `Stop writing down ${sound.name.toLowerCase()}` : 'Write down a tab’s or the computer’s sound'} pressed={sound.sharing} onclick={() => onsound(!sound.sharing)} />
			{/if}
		{:else if role === 'guest'}
			<Popover label="Join call" hideTitle bind:open={asking} align="end" triggerClass="call-join" panelClass="call-name">
				{#snippet trigger()}<Icon name="phone" size={16} />{joinLabel}{/snippet}
				<InlineForm label="Your name" name="name" hideLabel placeholder="Your name" autocomplete="name" buttonLabel="Join" bind:value={name} onsubmit={named} />
			</Popover>
		{:else if here || status === 'joining'}
			<Button variant="quiet" icon="phone" disabled={full || status === 'joining'} onclick={() => onjoin?.()}>{joinLabel}</Button>
		{:else}
			<Button variant="icon" icon="phone" label="Start a call" onclick={() => onjoin?.()} />
		{/if}
		{#if joined && oninvite}
			<ActionMenu label={invited === 'copied' ? 'Link copied' : invited === 'failed' ? 'Couldn’t copy' : 'Invite'} icon="link" disabled={inviting} align="end" items={[{ value: 'edit', label: 'Copy link to edit', icon: 'article' }, { value: 'view', label: 'Copy link to view', icon: 'eye' }]} onaction={(value) => void invite(value === 'edit')} />
		{/if}
		{#if joined}
			<span class="floating-bar-divider"></span>
			{#if onend && here}
				<ActionMenu label="Leave call" icon="phone-off" iconOnly chevron={false} align="end" items={[{ value: 'leave', label: 'Leave call' }, { value: 'end', label: 'End call for everyone' }]} onaction={(value) => (value === 'end' ? onend() : onleave?.())} />
			{:else}
				<Button variant="icon" icon="phone-off" label="Leave call" onclick={onleave} />
			{/if}
		{/if}
	</FloatingBar>
	{#if notice}<div class="call-notice"><Notice tone="info">{notice}</Notice></div>{/if}
	{#if joined || here}
		<div class="call-tiles" class:call-tiles--one={(joined ? 1 : 0) + here === 1}>
			{#if joined && self}<CallTile name={self.name} stream={self.stream} audio={self.audio} video={self.video} self />{/if}
			{#each people as person (person.id)}
				<CallTile name={person.name} stream={joined ? person.stream : undefined} audio={person.audio} video={joined && person.video} state={joined ? person.state : 'connected'} onremove={onremove ? () => onremove(person.id) : undefined} follow={person.follow} onfollow={onfollow ? () => onfollow(person.id) : undefined} />
			{/each}
		</div>
	{/if}
	{#if joined && listening}<p class="call-listening" role="status"><Icon name="mic" size={12} />Voice notes are on</p>{/if}
	{#if joined && sound?.sharing}
		<p class="call-listening call-sound" role="status">
			<Icon name="volume" size={12} />{sound.name} · {sound.writing ? 'being written down' : 'turn on voice notes to write it down'}
			<button type="button" class="call-sound-stop" aria-label="Stop sharing {sound.name.toLowerCase()}" onclick={() => onsound?.(false)}><Icon name="close" size={12} /></button>
		</p>
	{/if}
</div>

<style>
	.call-dock {
		display: flex;
		flex-direction: column;
		align-items: flex-end;
		gap: var(--space-2);
		width: max-content;
		max-width: 100%;
		font-size: var(--fs-base);
	}

	.call-dock :global(.call-join) {
		gap: var(--space-2);
		height: 2.25rem;
		padding: 0 var(--space-3);
		border-radius: var(--radius-sm);
		white-space: nowrap;
	}

	:global(.call-name) {
		width: min(18rem, calc(100vw - 2 * var(--space-4)));
		padding: var(--space-2) var(--space-3);
	}

	.call-tiles {
		display: grid;
		grid-template-columns: repeat(2, 7rem);
		gap: var(--space-1);
		justify-content: end;
	}

	.call-tiles--one {
		grid-template-columns: 7rem;
	}

	.call-notice {
		max-width: 15rem;
		border-radius: var(--radius-md);
		background: var(--bg-primary);
	}

	.call-notice :global(.notice) {
		margin: 0;
	}

	.call-listening {
		display: inline-flex;
		align-items: center;
		gap: var(--space-1);
		margin: 0;
		padding: 2px var(--space-2);
		border: 1px solid var(--border);
		border-radius: var(--radius-md);
		background: var(--bg-primary);
		color: var(--text-secondary);
		font-size: var(--fs-xs);
	}

	.call-sound {
		border-color: #c4302b;
	}

	.call-sound-stop {
		display: inline-flex;
		margin-left: var(--space-1);
		padding: 0;
		border: 0;
		background: none;
		color: inherit;
		cursor: pointer;
	}

	@media (max-width: 600px) {
		.call-tiles {
			grid-template-columns: repeat(2, 5rem);
		}

		.call-tiles--one {
			grid-template-columns: 5rem;
		}
	}
</style>
