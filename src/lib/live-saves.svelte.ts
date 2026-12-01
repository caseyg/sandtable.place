/**
 * Live mode for a table (see `live-saves.ts`): switched on from Recent in the Add menu, it keeps
 * going while the menu is closed and while the tab is in the background (a browser then looks
 * about once a minute, instead of every few seconds), and stops when the table is left. It pauses
 * itself when nothing new has been saved and nobody has used the page for a while (`LIVE_IDLE_MS`),
 * so a table left open doesn't ask the sources every few seconds for ever.
 * Whether new saves are also set down on the table is remembered by this browser; live mode
 * itself is not, so a table never starts watching by itself.
 */
import type { FeedItem } from './table-feed';
import { askLive, lookForFresh, LIVE_ASK_EVERY, LIVE_GRACE, LIVE_LOOK_EVERY } from './live-saves';
import { LIVE_IDLE_MS } from './auto-stop';

const ADD_KEY = 'tables-live-add';

export interface LiveSavesDeps {
	/** The session's token for writes: asking for a sync is one. */
	csrf: () => string;
	/** New saves, oldest first, each time any are found. */
	onfresh: (items: FeedItem[]) => void;
	fetcher?: typeof fetch;
	/** Milliseconds with nothing found and nobody about before live mode pauses itself; for tests and stories. */
	idleAfter?: number;
	now?: () => number;
}

export class LiveSaves {
	/** Watching for new saves. */
	on = $state(false);
	/** New saves are set down on the table as they come in. */
	#add = $state(false);
	/** How many new saves were found since live mode was switched on. */
	found = $state(0);
	/** When live mode last looked, for "checked at". */
	looked = $state<Date>();
	/** When live mode was switched on. */
	since = $state<Date>();
	/** Goes up each time new saves are found: a Recent list showing reads itself again. */
	version = $state(0);
	/** Set when live mode paused itself for want of anything happening; cleared when it is switched on again. */
	paused = $state<Date>();

	#deps: LiveSavesDeps;
	#seen = new Set<string>();
	#timer: ReturnType<typeof setTimeout> | undefined;
	#run = 0;
	/** The last time something happened: switched on, a save found, the page used (`touch`). */
	#active = 0;

	constructor(deps: LiveSavesDeps) {
		this.#deps = deps;
		try {
			this.#add = globalThis.localStorage?.getItem(ADD_KEY) === 'on';
		} catch {
			// Without storage the choice just isn't remembered.
		}
	}

	get add() {
		return this.#add;
	}

	set add(next: boolean) {
		this.#add = next;
		try {
			if (next) localStorage.setItem(ADD_KEY, 'on');
			else localStorage.removeItem(ADD_KEY);
		} catch {
			// As above.
		}
	}

	set(next: boolean) {
		if (next === this.on) return;
		this.on = next;
		clearTimeout(this.#timer);
		const run = ++this.#run;
		if (!next) return;
		this.paused = undefined;
		this.#active = this.#now();
		this.since = new Date();
		this.found = 0;
		this.looked = undefined;
		this.#asked = 0;
		this.#seen.clear();
		void this.#seed(run);
	}

	stop() {
		this.set(false);
	}

	/** Someone is using the page: live mode keeps going. Cheap enough to call on every key and click. */
	touch() {
		this.#active = this.#now();
	}

	#now() {
		return this.#deps.now?.() ?? Date.now();
	}

	/** Nothing found and nobody about for long enough: live mode switches itself off and says so. */
	#idle() {
		return this.#now() - this.#active >= (this.#deps.idleAfter ?? LIVE_IDLE_MS);
	}

	/** Looks now, without waiting for the next cycle: when the tab comes back into view. */
	poke() {
		if (!this.on) return;
		clearTimeout(this.#timer);
		void this.#look(this.#run);
	}

	/** What is in the copy already when live mode starts is seen, not new: only what comes in after is. */
	async #seed(run: number) {
		await lookForFresh(this.since!.getTime() - LIVE_GRACE, this.#seen, this.#deps.fetcher);
		await this.#cycle(run);
	}

	/** When a sync was last asked for. */
	#asked = 0;

	/** Asks for a sync when one is due, then looks a moment later: asks every few seconds, looks every second. */
	async #cycle(run: number) {
		if (run === this.#run && this.#idle()) return void (this.set(false), (this.paused = new Date()));
		if (run !== this.#run) return;
		if (Date.now() - this.#asked >= LIVE_ASK_EVERY - 100) {
			this.#asked = Date.now();
			await askLive(this.#deps.csrf(), this.#deps.fetcher);
		}
		if (run !== this.#run) return;
		this.#timer = setTimeout(() => void this.#look(run), LIVE_LOOK_EVERY);
	}

	async #look(run: number) {
		if (run !== this.#run || !this.since) return;
		const fresh = await lookForFresh(this.since.getTime() - LIVE_GRACE, this.#seen, this.#deps.fetcher);
		if (run !== this.#run) return;
		this.looked = new Date();
		if (fresh.length) {
			this.found += fresh.length;
			this.#active = this.#now();
			this.version++;
			this.#deps.onfresh(fresh);
		}
		void this.#cycle(run);
	}
}
