/**
 * Follows what live mode set down on a table as its source and this site fill it in
 * (`$lib/live-progress`): asks the person's copy how far each has got, about every second, shows
 * the step on the block, and gives the block its title, picture and words as they arrive. Once a
 * block is done its line says so a moment, then goes. Nothing here is saved with the table.
 */
import type { Block } from './tables';
import type { LiveProgress, LiveStatus } from './live-progress';

/** Milliseconds between asks while anything is being followed. */
export const FILL_EVERY = 1_000;
/** How long "Done" stays on a block. */
export const DONE_FOR = 2_500;
/** Something not done after this long is let go: its line goes, and it stays as it is until the copy fills it in. */
export const FILL_GIVE_UP = 5 * 60_000;

/** What the tracker does to the table: the two calls of `TableApi` it needs. */
export interface FillCanvas {
	setLiveStatus(id: string, status: LiveStatus | null): void;
	fillBlock(id: string, block: Block, was: Block): boolean;
}

export interface LiveFillDeps {
	canvas: () => FillCanvas | undefined;
	fetcher?: typeof fetch;
	now?: () => number;
	/** Timers, so tests can run them by hand. */
	later?: (run: () => void, ms: number) => unknown;
	cancel?: (timer: unknown) => void;
}

interface Followed {
	id: string;
	key: string;
	/** The block as this tracker last set it: one that reads otherwise was changed by someone. */
	block: Block;
	since: number;
	status?: LiveStatus;
}

/** Asks the copy where these keys stand. An empty list on any failure: the next ask tries again. */
export async function askProgress(keys: string[], fetcher: typeof fetch = fetch): Promise<LiveProgress[]> {
	if (!keys.length) return [];
	try {
		const response = await fetcher(`/api/sources?progress=${keys.map(encodeURIComponent).join(',')}`, { credentials: 'same-origin' });
		if (!response.ok) return [];
		const body = (await response.json()) as { items?: LiveProgress[] };
		return Array.isArray(body.items) ? body.items : [];
	} catch {
		return [];
	}
}

export class LiveFill {
	#deps: LiveFillDeps;
	#followed = new Map<string, Followed>();
	#timer: unknown;
	#asking = false;

	constructor(deps: LiveFillDeps) {
		this.#deps = deps;
	}

	#now() {
		return this.#deps.now?.() ?? Date.now();
	}

	/** How many blocks are being followed. */
	get size() {
		return this.#followed.size;
	}

	/** Starts following blocks just set down, each by its id on the table and its key in the copy. */
	follow(placed: { id: string; key?: string; block: Block }[]) {
		const since = this.#now();
		for (const { id, key, block } of placed) {
			if (!key) continue;
			const followed: Followed = { id, key, block, since, status: { stage: 'received', since } };
			this.#followed.set(id, followed);
			this.#deps.canvas()?.setLiveStatus(id, followed.status!);
		}
		this.#soon(0);
	}

	/** Lets everything go and takes every line away: live mode was switched off, or the table left. */
	stop() {
		this.#cancel();
		for (const followed of this.#followed.values()) this.#deps.canvas()?.setLiveStatus(followed.id, null);
		this.#followed.clear();
	}

	#cancel() {
		if (this.#timer !== undefined) (this.#deps.cancel ?? clearTimeout)(this.#timer as ReturnType<typeof setTimeout>);
		this.#timer = undefined;
	}

	#soon(ms: number) {
		this.#cancel();
		if (!this.#followed.size) return;
		this.#timer = (this.#deps.later ?? setTimeout)(() => {
			this.#timer = undefined;
			void this.ask();
		}, ms);
	}

	/** One ask: each block gets its step, and what has arrived for it. */
	async ask() {
		if (this.#asking) return;
		const open = [...this.#followed.values()].filter((followed) => followed.status?.stage !== 'done');
		if (!open.length) return;
		this.#asking = true;
		const answers = await askProgress([...new Set(open.map((followed) => followed.key))], this.#deps.fetcher).finally(() => (this.#asking = false));
		const byKey = new Map(answers.map((answer) => [answer.key, answer]));
		const canvas = this.#deps.canvas();
		const now = this.#now();
		for (const followed of open) {
			if (!this.#followed.has(followed.id)) continue;
			const answer = byKey.get(followed.key);
			if (answer) {
				// The source's words in place of the address it was set down with, while nobody has changed the block.
				if (canvas?.fillBlock(followed.id, answer.block, followed.block)) followed.block = answer.block;
				const done = answer.stage === 'done';
				followed.status = { stage: answer.stage, since: followed.since, ...(done ? { at: now } : {}) };
				canvas?.setLiveStatus(followed.id, followed.status);
				if (done) this.#letGo(followed.id, DONE_FOR);
			}
			if (!answer?.stage || answer.stage !== 'done') {
				if (now - followed.since > FILL_GIVE_UP) this.#letGo(followed.id, 0);
			}
		}
		this.#soon(FILL_EVERY);
	}

	#letGo(id: string, after: number) {
		const go = () => {
			const followed = this.#followed.get(id);
			if (!followed) return;
			this.#followed.delete(id);
			this.#deps.canvas()?.setLiveStatus(id, null);
		};
		if (after <= 0) go();
		else (this.#deps.later ?? setTimeout)(go, after);
	}
}
