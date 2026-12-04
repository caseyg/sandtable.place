<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import CallDock from './CallDock.svelte';
	import { Call } from '$lib/call.svelte';
	import { callHub, storyMedia } from '$lib/storybook/call';

	const { Story } = defineMeta({ title: 'Call/CallDock', tags: ['autodocs'] });
	const robin = { id: 'robin', name: 'Robin', audio: true, video: false, state: 'connected' as const };

	/** An owner's page and a guest's on one call, through a stand-in room, both joined. */
	function twoOnACall() {
		const hub = callHub();
		const owner = new Call({ room: hub.room('owner'), media: storyMedia('Casey', 200) });
		const guest = new Call({ room: hub.room('guest'), media: storyMedia('Robin', 30) });
		owner.open();
		guest.open();
		setTimeout(() => { void owner.join({ name: 'Casey' }).then(() => guest.join({ name: 'Robin' })); }, 50);
		return { owner, guest };
	}
	const ending = twoOnACall();
</script>

<!-- The owner on a call: the speaker button shares a tab's or the computer's sound to be written down. -->
<Story name="Owner on a call" asChild>
	<div style="display: flex; justify-content: flex-end; padding: 16px;">
		<CallDock status="joined" role="owner" people={[robin]} self={{ name: 'You', audio: true, video: false }} listening sound={{ shareable: true, sharing: false, name: 'Shared sound', writing: false }} onsound={() => {}} oninvite={async () => ''} />
	</div>
</Story>

<!-- A lecture in a tab being written down beside the call. -->
<Story name="Sharing a tab's sound" asChild>
	<div style="display: flex; justify-content: flex-end; padding: 16px;">
		<CallDock status="joined" role="owner" people={[robin]} self={{ name: 'You', audio: true, video: false }} listening sound={{ shareable: true, sharing: true, name: 'Tab sound', writing: true }} onsound={() => {}} oninvite={async () => ''} />
	</div>
</Story>

<!-- Safari and Firefox can't share sound: pressing the button says so. -->
<Story name="Sound can't be shared here" asChild>
	<div style="display: flex; justify-content: flex-end; padding: 16px;">
		<CallDock status="joined" role="owner" people={[robin]} self={{ name: 'You', audio: true, video: false }} notice="Safari and Firefox can’t share a tab’s or the computer’s sound. Open this table in Chrome or Edge to write down a lecture or another call." sound={{ shareable: false, sharing: false, name: 'Shared sound', writing: false }} onsound={() => {}} oninvite={async () => ''} />
	</div>
</Story>

<!--
	The owner ends the call for everyone (the leave button's menu): both pages go back to offering
	to start a call, with nobody left on it.
-->
<Story name="Ending a call for everyone" asChild>
	<div style="display: flex; gap: 32px; justify-content: flex-end; padding: 16px; align-items: flex-start;">
		{#each [{ who: 'Owner’s page', call: ending.owner }, { who: 'Guest’s page', call: ending.guest }] as page (page.who)}
			<section style="display: grid; gap: 8px; justify-items: end;" data-page={page.who}>
				<small>{page.who}</small>
				<CallDock status={page.call.status} role={page.call.role ?? 'guest'} people={page.call.people} self={{ name: 'You', audio: page.call.audio, video: page.call.video, stream: page.call.stream }} name={page.call.name} notice={page.call.notice} onjoin={() => void page.call.join()} onleave={() => page.call.leave()} onend={page.call.role === 'owner' ? () => page.call.end() : undefined} />
			</section>
		{/each}
	</div>
</Story>
