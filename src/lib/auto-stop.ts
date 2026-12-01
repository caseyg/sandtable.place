/**
 * What keeps Live and calls from running on forever when nobody is there (Casey, 2026-12-01: no
 * charges racked up and no services asked every few seconds by a table left open). The rules, the
 * words the page says about them, and a note kept when a table is left with either still on, so
 * the next visit can say what stopped. The parts with no Svelte in them, for `live-saves.svelte.ts`,
 * `call-watch.svelte.ts`, the table's page and their tests.
 *
 * Closing the tab already stops both: Live is asked for by the page alone (the source copy runs
 * one round per ask and none of its own), and a call's room, its connections and the speech model's
 * socket all close with the page. These rules are for a tab left open.
 */

/** Live pauses after this long with nothing new saved and nobody using the page. */
export const LIVE_IDLE_MS = 20 * 60_000;
/** A call is left after this long with nobody else on it (and no tab's sound shared onto it). */
export const CALL_ALONE_MS = 5 * 60_000;
/** A call is left after this long with nothing heard on it from anyone. */
export const CALL_QUIET_MS = 15 * 60_000;
/** How long before leaving a call the page says it is about to, with a button to stay. */
export const CALL_WARN_MS = 60_000;
/** Milliseconds between looks at whether a call is alone or quiet. */
export const CALL_LOOK_EVERY = 5_000;
/** A note of what a table was left with is shown on a visit within this long; older ones are dropped. */
export const LEFT_FOR_MS = 12 * 60 * 60_000;

/**
 * Sound heard between two looks at a call, from the change in its total audio energy (WebRTC's
 * `totalAudioEnergy`: the sum of level² × seconds). Speech, even a short phrase, is well over
 * these; a muted microphone sends none, and a quiet room after noise suppression stays under.
 * A background tab looks only about once a minute, so a large enough total counts as well as a
 * high enough average.
 */
export function heardSound(energy: number, seconds: number): boolean {
	if (!(energy > 0)) return false;
	return energy >= 5e-3 || energy / Math.max(seconds, 0.001) >= 1e-4;
}

/** One entry of a WebRTC stats report, as much of it as is read here. */
interface AudioStat {
	type?: string;
	kind?: string;
	totalAudioEnergy?: number;
}

/**
 * The total audio energy in a connection's stats: what arrived from the other person and what this
 * page's microphone made. `undefined` when the browser reports none, so a call there is never
 * taken for quiet.
 */
export function audioEnergy(stats: Iterable<AudioStat>): number | undefined {
	let total: number | undefined;
	for (const stat of stats) {
		if (stat.kind !== 'audio' || (stat.type !== 'inbound-rtp' && stat.type !== 'media-source')) continue;
		if (typeof stat.totalAudioEnergy !== 'number' || !Number.isFinite(stat.totalAudioEnergy)) continue;
		total = (total ?? 0) + stat.totalAudioEnergy;
	}
	return total;
}

/** Why Live or a call stopped without being asked to. */
export type StopReason =
	| { what: 'live'; why: 'idle' | 'left' }
	| { what: 'call'; why: 'alone' | 'quiet' | 'left'; others?: number };

/** What the page says about a stop, and the button that undoes it. */
/** Live stopped by leaving the table needs no button: coming back to the table turns it on again by itself (Casey, 2026-12-01). */
export function stopMessage(stop: StopReason): { text: string; action?: string } {
	if (stop.what === 'live') {
		return stop.why === 'idle'
			? { text: `Live was paused: nothing new was saved and nobody used this table for ${minutes(LIVE_IDLE_MS)}.`, action: 'Resume Live' }
			: { text: 'Live is back on. It stopped while you were away from this table, and picked up again when you came back.' };
	}
	if (stop.why === 'alone') return { text: `You left the call: nobody else was on it for ${minutes(CALL_ALONE_MS)}.`, action: 'Rejoin' };
	if (stop.why === 'quiet') return { text: `You left the call: nothing was heard on it for ${minutes(CALL_QUIET_MS)}.`, action: 'Rejoin' };
	return stop.others
		? { text: `You left the call when you left this table. ${stop.others === 1 ? 'One person is' : `${stop.others} people are`} still on it.`, action: 'Rejoin' }
		: { text: 'The call ended when you left this table.', action: 'Start it again' };
}

/** What the page says just before leaving a call by itself. */
export function warnMessage(why: 'alone' | 'quiet'): string {
	return why === 'alone'
		? `Nobody else has been on this call for ${minutes(CALL_ALONE_MS - CALL_WARN_MS)}. You’ll leave it in a minute.`
		: `Nothing has been heard on this call for ${minutes(CALL_QUIET_MS - CALL_WARN_MS)}. You’ll leave it in a minute.`;
}

function minutes(ms: number) {
	const count = Math.round(ms / 60_000);
	return count === 1 ? 'a minute' : `${count} minutes`;
}

const LEFT_KEY = 'tables-left-on:';

/** What a table was left with. */
export interface LeftOn {
	live?: boolean;
	call?: boolean;
	at: number;
}

/** Keeps a note that this table was left with Live or a call still on; clears it when neither was. */
export function noteLeft(storage: Pick<Storage, 'setItem' | 'removeItem'> | undefined, table: string, on: { live: boolean; call: boolean }, now = Date.now()) {
	try {
		if (on.live || on.call) storage?.setItem(LEFT_KEY + table, JSON.stringify({ ...(on.live ? { live: true } : {}), ...(on.call ? { call: true } : {}), at: now }));
		else storage?.removeItem(LEFT_KEY + table);
	} catch {
		// Without storage the next visit just says nothing.
	}
}

/** The note kept the last time this table was left, once: it is taken away as it is read. An old one is dropped. */
export function takeLeft(storage: Pick<Storage, 'getItem' | 'removeItem'> | undefined, table: string, now = Date.now()): LeftOn | undefined {
	try {
		const raw = storage?.getItem(LEFT_KEY + table);
		if (!raw) return undefined;
		storage?.removeItem(LEFT_KEY + table);
		const kept = JSON.parse(raw) as Partial<LeftOn> | null;
		if (!kept || typeof kept.at !== 'number' || now - kept.at > LEFT_FOR_MS || now < kept.at - 60_000) return undefined;
		if (!kept.live && !kept.call) return undefined;
		return { ...(kept.live ? { live: true } : {}), ...(kept.call ? { call: true } : {}), at: kept.at };
	} catch {
		return undefined;
	}
}
