<script lang="ts">
	/*
	 * PROTOTYPE (simple table UI). All the chrome a table keeps: one large Call button, with a pencil
	 * and undo beside it. Pressing Call puts you at the table by yourself: the microphone is on, what
	 * you say is written down, and there is an empty seat to invite someone into. Voice notes are not
	 * a mode of their own any more; they are what a call does.
	 */
	import Icon from '../ui/Icon.svelte';

	interface Person { id: string; name: string }

	interface Props {
		/** Left out where this browser can't call (a visitor, or calls not set up). */
		call?: { status: 'closed' | 'open' | 'joining' | 'joined'; audio: boolean; people: Person[]; me: string };
		/** Whether what is said is being written down; left out where voice notes aren't available. */
		notes?: { on: boolean; starting?: boolean };
		drawing?: boolean;
		/** Whether suggestions show round what is selected; left out where the table can't be changed. */
		suggesting?: boolean;
		onsuggest?: (on: boolean) => void;
		canUndo?: boolean;
		onjoin?: () => void;
		onleave?: () => void;
		onaudio?: (on: boolean) => void;
		onnotes?: () => void;
		/** Answers the link copied, or nothing when it couldn't be made. */
		oninvite?: () => Promise<string | undefined>;
		ondraw?: (on: boolean) => void;
		onundo?: () => void;
		/** Back to every bar and menu. */
		onfull?: () => void;
	}

	let { call, notes, suggesting, onsuggest, drawing = false, canUndo = false, onjoin, onleave, onaudio, onnotes, oninvite, ondraw, onundo, onfull }: Props = $props();

	const joined = $derived(call?.status === 'joined');
	const alone = $derived(joined && !call?.people.length);
	let invited = $state<'copied' | 'failed' | ''>('');

	async function invite() {
		const url = await oninvite?.().catch(() => undefined);
		try {
			if (!url) throw new Error('no link');
			await navigator.clipboard.writeText(url);
			invited = 'copied';
		} catch {
			invited = url ? 'copied' : 'failed';
		}
		setTimeout(() => (invited = ''), 2400);
	}
</script>

<div class="simple-bar" class:joined>
	{#if joined && call}
		<p class="saying" role="status">
			{#if alone}Just you at the table.{:else}{call.people.length + 1} at the table.{/if}
			{#if notes?.on}What’s said lands on the table as notes.{:else if notes}Notes are off.{:else}Voice notes aren’t switched on for this table.{/if}
		</p>
	{/if}
	<div class="row">
		<div class="side">
			{#if suggesting !== undefined}
				<button type="button" class="tool tool--words suggest" class:on={suggesting} aria-pressed={suggesting} title={suggesting ? 'Suggestions are on: type to search them, click the selection again for others. Press to stop' : 'Show suggestions round what you select'} onclick={() => onsuggest?.(!suggesting)}><Icon name="sparkle" size={16} /><span>Suggestions</span></button>
			{/if}
			<button type="button" class="tool" class:on={drawing} aria-pressed={drawing} title={drawing ? 'Back to moving things' : 'Draw'} aria-label="Draw" onclick={() => ondraw?.(!drawing)}><Icon name="pencil" size={18} /></button>
			<button type="button" class="tool" title="Undo" aria-label="Undo" disabled={!canUndo} onclick={onundo}><Icon name="undo" size={18} /></button>
		</div>

		{#if !call}
			<span class="call call--none">Sign in to call</span>
		{:else if !joined}
			<button type="button" class="call" disabled={call.status === 'joining'} onclick={onjoin}>
				<Icon name="phone" size={22} />
				<span class="words"><strong>{call.status === 'joining' ? 'Joining…' : 'Call'}</strong><small>Talk it through, alone or together</small></span>
			</button>
		{:else}
			<div class="seats" aria-label="On the call">
				<span class="seat seat--me" title="You">{call.me.charAt(0).toUpperCase() || 'Y'}{#if call.audio && notes?.on}<i class="pulse" aria-hidden="true"></i>{/if}</span>
				{#each call.people as person (person.id)}<span class="seat" title={person.name}>{person.name.charAt(0).toUpperCase() || '?'}</span>{/each}
				{#if oninvite}
					<button type="button" class="seat seat--empty" title="Copy a link that invites someone to this call" onclick={invite}>
						{#if invited === 'copied'}<Icon name="link" size={14} />{:else}<Icon name="plus" size={16} />{/if}
					</button>
					<span class="invite">{invited === 'copied' ? 'Link copied' : invited === 'failed' ? 'Couldn’t make a link' : alone ? 'Invite someone' : 'Invite'}</span>
				{/if}
				<span class="rule" aria-hidden="true"></span>
				<button type="button" class="tool" class:on={call.audio} aria-pressed={call.audio} title={call.audio ? 'Mute' : 'Unmute'} aria-label={call.audio ? 'Mute' : 'Unmute'} onclick={() => onaudio?.(!call.audio)}><Icon name={call.audio ? 'mic' : 'mic-off'} size={18} /></button>
				{#if notes && onnotes}
					<button type="button" class="tool tool--words" class:on={notes.on} aria-pressed={notes.on} title="Write what’s said onto the table" onclick={onnotes}><Icon name="article" size={16} />Notes</button>
				{/if}
				<button type="button" class="leave" title="Leave the call" aria-label="Leave the call" onclick={onleave}><Icon name="phone-off" size={18} /></button>
			</div>
		{/if}

		<div class="side side--end">
			<button type="button" class="tool tool--words" title="Back to every bar and menu" onclick={onfull}>All controls</button>
		</div>
	</div>
</div>

<style>
	.simple-bar {
		position: absolute;
		left: 0;
		right: 0;
		bottom: max(14px, env(safe-area-inset-bottom));
		z-index: var(--z-sticky);
		display: grid;
		justify-items: center;
		gap: 8px;
		pointer-events: none;
		padding: 0 10px;
	}
	.row {
		display: grid;
		grid-template-columns: 1fr auto 1fr;
		align-items: center;
		gap: 12px;
		width: 100%;
		max-width: 720px;
	}
	.side {
		display: flex;
		gap: 6px;
	}
	.side--end {
		justify-content: flex-end;
	}
	.side > *,
	.call,
	.seats,
	.saying {
		pointer-events: auto;
	}
	.tool,
	.leave {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 6px;
		min-width: 40px;
		height: 40px;
		padding: 0 10px;
		border: 1px solid var(--border);
		border-radius: var(--radius-full);
		background: rgb(118 118 118 / 0.92);
		color: var(--text-primary);
		font: inherit;
		font-size: var(--fs-xs);
		cursor: pointer;
		backdrop-filter: blur(6px);
	}
	.tool:hover:not(:disabled) {
		background: rgb(140 140 140 / 0.95);
	}
	.tool:disabled {
		opacity: 0.45;
		cursor: default;
	}
	.tool.on {
		background: white;
		color: rgb(40 40 40);
		border-color: white;
	}
	.tool--words {
		color: var(--text-secondary);
	}
	.call {
		display: inline-flex;
		align-items: center;
		gap: 12px;
		height: 60px;
		padding: 0 26px 0 22px;
		border: 0;
		border-radius: var(--radius-full);
		background: var(--accent);
		color: white;
		font: inherit;
		cursor: pointer;
		box-shadow: 0 6px 22px rgb(0 0 160 / 0.35), 0 0 0 1px rgb(255 255 255 / 0.25) inset;
		transition: transform 0.15s var(--ease-out), background var(--duration) var(--ease);
	}
	.call:hover {
		background: var(--accent-hover);
		transform: translateY(-1px) scale(1.02);
	}
	.call:active {
		transform: scale(0.98);
	}
	.call--none {
		background: var(--surface-2);
		box-shadow: none;
		font-size: var(--fs-sm);
		cursor: default;
	}
	.words {
		display: grid;
		text-align: left;
		line-height: 1.15;
	}
	.words strong {
		font-size: var(--fs-md);
		font-weight: var(--fw-semibold);
	}
	.words small {
		font-size: var(--fs-2xs);
		opacity: 0.85;
	}
	.seats {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		height: 60px;
		padding: 0 10px;
		border-radius: var(--radius-full);
		background: rgb(60 60 60 / 0.94);
		border: 1px solid var(--border);
		box-shadow: 0 6px 22px rgb(0 0 0 / 0.3);
	}
	.seat {
		position: relative;
		display: grid;
		place-items: center;
		width: 40px;
		height: 40px;
		border-radius: 50%;
		background: var(--surface-3);
		color: white;
		font-weight: var(--fw-semibold);
		border: 0;
		flex-shrink: 0;
	}
	.seat--me {
		background: var(--accent);
	}
	.seat--empty {
		background: transparent;
		border: 1.5px dashed rgb(255 255 255 / 0.7);
		cursor: pointer;
		font: inherit;
		color: white;
	}
	.seat--empty:hover {
		background: var(--surface-2);
	}
	.pulse {
		position: absolute;
		inset: -4px;
		border-radius: 50%;
		border: 2px solid rgb(255 255 255 / 0.8);
		animation: pulse 1.4s ease-out infinite;
	}
	.invite {
		font-size: var(--fs-xs);
		color: var(--text-secondary);
		white-space: nowrap;
	}
	.rule {
		width: 1px;
		height: 26px;
		background: var(--border);
		margin: 0 2px;
	}
	.leave {
		background: rgb(214 48 49);
		border-color: transparent;
	}
	.leave:hover {
		background: rgb(232 65 66);
	}
	.saying {
		margin: 0;
		padding: 5px 12px;
		border-radius: var(--radius-full);
		background: rgb(60 60 60 / 0.85);
		font-size: var(--fs-xs);
		color: var(--text-secondary);
		text-align: center;
	}
	@keyframes pulse {
		from { transform: scale(0.9); opacity: 0.9; }
		to { transform: scale(1.35); opacity: 0; }
	}
	@media (max-width: 680px) {
		.row {
			grid-template-columns: auto 1fr auto;
			gap: 6px;
		}
		.call {
			justify-self: center;
			padding: 0 20px 0 16px;
		}
		.words small {
			display: none;
		}
		.seats {
			justify-self: center;
			gap: 5px;
			padding: 0 8px;
		}
		.invite,
		.suggest span {
			display: none;
		}
		.tool--words {
			padding: 0 8px;
		}
		.side--end .tool--words {
			font-size: var(--fs-2xs);
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.pulse { animation: none; }
		.call { transition: none; }
	}
</style>
