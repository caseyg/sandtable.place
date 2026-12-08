/**
 * Calls on a table: the messages a page and the table's room exchange to set one up, and the rules
 * both ends apply to them. Sound and pictures go straight between the browsers on the call
 * (WebRTC, each pair joined directly); the room (`CursorRoom`, the same Durable Object that holds
 * the page's live cursors) only says who is on the call and passes the browsers' offers to each
 * other. Nothing of a call is stored or passes through the site.
 *
 * Pure, so the room, the page and the tests share it. How it fits together: `docs/tables/calls.md`.
 */

/** People on one call. Every pair is joined directly, which a browser manages for a handful and no more. */
export const CALL_CAPACITY = 4;
/** The longest name a person can go by on a call. */
export const CALL_NAME_MAX = 40;
/** The longest message a page may send its room about a call: a session description with sound, video and data is a few thousand characters. */
export const CALL_MESSAGE_MAX = 60_000;
/** Asked for when a page opens its room for a call rather than for cursors. */
export const CALL_QUERY = 'call';
/** How the Worker tells the room who a call connection is; set by the Worker alone (`cursors/route.ts`). */
export const CALL_ROLE_HEADER = 'x-call-role';
/** With it for anyone but the owner: which invitations their browser holds (`table-pass.ts`), so the owner can take them back. */
export const CALL_PASSES_HEADER = 'x-call-passes';
/** The header the Worker tells a table's room the account of whoever connects to its call by; the room never repeats it to a browser. */
export const CALL_USER_HEADER = 'x-call-user';
/** The close code of a line whose holder the owner removed: it isn't to be opened again. */
export const CALL_REMOVED = 4403;
/** Free, and all a call needs unless a network between two people blocks direct connections. */
export const STUN_SERVERS = [{ urls: ['stun:stun.cloudflare.com:3478'] }];

/**
 * The owner is whoever is signed in to the site. A guest holds an invitation to this table that
 * lets them change it during the call; a viewer's invitation lets them talk and watch.
 */
export type CallRole = 'owner' | 'guest' | 'viewer';

/** Someone on the call, as the room tells it. */
export interface CallMember {
	name: string;
	role: CallRole;
	/** Whether their microphone and camera are on. */
	audio: boolean;
	video: boolean;
	/** Their connection for the page's live cursors (`$lib/cursors`), which says what they see of the table, so their view can be followed. */
	cursor?: string;
}

/** What two browsers pass each other to join up: a session description, or a network path to try. */
export type CallSignal = { description: { type: 'offer' | 'answer'; sdp: string } } | { candidate: Record<string, unknown> | null };

/** A page to its room. */
export type CallClientMessage =
	| { type: 'call:join'; name: string; audio: boolean; video: boolean; cursor?: string }
	| { type: 'call:state'; audio: boolean; video: boolean; cursor?: string }
	| { type: 'call:leave' }
	| { type: 'call:signal'; to: string; signal: CallSignal }
	/** The owner alone: the call is over for everyone on it. */
	| { type: 'call:end' }
	/** The owner alone: this person is off the call and their invitation is taken back. */
	| { type: 'call:remove'; id: string };

/** A room to its pages. */
export type CallServerMessage =
	| { type: 'call:sync'; self: string; role: CallRole; members: Record<string, CallMember> }
	| { type: 'call:member'; id: string; member: CallMember }
	| { type: 'call:left'; id: string }
	| { type: 'call:signal'; from: string; signal: CallSignal }
	| { type: 'call:full' }
	/** The owner ended the call. */
	| { type: 'call:ended' }
	/** The owner removed this page's holder: the table is no longer theirs to see. */
	| { type: 'call:removed' };

/** A name as a call shows it: one line, no control characters, cut to the limit; `fallback` when nothing is left. */
export function callName(value: unknown, fallback = 'Guest'): string {
	const line = typeof value === 'string' ? [...value].map((char) => ((char.codePointAt(0) ?? 0) < 0x20 || /[\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/.test(char) ? ' ' : char)).join('').replace(/\s+/g, ' ').trim() : '';
	return [...line].slice(0, CALL_NAME_MAX).join('') || fallback;
}

function signal(value: unknown): CallSignal | null {
	if (!value || typeof value !== 'object') return null;
	const { description, candidate } = value as Record<string, unknown>;
	if (description && typeof description === 'object') {
		const { type, sdp } = description as Record<string, unknown>;
		return (type === 'offer' || type === 'answer') && typeof sdp === 'string' ? { description: { type, sdp } } : null;
	}
	if (candidate === null) return { candidate: null };
	return candidate && typeof candidate === 'object' && !Array.isArray(candidate) ? { candidate: candidate as Record<string, unknown> } : null;
}

/** Reads a page's message about a call, or `null` for anything malformed. Rooms never trust what pages send. */
export function parseCallMessage(raw: unknown): CallClientMessage | null {
	if (typeof raw !== 'string' || raw.length > CALL_MESSAGE_MAX) return null;
	let data: unknown;
	try {
		data = JSON.parse(raw);
	} catch {
		return null;
	}
	if (!data || typeof data !== 'object') return null;
	const message = data as Record<string, unknown>;
	if (message.type === 'call:leave') return { type: 'call:leave' };
	if (message.type === 'call:end') return { type: 'call:end' };
	if (message.type === 'call:remove') return typeof message.id === 'string' && message.id.length <= 100 ? { type: 'call:remove', id: message.id } : null;
	const cursor = typeof message.cursor === 'string' && message.cursor && message.cursor.length <= 100 ? { cursor: message.cursor } : {};
	if (message.type === 'call:join') return { type: 'call:join', name: callName(message.name), audio: message.audio === true, video: message.video === true, ...cursor };
	if (message.type === 'call:state') return { type: 'call:state', audio: message.audio === true, video: message.video === true, ...cursor };
	if (message.type === 'call:signal' && typeof message.to === 'string' && message.to.length <= 100) {
		const read = signal(message.signal);
		return read ? { type: 'call:signal', to: message.to, signal: read } : null;
	}
	return null;
}

/** The table a room is for, when its page is a table's: calls happen there and nowhere else. */
export function callTable(room: string): string | null {
	return /^\/tables\/([a-z0-9-]{4,40})$/.exec(room)?.[1] ?? null;
}

/**
 * Of two people on a call, the one who makes the offer that joins them: whoever's id sorts first.
 * Only that side ever offers, so the two can never offer at once.
 */
export function offers(self: string, other: string): boolean {
	return self < other;
}

/** The first letters of a name, for a tile with no picture. */
export function initials(name: string): string {
	const words = name.trim().split(/\s+/).filter(Boolean);
	return (words.length > 1 ? [...words[0]][0] + [...words.at(-1)!][0] : [...(words[0] ?? '?')].slice(0, 1).join('')).toUpperCase();
}

/* What people on a call send each other directly, once joined (a data channel beside the sound). */

/** One browser on a call to another. Only the owner's page sends anything. */
export type CallData =
	/** Whether the owner's voice note is listening to the call, so everyone on it knows they are being written down. */
	{ type: 'listening'; on: boolean };

/** Reads what another browser sent; `null` for anything that isn't one of the above. */
export function parseCallData(raw: string): CallData | null {
	let data: unknown;
	try {
		data = JSON.parse(raw);
	} catch {
		return null;
	}
	if (!data || typeof data !== 'object') return null;
	const message = data as Record<string, unknown>;
	if (message.type === 'listening') return { type: 'listening', on: message.on === true };
	return null;
}

/**
 * A data channel takes small messages, so a long message goes in pieces:
 * `<id>:<index>:<count>:<part>`. Pieces of one message arrive in order (the channel is ordered).
 */
export const CALL_PIECE = 15_000;

export function pieces(text: string, id: number, size = CALL_PIECE): string[] {
	const count = Math.max(1, Math.ceil(text.length / size));
	return Array.from({ length: count }, (_, index) => `${id}:${index}:${count}:${text.slice(index * size, (index + 1) * size)}`);
}

/** Puts pieces back together: give it each as it arrives, and it answers a whole message when one is complete. */
export function assembler(most = 64_000_000): (piece: string) => string | null {
	let id = '', parts: string[] = [], held = 0;
	return (piece) => {
		const head = /^(\d{1,12}):(\d{1,7}):(\d{1,7}):/.exec(piece);
		if (!head) return null;
		const index = Number(head[2]), count = Number(head[3]);
		// A new message, or one out of step: start again from here.
		if (head[1] !== id || index !== parts.length) {
			id = head[1];
			parts = [];
			held = 0;
			if (index !== 0) return ((id = ''), null);
		}
		const part = piece.slice(head[0].length);
		held += part.length;
		if (held > most) return ((id = ''), (parts = []), null);
		parts.push(part);
		if (parts.length < count) return null;
		const whole = parts.join('');
		id = '';
		parts = [];
		return whole;
	};
}
