/**
 * One pair of browsers on a call: the WebRTC connection between this page and one other person's,
 * carrying each one's microphone and camera and a data channel beside them (`$lib/call` has the
 * messages). What the two say to each other to join up is handed out as `signal`s, which the
 * table's room passes on.
 *
 * Only one side ever makes an offer (`offers` in `$lib/call`), and that side sets up everything
 * the connection will ever carry in its first one: a line for sound, a line for video and the
 * data channel. Switching a microphone or camera on or off afterwards only puts a track on a line
 * or takes it off, so nothing is negotiated again and the two sides can never offer at once.
 */
import { assembler, parseCallData, pieces, type CallData, type CallSignal } from './call';
import { audioEnergy } from './auto-stop';

export type PeerState = 'connecting' | 'connected' | 'failed';

export interface PeerEvents {
	/** Something for the other side, to be passed on by the room. */
	signal(signal: CallSignal): void;
	/** The other person's sound and picture: one stream, there from the start, its tracks live once connected. */
	stream(stream: MediaStream): void;
	state(state: PeerState): void;
	/** The data channel opened: messages can be sent. */
	open(): void;
	data(message: CallData): void;
}

export interface PeerTracks {
	audio?: MediaStreamTrack | null;
	video?: MediaStreamTrack | null;
}

/** Sending waits while this much is queued on the channel, so a large table doesn't overrun it. */
const BUFFER_HIGH = 1_000_000;
/** A connection that hasn't come back this long after dropping is given up on. */
const GIVE_UP_MS = 20_000;

export class PeerLink {
	#pc: RTCPeerConnection;
	#events: PeerEvents;
	#offering: boolean;
	#tracks: PeerTracks = {};
	#lines: { audio?: RTCRtpTransceiver; video?: RTCRtpTransceiver } = {};
	#channel: RTCDataChannel | undefined;
	#remote = new MediaStream();
	/** Network paths that arrived before the description they belong to. */
	#early: RTCIceCandidateInit[] = [];
	#described = false;
	#closed = false;
	#sending: Promise<void> = Promise.resolve();
	#sent = 0;
	#lost: ReturnType<typeof setTimeout> | undefined;
	#take = assembler();

	constructor(offering: boolean, config: RTCConfiguration, tracks: PeerTracks, events: PeerEvents, make: (config: RTCConfiguration) => RTCPeerConnection = (given) => new RTCPeerConnection(given)) {
		this.#offering = offering;
		this.#events = events;
		this.#tracks = { ...tracks };
		const pc = (this.#pc = make(config));
		pc.onicecandidate = (event) => events.signal({ candidate: event.candidate ? (event.candidate.toJSON() as Record<string, unknown>) : null });
		pc.ontrack = (event) => {
			if (!this.#remote.getTracks().includes(event.track)) this.#remote.addTrack(event.track);
			events.stream(this.#remote);
		};
		pc.onconnectionstatechange = () => this.#watch();
		pc.ondatachannel = (event) => this.#listen(event.channel);
		if (offering) {
			this.#lines.audio = pc.addTransceiver('audio', { direction: 'sendrecv' });
			this.#lines.video = pc.addTransceiver('video', { direction: 'sendrecv' });
			this.#listen(pc.createDataChannel('table'));
			void this.#carry();
			pc.onnegotiationneeded = () => void this.#offer();
		}
		events.state('connecting');
	}

	/** Puts this page's microphone and camera on the connection, or takes them off (`null`). */
	setTracks(tracks: PeerTracks) {
		this.#tracks = { ...this.#tracks, ...tracks };
		void this.#carry();
	}

	async #carry() {
		for (const kind of ['audio', 'video'] as const) {
			const line = this.#lines[kind], track = this.#tracks[kind] ?? null;
			if (line && line.sender.track !== track) await line.sender.replaceTrack(track).catch(() => {});
		}
	}

	async #offer() {
		if (this.#closed) return;
		try {
			await this.#pc.setLocalDescription();
			const made = this.#pc.localDescription;
			if (made?.type === 'offer') this.#events.signal({ description: { type: 'offer', sdp: made.sdp } });
		} catch (error) {
			console.error('Call offer failed:', error);
		}
	}

	/** What the other side sent through the room. */
	async signal(signal: CallSignal) {
		if (this.#closed) return;
		const pc = this.#pc;
		try {
			if ('candidate' in signal) {
				if (!signal.candidate) return;
				if (!this.#described) return void this.#early.push(signal.candidate as RTCIceCandidateInit);
				return await pc.addIceCandidate(signal.candidate as RTCIceCandidateInit);
			}
			// Each side takes only the kind of description the other is meant to send.
			if (signal.description.type !== (this.#offering ? 'answer' : 'offer')) return;
			await pc.setRemoteDescription(signal.description);
			this.#described = true;
			if (!this.#offering) {
				// The lines the offer set up are this side's too: it sends on them what it has.
				for (const line of pc.getTransceivers()) {
					const kind = line.receiver.track.kind as 'audio' | 'video';
					if (this.#lines[kind] && this.#lines[kind] !== line) continue;
					this.#lines[kind] = line;
					line.direction = 'sendrecv';
				}
				await this.#carry();
				await pc.setLocalDescription();
				const made = pc.localDescription;
				if (made?.type === 'answer') this.#events.signal({ description: { type: 'answer', sdp: made.sdp } });
			}
			for (const candidate of this.#early.splice(0)) await pc.addIceCandidate(candidate).catch(() => {});
		} catch (error) {
			console.error('Call signal failed:', error);
		}
	}

	#watch() {
		if (this.#closed) return;
		const state = this.#pc.connectionState;
		if (state === 'connected') {
			clearTimeout(this.#lost);
			this.#lost = undefined;
			return this.#events.state('connected');
		}
		if (state !== 'failed' && state !== 'disconnected') return;
		this.#events.state('connecting');
		// A dropped connection looks for a new path (the offering side asks), and is given up on if none is found.
		if (state === 'failed' && this.#offering) this.#pc.restartIce();
		this.#lost ??= setTimeout(() => { if (!this.#closed && this.#pc.connectionState !== 'connected') this.#events.state('failed'); }, GIVE_UP_MS);
	}

	#listen(channel: RTCDataChannel) {
		this.#channel = channel;
		channel.bufferedAmountLowThreshold = BUFFER_HIGH / 4;
		channel.onopen = () => this.#events.open();
		channel.onmessage = (event) => {
			if (typeof event.data !== 'string') return;
			const whole = this.#take(event.data);
			const message = whole === null ? null : parseCallData(whole);
			if (message) this.#events.data(message);
		};
	}

	get open() { return this.#channel?.readyState === 'open'; }

	/** All the sound this connection has carried so far, both ways (`audioEnergy`); `undefined` when the browser doesn't say. */
	async audioEnergy(): Promise<number | undefined> {
		if (this.#closed || typeof this.#pc.getStats !== 'function') return undefined;
		try {
			return audioEnergy((await this.#pc.getStats()).values() as Iterable<{ type?: string; kind?: string; totalAudioEnergy?: number }>);
		} catch {
			return undefined;
		}
	}

	/** Sends a message over the data channel, in pieces and in turn; dropped if the channel isn't open. */
	send(message: CallData): Promise<void> {
		const text = JSON.stringify(message);
		this.#sending = this.#sending.then(async () => {
			const channel = this.#channel;
			if (!channel || channel.readyState !== 'open') return;
			for (const piece of pieces(text, ++this.#sent)) {
				if (channel.bufferedAmount > BUFFER_HIGH) await new Promise<void>((resolve) => {
					const done = () => { channel.removeEventListener('bufferedamountlow', done); channel.removeEventListener('close', done); resolve(); };
					channel.addEventListener('bufferedamountlow', done);
					channel.addEventListener('close', done);
				});
				if (channel.readyState !== 'open') return;
				channel.send(piece);
			}
		}).catch(() => {});
		return this.#sending;
	}

	close() {
		if (this.#closed) return;
		this.#closed = true;
		clearTimeout(this.#lost);
		try { this.#channel?.close(); } catch { /* already closed */ }
		this.#pc.onicecandidate = this.#pc.ontrack = this.#pc.onconnectionstatechange = this.#pc.ondatachannel = this.#pc.onnegotiationneeded = null;
		this.#pc.close();
	}
}
