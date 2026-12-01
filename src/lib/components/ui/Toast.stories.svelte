<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import Toast from './Toast.svelte';
	import CallDock from '../call/CallDock.svelte';
	import { stopMessage, warnMessage } from '$lib/auto-stop';

	const { Story } = defineMeta({ title: 'Primitives/Toast', component: Toast, parameters: { docs: { story: { height: '120px' } } } });
	const robin = { id: 'robin', name: 'Robin', audio: true, video: false, state: 'connected' as const };
	const idle = stopMessage({ what: 'live', why: 'idle' });
	const alone = stopMessage({ what: 'call', why: 'alone' });
	const quiet = stopMessage({ what: 'call', why: 'quiet' });
	const leftLive = stopMessage({ what: 'live', why: 'left' });
	const leftCall = stopMessage({ what: 'call', why: 'left', others: 1 });
</script>

<!-- Live paused itself: nothing was saved and nobody used the table for a while. -->
<Story name="Live paused" args={{ text: idle.text, action: idle.action, onaction: () => {}, onclose: () => {} }} />

<!-- A call left because nobody else was on it. -->
<Story name="Call left, alone" args={{ text: alone.text, action: alone.action, onaction: () => {}, onclose: () => {} }} />

<!-- A call left because nothing was heard on it. -->
<Story name="Call left, quiet" args={{ text: quiet.text, action: quiet.action, onaction: () => {}, onclose: () => {} }} />

<!-- A minute before leaving a call by itself: one button to stay. -->
<Story name="About to leave the call" args={{ text: warnMessage('quiet'), action: 'Stay on', onaction: () => {} }} />

<!-- The next visit to a table that was closed with Live or a call on. -->
<Story name="Back after leaving" asChild>
	<div style="display: grid; gap: 12px; justify-items: start;">
		<Toast text={leftLive.text} action={leftLive.action} onaction={() => {}} onclose={() => {}} />
		<Toast text={leftCall.text} action={leftCall.action} onaction={() => {}} onclose={() => {}} />
	</div>
</Story>

{#snippet table(children: import('svelte').Snippet)}
	<div class="scene">
		{@render children()}
	</div>
{/snippet}

<!-- On a table, before: back after an hour away, still on a call with nobody, Live still asking every few seconds. -->
<Story name="On a table, before" asChild>
	{#snippet body()}
		<div class="pill"><span class="dot"></span>Live</div>
		<div class="dock"><CallDock status="joined" role="owner" people={[]} self={{ name: 'You', audio: true, video: false }} oninvite={async () => ''} /></div>
	{/snippet}
	{@render table(body)}
</Story>

<!-- On a table, after: the call was left after five minutes alone, and the toast says so. -->
<Story name="On a table, after (call)" asChild>
	{#snippet body()}
		<div class="dock"><CallDock status="open" role="owner" people={[]} self={{ name: 'You', audio: false, video: false }} oninvite={async () => ''} /></div>
		<div class="toast-dock"><Toast text={alone.text} action={alone.action} onaction={() => {}} onclose={() => {}} /></div>
	{/snippet}
	{@render table(body)}
</Story>

<!-- On a table, after: Live paused itself, and the toast says so. -->
<Story name="On a table, after (Live)" asChild>
	{#snippet body()}
		<div class="toast-dock"><Toast text={idle.text} action={idle.action} onaction={() => {}} onclose={() => {}} /></div>
	{/snippet}
	{@render table(body)}
</Story>

<!-- A minute before leaving, with others on the call and nobody talking. -->
<Story name="On a table, warning" asChild>
	{#snippet body()}
		<div class="dock"><CallDock status="joined" role="owner" people={[robin]} self={{ name: 'You', audio: true, video: false }} oninvite={async () => ''} /></div>
		<div class="toast-dock"><Toast text={warnMessage('quiet')} action="Stay on" onaction={() => {}} /></div>
	{/snippet}
	{@render table(body)}
</Story>

<style>
	.scene {
		position: relative;
		width: 100%;
		height: 520px;
		overflow: hidden;
		background-color: var(--bg-primary);
		background-image: radial-gradient(var(--border) 1px, transparent 1px);
		background-size: 24px 24px;
	}

	.dock {
		position: absolute;
		top: 16px;
		right: 16px;
	}

	.toast-dock {
		position: absolute;
		left: 50%;
		bottom: 72px;
		transform: translateX(-50%);
	}

	.pill {
		position: absolute;
		top: 16px;
		left: 16px;
		display: inline-flex;
		align-items: center;
		gap: 8px;
		padding: 4px 12px;
		border: 1px solid var(--border);
		border-radius: 999px;
		background: var(--bg-primary);
		font-size: var(--fs-sm);
	}

	.dot {
		width: 8px;
		height: 8px;
		border-radius: 50%;
		background: #e5484d;
	}
</style>
