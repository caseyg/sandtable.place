/**
 * Sound from this computer brought onto a call to be written down: a lecture or another call
 * playing in a browser tab, or everything the computer plays. The browser's screen-sharing picker
 * is the only way a page can hear it, so the person picks a tab (or their screen) and ticks its
 * "share audio" box; only the sound is kept. While it is shared, the call's voice notes write it
 * down as one more speaker (`CallVoices`), named for what was shared.
 *
 * What browsers allow (2026): Chrome and Edge share a tab's sound everywhere, and the whole
 * computer's sound on Windows and ChromeOS (a Mac's, only in some versions). Safari and Firefox
 * share no sound at all.
 */
import { VoiceError } from './voice-source';

/** What was shared, as the browser says it: a tab, a window or a whole screen. */
export type SoundSurface = 'browser' | 'window' | 'monitor';

/** A speaker's name for shared sound, from what was shared. */
export function soundName(surface?: string): string {
	return surface === 'browser' ? 'Tab sound' : surface === 'window' ? 'Window sound' : surface === 'monitor' ? 'Computer sound' : 'Shared sound';
}

/** Whether this browser can share sound at all: a screen picker, and one that offers sound (Chromium's, which has `CaptureController`). */
export function canShareSound(scope: { navigator?: Navigator; CaptureController?: unknown } = globalThis as never): boolean {
	return typeof scope.navigator?.mediaDevices?.getDisplayMedia === 'function' && typeof scope.CaptureController !== 'undefined';
}

/** Why no sound came, for the person: most often the "share audio" box was left unticked. */
export function noSoundNotice(surface?: string): string {
	if (surface === 'window') return 'A window’s sound can’t be shared. Share the tab that’s playing instead, with “Share tab audio” on.';
	if (surface === 'monitor') return 'No sound came with the screen: not every computer lets its whole sound be shared (a Mac often doesn’t). Share the tab that’s playing instead, with “Share tab audio” on.';
	return 'No sound came with it. Share again and turn on “Share tab audio”.';
}

export class SharedSound {
	/** The sound being shared, while it is. */
	stream = $state.raw<MediaStream | undefined>();
	/** What it is called on the call's block. */
	name = $state('Shared sound');
	/** Why sharing didn't start or stopped, for the person. */
	notice = $state('');
	#media: Pick<MediaDevices, 'getDisplayMedia'> | undefined;

	constructor(media?: Pick<MediaDevices, 'getDisplayMedia'>) {
		this.#media = media;
	}

	get sharing() {
		return !!this.stream;
	}

	/** Asks the browser for a tab or screen with its sound; keeps only the sound. Answers whether sound is being shared. */
	async start(): Promise<boolean> {
		const media = this.#media ?? (typeof navigator === 'undefined' ? undefined : navigator.mediaDevices);
		this.notice = '';
		if (!media?.getDisplayMedia) {
			this.notice = 'This browser can’t share sound. Use Chrome or Edge.';
			return false;
		}
		let shared: MediaStream;
		try {
			// A picture has to be asked for to get the picker; tabs come first, since a tab's sound works everywhere.
			shared = await media.getDisplayMedia({ video: true, audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false }, preferCurrentTab: false, selfBrowserSurface: 'exclude', surfaceSwitching: 'include', systemAudio: 'include' } as DisplayMediaStreamOptions);
		} catch (error) {
			// Closing the picker is choosing not to share: nothing to say.
			if ((error as { name?: string })?.name !== 'NotAllowedError') this.notice = error instanceof VoiceError ? error.message : 'Sound couldn’t be shared.';
			return false;
		}
		const surface = (shared.getVideoTracks()[0]?.getSettings() as { displaySurface?: string } | undefined)?.displaySurface;
		const audio = shared.getAudioTracks();
		// Only the sound is kept: the picture isn't sent or shown anywhere.
		for (const track of shared.getVideoTracks()) track.stop();
		if (!audio.length) {
			this.notice = noSoundNotice(surface);
			return false;
		}
		this.stop();
		const stream = shared;
		this.name = soundName(surface);
		this.stream = stream;
		// The browser's own "Stop sharing" ends it too.
		audio[0].addEventListener('ended', () => { if (this.stream === stream) this.stream = undefined; });
		return true;
	}

	stop() {
		this.stream?.getTracks().forEach((track) => track.stop());
		this.stream = undefined;
	}
}
