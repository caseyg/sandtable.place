/**
 * Leaves a call nobody is using (`auto-stop.ts` has the rules): after a few minutes with nobody
 * else on it, or a quarter of an hour with nothing heard from anyone. A minute before, it says it
 * is about to, and staying on starts both clocks again. Leaving ends the microphone, the camera,
 * the connections and any voice notes on the call, and with them anything paid for by the minute.
 *
 * Sound is read from the connections' own counts (WebRTC stats), which keep adding up while the tab
 * is in the background and a browser looks only about once a minute. Where a browser doesn't
 * report them, a call there is never taken for quiet; being alone on it still counts.
 */
import { CALL_ALONE_MS, CALL_LOOK_EVERY, CALL_QUIET_MS, CALL_WARN_MS, heardSound } from './auto-stop';
import type { PeerState } from './call-peer';

export interface CallWatchDeps {
	call: {
		readonly joined: boolean;
		readonly people: readonly { state: PeerState }[];
		audioEnergy(): Promise<number | undefined>;
		leave(): void;
	};
	/** Sound from this computer is being shared onto the call (a lecture in a tab): someone to listen to. */
	sharing?: () => boolean;
	now?: () => number;
	limits?: { alone?: number; quiet?: number; warn?: number };
}

export class CallWatch {
	/** About to leave the call, and why: shown with a button to stay on. */
	warning = $state<'alone' | 'quiet'>();
	/** The call was left by this, and why; cleared when the person is told (`seen`). */
	left = $state<'alone' | 'quiet'>();

	#deps: CallWatchDeps;
	#alone: number | undefined;
	#quiet: number | undefined;
	#energy: { total: number; at: number } | undefined;
	#timer: ReturnType<typeof setInterval> | undefined;
	#looking = false;

	constructor(deps: CallWatchDeps) {
		this.#deps = deps;
	}

	/** Starts looking every few seconds. */
	start(every = CALL_LOOK_EVERY) {
		this.#timer ??= setInterval(() => void this.look(), every);
	}

	stop() {
		clearInterval(this.#timer);
		this.#timer = undefined;
		this.#reset();
	}

	/** Staying on: both clocks start again. */
	stay() {
		const now = this.#now();
		if (this.#alone !== undefined) this.#alone = now;
		if (this.#quiet !== undefined) this.#quiet = now;
		this.warning = undefined;
	}

	/** The person has been told the call was left. */
	seen() {
		this.left = undefined;
	}

	#now() {
		return this.#deps.now?.() ?? Date.now();
	}

	#reset() {
		this.#alone = this.#quiet = undefined;
		this.#energy = undefined;
		this.warning = undefined;
	}

	/** One look: is anybody else on the call, and has anything been heard since the last look. */
	async look() {
		if (this.#looking) return;
		this.#looking = true;
		try {
			await this.#look();
		} finally {
			this.#looking = false;
		}
	}

	async #look() {
		const { call } = this.#deps;
		if (!call.joined) return this.#reset();
		const now = this.#now();
		const sharing = !!this.#deps.sharing?.();
		// Someone whose connection failed for good isn't there to talk to.
		const alone = !sharing && !call.people.some((person) => person.state !== 'failed');
		this.#alone = alone ? (this.#alone ?? now) : undefined;

		const total = sharing ? undefined : await call.audioEnergy().catch(() => undefined);
		if (!call.joined) return this.#reset();
		if (total === undefined) {
			// No count to go by (nobody connected, a shared lecture, a browser that doesn't say): never quiet.
			this.#quiet = undefined;
			this.#energy = undefined;
		} else {
			const before = this.#energy;
			this.#energy = { total, at: now };
			// A count that went down is a connection made anew: someone came or went, which isn't quiet.
			const heard = !before || total < before.total || heardSound(total - before.total, (now - before.at) / 1000);
			this.#quiet = heard ? undefined : (this.#quiet ?? before.at);
		}

		const limits = this.#deps.limits ?? {};
		const aloneFor = this.#alone === undefined ? 0 : now - this.#alone;
		const quietFor = this.#quiet === undefined ? 0 : now - this.#quiet;
		const aloneLimit = limits.alone ?? CALL_ALONE_MS, quietLimit = limits.quiet ?? CALL_QUIET_MS, warn = limits.warn ?? CALL_WARN_MS;
		const why = aloneFor >= aloneLimit ? 'alone' : quietFor >= quietLimit ? 'quiet' : undefined;
		if (why) {
			this.#reset();
			this.left = why;
			call.leave();
			return;
		}
		this.warning = aloneFor >= aloneLimit - warn ? 'alone' : quietFor >= quietLimit - warn ? 'quiet' : undefined;
	}
}
