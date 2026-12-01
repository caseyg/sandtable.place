import { describe, expect, test } from 'bun:test';
import { canShareSound, noSoundNotice, SharedSound, soundName } from '../src/lib/shared-sound.svelte';
import { CallVoices, inTurn } from '../src/lib/call-voices.svelte';
import { VoiceNotes } from '../src/lib/voice-session.svelte';
import type { CallPerson } from '../src/lib/call.svelte';
import type { VoiceSource } from '../src/lib/voice-source';

/** A track that can be stopped and ended, as a browser's is. */
function track(kind: 'audio' | 'video', settings: Record<string, unknown> = {}) {
	const ended: (() => void)[] = [];
	return { kind, readyState: 'live', stopped: false, getSettings: () => settings, stop() { this.stopped = true; this.readyState = 'ended'; }, addEventListener: (_: string, run: () => void) => ended.push(run), end: () => ended.forEach((run) => run()) };
}

function shared(surface: string, withSound = true) {
	const video = track('video', { displaySurface: surface });
	const audio = withSound ? [track('audio')] : [];
	const tracks = [video, ...audio];
	const stream = { getVideoTracks: () => [video], getAudioTracks: () => audio, getTracks: () => tracks } as unknown as MediaStream;
	return { stream, video, audio };
}

describe('sound from this computer', () => {
	test('named for what was shared', () => {
		expect(soundName('browser')).toBe('Tab sound');
		expect(soundName('monitor')).toBe('Computer sound');
		expect(soundName()).toBe('Shared sound');
	});

	test('only browsers whose picker offers sound can share it', () => {
		const media = { mediaDevices: { getDisplayMedia: async () => ({}) } } as unknown as Navigator;
		expect(canShareSound({ navigator: media, CaptureController: class {} })).toBe(true);
		expect(canShareSound({ navigator: media })).toBe(false);
		expect(canShareSound({})).toBe(false);
	});

	test('keeps only the sound, and ends when the browser stops sharing', async () => {
		const made = shared('browser');
		let asked: DisplayMediaStreamOptions | undefined;
		const sound = new SharedSound({ getDisplayMedia: async (options) => { asked = options; return made.stream; } });
		expect(await sound.start()).toBe(true);
		expect(asked?.audio).toBeTruthy();
		expect(made.video.stopped).toBe(true);
		expect(sound.sharing).toBe(true);
		expect(sound.name).toBe('Tab sound');
		made.audio[0].end();
		expect(sound.sharing).toBe(false);
	});

	test('says why when no sound came, and nothing when the picker was closed', async () => {
		const quiet = shared('browser', false);
		const sound = new SharedSound({ getDisplayMedia: async () => quiet.stream });
		expect(await sound.start()).toBe(false);
		expect(sound.notice).toBe(noSoundNotice('browser'));
		expect(sound.notice).toContain('Share tab audio');
		const closed = new SharedSound({ getDisplayMedia: async () => { throw Object.assign(new Error('no'), { name: 'NotAllowedError' }); } });
		expect(await closed.start()).toBe(false);
		expect(closed.notice).toBe('');
	});

	test('on a call, written down as a speaker of its own while voice notes are on', async () => {
		const stream = shared('browser').stream;
		const heard: string[] = [];
		const source = (who: () => CallPerson | undefined): VoiceSource => ({ name: 'script', start: async () => { heard.push(`${who()?.name}:${!!who()?.stream}`); return () => {}; } });
		const voice = new VoiceNotes({ canvas: () => undefined, sources: () => [] });
		Object.defineProperty(voice, 'listening', { get: () => true });
		Object.defineProperty(voice, 'via', { get: () => 'worker' });
		const voices = new CallVoices({ call: { joined: true, role: 'owner', people: [] }, voice, canvas: () => undefined, turn: inTurn(), source, extra: () => [{ id: 'shared-sound', name: 'Tab sound', role: 'viewer', audio: true, video: false, stream, state: 'connected' }] });
		voices.sync();
		await new Promise((done) => setTimeout(done, 0));
		expect(heard).toEqual(['Tab sound:true']);
		voices.stop();
	});
});
