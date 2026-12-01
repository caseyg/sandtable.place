import { describe, expect, test } from 'bun:test';
import { audioEnergy, CALL_ALONE_MS, CALL_QUIET_MS, heardSound, LEFT_FOR_MS, noteLeft, stopMessage, takeLeft, warnMessage } from '../src/lib/auto-stop';
import { CallWatch } from '../src/lib/call-watch.svelte';
import { LiveSaves } from '../src/lib/live-saves.svelte';

function memory() {
	const kept = new Map<string, string>();
	return { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: (key: string) => void kept.delete(key), kept };
}

describe('sound on a call', () => {
	test('speech counts, silence and a muted microphone don’t', () => {
		// A second of ordinary speech (level 0.1) over a five-second look.
		expect(heardSound(0.01, 5)).toBe(true);
		// A quiet room after noise suppression (level 0.003) for five seconds, and for a background tab’s minute.
		expect(heardSound(0.003 ** 2 * 5, 5)).toBe(false);
		expect(heardSound(0.003 ** 2 * 60, 60)).toBe(false);
		expect(heardSound(0, 5)).toBe(false);
		// A few words in a background tab’s minute still count.
		expect(heardSound(0.1 ** 2 * 1, 60)).toBe(true);
	});

	test('adds up what arrived and what the microphone made, and knows when a browser says nothing', () => {
		expect(audioEnergy([{ type: 'inbound-rtp', kind: 'audio', totalAudioEnergy: 0.5 }, { type: 'media-source', kind: 'audio', totalAudioEnergy: 0.25 }, { type: 'inbound-rtp', kind: 'video' }, { type: 'outbound-rtp', kind: 'audio', totalAudioEnergy: 9 }])).toBe(0.75);
		expect(audioEnergy([{ type: 'inbound-rtp', kind: 'audio' }])).toBeUndefined();
	});
});

describe('what the page says', () => {
	test('each stop has a sentence and a way back', () => {
		expect(stopMessage({ what: 'live', why: 'idle' })).toEqual({ text: 'Live was paused: nothing new was saved and nobody used this table for 20 minutes.', action: 'Resume Live' });
		// Live left on is picked up again on the next visit: the toast only says so.
		expect(stopMessage({ what: 'live', why: 'left' }).action).toBeUndefined();
		expect(stopMessage({ what: 'call', why: 'alone' }).text).toBe('You left the call: nobody else was on it for 5 minutes.');
		expect(stopMessage({ what: 'call', why: 'quiet' }).text).toBe('You left the call: nothing was heard on it for 15 minutes.');
		expect(stopMessage({ what: 'call', why: 'left', others: 2 }).text).toBe('You left the call when you left this table. 2 people are still on it.');
		expect(stopMessage({ what: 'call', why: 'left' })).toEqual({ text: 'The call ended when you left this table.', action: 'Start it again' });
		expect(warnMessage('alone')).toBe('Nobody else has been on this call for 4 minutes. You’ll leave it in a minute.');
	});
});

describe('a table left with something on', () => {
	test('is said once on the next visit', () => {
		const storage = memory();
		noteLeft(storage, 't1', { live: true, call: false }, 1000);
		expect(takeLeft(storage, 't1', 2000)).toEqual({ live: true, at: 1000 });
		expect(takeLeft(storage, 't1', 3000)).toBeUndefined();
	});

	test('nothing on leaves no note, and an old note is dropped', () => {
		const storage = memory();
		noteLeft(storage, 't1', { live: false, call: true }, 1000);
		noteLeft(storage, 't1', { live: false, call: false }, 2000);
		expect(takeLeft(storage, 't1', 3000)).toBeUndefined();
		noteLeft(storage, 't2', { live: false, call: true }, 1000);
		expect(takeLeft(storage, 't2', 1000 + LEFT_FOR_MS + 1)).toBeUndefined();
		expect(storage.kept.size).toBe(0);
	});
});

/** A call to watch: who is on it, and the sound its connections have carried so far. */
function fakeCall(people: { state: 'connecting' | 'connected' | 'failed' }[] = []) {
	const call = {
		joined: true,
		people,
		energy: undefined as number | undefined,
		left: 0,
		audioEnergy: async () => call.energy,
		leave() {
			call.joined = false;
			call.left++;
		}
	};
	return call;
}

describe('a call nobody is using', () => {
	test('alone on it: warned a minute before, then left', async () => {
		let now = 0;
		const call = fakeCall();
		const watch = new CallWatch({ call, now: () => now });
		await watch.look();
		now = CALL_ALONE_MS - 60_000;
		await watch.look();
		expect(watch.warning).toBe('alone');
		expect(call.left).toBe(0);
		now = CALL_ALONE_MS;
		await watch.look();
		expect(call.left).toBe(1);
		expect(watch.left).toBe('alone');
		expect(watch.warning).toBeUndefined();
	});

	test('staying on starts the clock again', async () => {
		let now = 0;
		const call = fakeCall();
		const watch = new CallWatch({ call, now: () => now });
		await watch.look();
		now = CALL_ALONE_MS - 30_000;
		await watch.look();
		watch.stay();
		now = CALL_ALONE_MS + 30_000;
		await watch.look();
		expect(call.left).toBe(0);
	});

	test('sharing a tab’s sound is someone to listen to, and someone whose connection failed isn’t there', async () => {
		let now = 0;
		const call = fakeCall([{ state: 'failed' }]);
		let sharing = true;
		const watch = new CallWatch({ call, now: () => now, sharing: () => sharing });
		await watch.look();
		now = CALL_ALONE_MS * 2;
		await watch.look();
		expect(call.left).toBe(0);
		sharing = false;
		await watch.look();
		now += CALL_ALONE_MS;
		await watch.look();
		expect(watch.left).toBe('alone');
	});

	test('others on it but nothing heard: left after a quarter of an hour; any sound starts it again', async () => {
		let now = 0;
		const call = fakeCall([{ state: 'connected' }]);
		call.energy = 1;
		const watch = new CallWatch({ call, now: () => now });
		await watch.look();
		for (now = 60_000; now < CALL_QUIET_MS - 60_000; now += 60_000) await watch.look();
		// Someone says something.
		call.energy += 0.02;
		await watch.look();
		for (now += 60_000; now < CALL_QUIET_MS + 60_000; now += 60_000) await watch.look();
		expect(call.left).toBe(0);
		for (; now <= 2 * CALL_QUIET_MS + 60_000; now += 60_000) await watch.look();
		expect(watch.left).toBe('quiet');
		expect(call.left).toBe(1);
	});

	test('a browser that says nothing about sound is never taken for quiet', async () => {
		let now = 0;
		const call = fakeCall([{ state: 'connected' }]);
		const watch = new CallWatch({ call, now: () => now });
		for (; now <= 2 * CALL_QUIET_MS; now += 60_000) await watch.look();
		expect(call.left).toBe(0);
	});
});

describe('live mode with nobody there', () => {
	const quietFetch = (async () => Response.json({ total: 0, items: [] })) as unknown as typeof fetch;

	test('pauses itself, says when, and starts again fresh', async () => {
		let now = 0;
		const live = new LiveSaves({ csrf: () => '', onfresh: () => {}, fetcher: quietFetch, now: () => now, idleAfter: 1000 });
		live.set(true);
		await new Promise((done) => setTimeout(done, 0));
		expect(live.on).toBe(true);
		now = 500;
		live.touch();
		now = 1400;
		// The next cycle comes after a look; poke runs one now.
		live.poke();
		await new Promise((done) => setTimeout(done, 700));
		expect(live.on).toBe(true);
		now = 1600;
		live.poke();
		await new Promise((done) => setTimeout(done, 700));
		expect(live.on).toBe(false);
		expect(live.paused).toBeInstanceOf(Date);
		live.set(true);
		expect(live.paused).toBeUndefined();
		live.stop();
	});
});
