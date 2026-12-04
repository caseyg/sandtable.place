/**
 * A call on a table, as its page holds it: who is on it, this page's own microphone and camera,
 * and a connection to each other person (`call-peer.ts`). The room, the devices and the
 * connections are handed in, so Storybook runs the same call between two stand-ins on one page.
 *
 * Opening it only watches: the page learns who is on the call and can offer to join. Joining
 * asks for the microphone, tells the room, and connects to everyone there.
 */
import { CALL_CAPACITY, callName, offers, STUN_SERVERS, type CallClientMessage, type CallData, type CallMember, type CallRole, type CallServerMessage } from './call';
import { PeerLink, type PeerState } from './call-peer';

/** Someone else on the call, as the page shows them. */
export interface CallPerson extends CallMember {
	id: string;
	/** Their sound and picture, once the connection to them has been set up. */
	stream?: MediaStream;
	state: PeerState;
}

/** The page's line to the table's room. */
export interface CallRoomLink {
	send(message: CallClientMessage): void;
	close(): void;
}

export interface CallOptions {
	/** Opens the room, which is told of each message and of the line dropping (it is expected to come back by itself). */
	room(handlers: { message(message: CallServerMessage): void; closed(): void }): CallRoomLink;
	/** The microphone, the camera, or both. */
	media?: (want: { audio: boolean; video: boolean }) => Promise<MediaStream>;
	/** The network servers to connect through; STUN alone when left out or unreachable. */
	ice?: () => Promise<RTCIceServer[]>;
	peer?: (config: RTCConfiguration) => RTCPeerConnection;
	/** Told what another person on the call sent this page directly. */
	data?: (from: CallPerson, message: CallData) => void;
	/** Told when a person can be sent things: as they join, and again if the connection to them is made anew. */
	reached?: (person: CallPerson) => void;
	/** Where the name a guest goes by is remembered. */
	storage?: Pick<Storage, 'getItem' | 'setItem'>;
}

const NAME_KEY = 'call-name';
const denied = (error: unknown) => ['NotAllowedError', 'SecurityError'].includes((error as { name?: string })?.name ?? '');

const askDevices: NonNullable<CallOptions['media']> = ({ audio, video }) => {
	if (!navigator.mediaDevices?.getUserMedia) return Promise.reject(new Error('No devices'));
	return navigator.mediaDevices.getUserMedia({
		audio: audio ? { echoCancellation: true, noiseSuppression: true, autoGainControl: true } : false,
		// Small pictures: they are shown small, and every pair on a call sends its own.
		video: video ? { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 24 }, facingMode: 'user' } : false
	});
};

export class Call {
	/** `closed`: no line to the room. `open`: watching who is on the call. `joining`: asking for the microphone. `joined`: on it. */
	status = $state<'closed' | 'open' | 'joining' | 'joined'>('closed');
	role = $state<CallRole>();
	/** Everyone else on the call. */
	people = $state.raw<CallPerson[]>([]);
	/** This page's own microphone and camera: whether each is on, and the stream to show its own picture from. */
	audio = $state(false);
	video = $state(false);
	stream = $state.raw<MediaStream>();
	/** Why joining failed or the call ended, when there is something to say. */
	notice = $state('');
	/** For a guest: the owner's voice note is listening to the call. */
	listening = $state(false);
	/** The owner removed this person: the table is no longer theirs to see. */
	removed = $state(false);
	/** The name this person goes by; a guest's is remembered. */
	name = $state('');

	#options: CallOptions;
	#room: CallRoomLink | undefined;
	#self = '';
	#cursor = '';
	#members = new Map<string, CallMember>();
	#links = new Map<string, { link: PeerLink; stream?: MediaStream; state: PeerState }>();
	#ice: RTCIceServer[] = STUN_SERVERS;
	#run = 0;

	constructor(options: CallOptions) {
		this.#options = options;
		try { this.name = callName(options.storage?.getItem(NAME_KEY), ''); } catch { /* nothing kept */ }
	}

	get joined() { return this.status === 'joined'; }
	/** Whether there is room for one more. */
	get full() { return !this.joined && this.#members.size >= CALL_CAPACITY; }

	/** Opens the line to the room; from then on `people` says who is on the call. */
	open() {
		if (this.#room) return;
		this.#room = this.#options.room({ message: (message) => this.#heard(message), closed: () => this.#dropped() });
	}

	/** Leaves the call and closes the line. */
	close() {
		this.leave();
		this.#room?.close();
		this.#room = undefined;
		this.status = 'closed';
		this.#members.clear();
		this.#show();
	}

	/** Joins the call with the microphone on, and the camera too when `video`. */
	async join(want: { name?: string; video?: boolean } = {}) {
		if (this.status !== 'open' || this.full) return;
		const run = ++this.#run;
		this.status = 'joining';
		this.notice = '';
		if (want.name !== undefined) this.#named(want.name);
		let stream: MediaStream | undefined;
		try {
			stream = await (this.#options.media ?? askDevices)({ audio: true, video: !!want.video });
		} catch (error) {
			if (run !== this.#run) return;
			if (denied(error)) {
				this.status = 'open';
				this.notice = 'The microphone is blocked for this site. Allow it in the browser’s site settings.';
				return;
			}
			// No microphone at all: on the call to listen.
		}
		const servers = await (this.#options.ice?.() ?? Promise.resolve(STUN_SERVERS)).catch(() => STUN_SERVERS);
		if (run !== this.#run || !this.#room) return void stream?.getTracks().forEach((track) => track.stop());
		this.#ice = servers.length ? servers : STUN_SERVERS;
		this.stream = stream;
		this.audio = !!stream?.getAudioTracks().length;
		this.video = !!stream?.getVideoTracks().length;
		this.status = 'joined';
		this.#enter();
	}

	leave() {
		this.#run++;
		const was = this.status;
		for (const { link } of this.#links.values()) link.close();
		this.#links.clear();
		this.stream?.getTracks().forEach((track) => track.stop());
		this.stream = undefined;
		this.audio = this.video = false;
		this.listening = false;
		if (was === 'joined') this.#room?.send({ type: 'call:leave' });
		if (was === 'joined' || was === 'joining') this.status = this.#room ? 'open' : 'closed';
		this.#show();
	}

	/**
	 * The owner's: ends the call for everyone on it. Nobody is on it afterwards, this page's own
	 * list included: the room has let everyone go, so it would never say they left.
	 */
	end() {
		if (this.role !== 'owner') return;
		this.#room?.send({ type: 'call:end' });
		this.leave();
		this.#members.clear();
		this.#show();
	}

	/** The owner's: takes someone off the call and takes their invitation back. */
	remove(id: string) {
		if (this.role === 'owner') this.#room?.send({ type: 'call:remove', id });
	}

	/** Mutes or unmutes the microphone. Muted, it stays the browser's but sends silence. */
	setAudio(on: boolean) {
		const track = this.stream?.getAudioTracks()[0];
		if (!this.joined || !track) return;
		track.enabled = on;
		this.audio = on;
		this.#tell();
	}

	/** Switches the camera on or off. Off, the camera is let go, so its light goes out. */
	async setVideo(on: boolean) {
		if (!this.joined || on === this.video) return;
		const run = this.#run;
		let track: MediaStreamTrack | null = null;
		if (on) {
			try {
				track = (await (this.#options.media ?? askDevices)({ audio: false, video: true })).getVideoTracks()[0] ?? null;
			} catch (error) {
				this.notice = denied(error) ? 'The camera is blocked for this site. Allow it in the browser’s site settings.' : 'The camera couldn’t be started.';
				return;
			}
			if (run !== this.#run || !this.joined) return void track?.stop();
			this.notice = '';
		}
		const kept = this.stream?.getAudioTracks() ?? [];
		this.stream?.getVideoTracks().forEach((old) => old.stop());
		// A new stream, so whatever shows this page's own picture takes it up.
		this.stream = new MediaStream([...kept, ...(track ? [track] : [])]);
		this.video = !!track;
		for (const { link } of this.#links.values()) link.setTracks({ video: track });
		this.#tell();
	}

	/**
	 * All the sound the call's connections have carried so far, added up: grows while anyone speaks
	 * (`call-watch.svelte.ts`). `undefined` with no connection, or a browser that doesn't say.
	 */
	async audioEnergy(): Promise<number | undefined> {
		const each = await Promise.all([...this.#links.values()].map(({ link }) => link.audioEnergy?.()));
		const known = each.filter((one): one is number => typeof one === 'number');
		return known.length ? known.reduce((sum, one) => sum + one, 0) : undefined;
	}

	/** Sends something straight to one person on the call, or to everyone on it. */
	send(message: CallData, to?: string) {
		for (const [id, { link }] of this.#links) if (!to || to === id) void link.send(message);
	}

	#named(name: string) {
		this.name = callName(name, '');
		try { this.#options.storage?.setItem(NAME_KEY, this.name); } catch { /* private window */ }
	}

	#tell() {
		this.#room?.send({ type: 'call:state', audio: this.audio, video: this.video, ...this.#seen() });
	}

	/** Says which of the page's live cursors is this person's, so the others can follow what they see. */
	setCursor(id: string) {
		if (id === this.#cursor) return;
		this.#cursor = id;
		if (this.joined) this.#tell();
	}

	#seen() {
		return this.#cursor ? { cursor: this.#cursor } : {};
	}

	/** Tells the room this page is on the call, and connects to everyone there. */
	#enter() {
		this.#room?.send({ type: 'call:join', name: callName(this.name, this.role === 'owner' ? 'Host' : 'Guest'), audio: this.audio, video: this.video, ...this.#seen() });
		for (const id of this.#members.keys()) this.#link(id);
		this.#show();
	}

	#heard(message: CallServerMessage) {
		if (message.type === 'call:sync') {
			// A new line to the room (the first, or one that came back): this page is someone new to it.
			for (const { link } of this.#links.values()) link.close();
			this.#links.clear();
			this.#self = message.self;
			this.role = message.role;
			this.#members = new Map(Object.entries(message.members));
			if (this.status === 'closed') this.status = 'open';
			if (this.joined) this.#enter();
		} else if (message.type === 'call:member') {
			if (message.id === this.#self) return;
			const fresh = !this.#members.has(message.id);
			this.#members.set(message.id, message.member);
			// Someone who left and came back on the same line starts a connection of their own.
			if (this.joined && (fresh || !this.#links.has(message.id))) this.#link(message.id);
		} else if (message.type === 'call:left') {
			this.#members.delete(message.id);
			this.#links.get(message.id)?.link.close();
			this.#links.delete(message.id);
		} else if (message.type === 'call:signal') {
			if (!this.joined || !this.#members.has(message.from)) return;
			void (this.#links.get(message.from) ?? this.#link(message.from)).link.signal(message.signal);
		} else if (message.type === 'call:full') {
			this.leave();
			this.notice = 'The call is full.';
		} else if (message.type === 'call:ended') {
			this.#members.clear();
			if (this.status === 'joined' || this.status === 'joining') {
				this.leave();
				this.notice = 'The call was ended.';
			}
		} else if (message.type === 'call:removed') {
			this.removed = true;
			return this.close();
		}
		this.#show();
	}

	/** The line to the room dropped: nobody can be reached until it is back, when the room says who is there. */
	#dropped() {
		this.#members.clear();
		this.#show();
	}

	#link(id: string) {
		this.#links.get(id)?.link.close();
		const held: { link: PeerLink; stream?: MediaStream; state: PeerState } = { state: 'connecting' } as never;
		const mine = () => this.#links.get(id) === held;
		held.link = new PeerLink(
			offers(this.#self, id),
			{ iceServers: this.#ice },
			{ audio: this.stream?.getAudioTracks()[0] ?? null, video: this.stream?.getVideoTracks()[0] ?? null },
			{
				signal: (signal) => { if (mine()) this.#room?.send({ type: 'call:signal', to: id, signal }); },
				stream: (stream) => { if (mine()) { held.stream = stream; this.#show(); } },
				state: (state) => { held.state = state; if (mine()) this.#show(); },
				open: () => { const person = mine() && this.#person(id); if (person) this.#options.reached?.(person); },
				data: (message) => {
					const person = mine() && this.#person(id);
					// Only the owner's page sends the table and says it is listening.
					if (!person || person.role !== 'owner') return;
					if (message.type === 'listening') this.listening = message.on;
					this.#options.data?.(person, message);
				}
			},
			this.#options.peer
		);
		this.#links.set(id, held);
		return held;
	}

	#person(id: string): CallPerson | undefined {
		const member = this.#members.get(id);
		const held = this.#links.get(id);
		return member ? { id, ...member, stream: held?.stream, state: held?.state ?? 'connecting' } : undefined;
	}

	#show() {
		this.people = [...this.#members.keys()].map((id) => this.#person(id)!);
		if (!this.people.some((person) => person.role === 'owner')) this.listening = false;
	}
}
