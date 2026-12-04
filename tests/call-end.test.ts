import { describe, expect, test } from 'bun:test';
import { Call } from '../src/lib/call.svelte';
import { callHub } from '../src/lib/storybook/call';

// Enough of a browser for the connections to be made and closed; nothing goes over them here.
(globalThis as Record<string, unknown>).MediaStream ??= class { getTracks() { return []; } addTrack() {} };
const tick = () => new Promise((done) => setTimeout(done, 0));
const silent = async () => ({ getAudioTracks: () => [], getVideoTracks: () => [], getTracks: () => [] }) as unknown as MediaStream;
const peer = () => ({ close() {}, addEventListener() {}, addTransceiver: () => ({ sender: { replaceTrack: async () => {} } }), createDataChannel: () => ({ addEventListener() {}, close() {} }), createOffer: async () => ({}), setLocalDescription: async () => {}, getStats: async () => new Map() }) as unknown as RTCPeerConnection;

describe('ending a call for everyone', () => {
	test('nobody is left on it, on the owner’s page too', async () => {
		const hub = callHub();
		const owner = new Call({ room: hub.room('owner'), media: silent, peer });
		const guest = new Call({ room: hub.room('guest'), media: silent, peer });
		const watcher = new Call({ room: hub.room('guest'), media: silent, peer });
		for (const call of [owner, guest, watcher]) call.open();
		await tick();
		await owner.join({ name: 'Casey' });
		await guest.join({ name: 'Robin' });
		await tick();
		expect(owner.people.length).toBe(1);
		expect(watcher.people.length).toBe(2);

		owner.end();
		await tick();
		expect(owner.status).toBe('open');
		expect(owner.people).toEqual([]);
		expect(guest.status).toBe('open');
		expect(guest.notice).toBe('The call was ended.');
		expect(guest.people).toEqual([]);
		expect(watcher.people).toEqual([]);
	});
});
