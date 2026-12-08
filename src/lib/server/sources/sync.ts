import type { SourceLink } from '../../source-links';
/**
 * Runs the plugins: a few bounded steps at a time, so a first sync of thousands of documents is
 * spread over many short runs and a later one is a request or two. Between steps everything a
 * plugin needs is in the index's `state` table, so a run that is cut off loses one step at most.
 *
 * Each document is kept twice: whole, as the service sent it, in the private bucket under
 * `private/sources/<source>/<id>.json` (only the Worker can read it; nothing serves it), and
 * normalized in the index for search.
 */
import type { SourceIndex } from './index';
import { SourceBusy, type SourcePlugin, type SyncContext, type SyncProgress, type SyncState } from './types';

/** The least of an R2 bucket this needs. */
export interface RawStore { put(key: string, value: string, options?: { httpMetadata?: { contentType?: string } }): Promise<unknown> }

export interface SyncDeps {
	index: SourceIndex;
	context: SyncContext;
	/** Where whole records are kept; without it only the index is filled. */
	raw?: RawStore;
	/** Milliseconds one run may take for one source. */
	budgetMs?: number;
	/** Steps one run may take for one source. */
	maxSteps?: number;
	/** Minutes between passes of one source. */
	everyMinutes?: number;
}

export interface SyncReport {
	source: string;
	steps: number;
	added: number;
	changed: number;
	removed: number;
	/** The pass under way is finished (or none was due). */
	done: boolean;
	/** Seconds the service asked the sync to wait. */
	busy?: number;
	failed?: boolean;
	skipped?: 'not-configured' | 'not-due';
	/** Whole records that could not be kept in private storage this run (the index still has them). */
	rawFailed?: number;
}

interface Kept extends SyncState {
	/** ISO time the pass under way started. */
	started?: string;
	/** ISO time the last pass finished. */
	finished?: string;
	/** Failed steps in a row. */
	failures?: number;
	/** How far the pass under way has got. */
	progress?: SyncProgress;
	/** Tries at the step under way that never came back: a run that dies part way leaves this above zero. */
	tries?: number;
	/** The service asked the sync to wait until this ISO time. */
	waiting?: string;
}

export const rawKey = (source: string, id: string) => `private/sources/${source}/${id.replace(/[^\w.:-]+/g, '_').replace(/\.{2,}/g, '_')}.json`;
export const syncKey = (source: string) => `sync:${source}`;

async function keepRaw(store: RawStore, items: { key: string; raw: unknown }[]): Promise<void> {
	// A few at a time: a step holds up to a hundred records.
	for (let start = 0; start < items.length; start += 10) {
		await Promise.all(items.slice(start, start + 10).map(({ key, raw }) => store.put(key, JSON.stringify(raw), { httpMetadata: { contentType: 'application/json' } })));
	}
}

/** One source, as far as the budget allows. Never throws: what went wrong is in the report, and never the service's words. */
export async function syncSource(plugin: SourcePlugin, deps: SyncDeps): Promise<SyncReport> {
	const { index, context } = deps;
	const report: SyncReport = { source: plugin.id, steps: 0, added: 0, changed: 0, removed: 0, done: true };
	if (!plugin.configured(context.link)) return { ...report, skipped: 'not-configured' };
	const kept = index.state<Kept>(syncKey(plugin.id)) ?? {};
	const now = context.now();
	if (!kept.cursor && kept.finished && now.getTime() - Date.parse(kept.finished) < (deps.everyMinutes ?? 15) * 60_000) return { ...report, skipped: 'not-due' };
	// Asked to wait: don't ask again until the wait is over, however often the others are synced.
	const wait = kept.waiting ? Math.ceil((Date.parse(kept.waiting) - Date.now()) / 1000) : 0;
	if (wait > 0) return { ...report, done: false, busy: wait };
	const state: Kept = { ...kept, started: kept.cursor ? kept.started ?? now.toISOString() : now.toISOString() };
	if (!kept.cursor) delete state.cursor;
	const until = Date.now() + (deps.budgetMs ?? 20_000);
	report.done = false;
	/** A pass that keeps failing at the same place is given up, to start again when next due. */
	const failed = () => {
		report.failed = true;
		state.failures = (state.failures ?? 0) + 1;
		if (state.failures >= 5) { delete state.cursor; delete state.progress; state.finished = now.toISOString(); state.failures = 0; report.done = true; }
	};
	while (report.steps < (deps.maxSteps ?? 4) && Date.now() < until) {
		let step;
		// Written down before the step, so a run that dies in it (out of memory, out of time) is seen by the next one.
		const tries = state.tries ?? 0;
		if (tries >= 4) { state.tries = 0; failed(); break; }
		state.tries = tries + 1;
		index.setState(syncKey(plugin.id), state);
		try {
			step = await plugin.sync(context, { cursor: state.cursor, since: state.since, full: state.full, ...(tries > 0 ? { cautious: true, tries } : {}) });
			delete state.waiting;
		} catch (error) {
			state.tries = 0;
			if (error instanceof SourceBusy) { report.busy = error.retryAfter; state.waiting = new Date(Date.now() + error.retryAfter * 1000).toISOString(); }
			else failed();
			break;
		}
		try {
			const stamp = context.now().toISOString();
			const counts = index.upsert(step.documents.map(({ document, keepPlaces }) => ({ ...document, keepPlaces })), stamp);
			report.added += counts.added;
			report.changed += counts.changed;
			if (step.highlights?.length) index.upsertHighlights(step.highlights, plugin.id);
			if (step.removedHighlights?.length) index.removeHighlights(plugin.id, step.removedHighlights);
			for (const place of step.places ?? []) index.setPlace(plugin.id, place.place, place.ids);
			if (step.removed?.length) report.removed += index.remove(plugin.id, step.removed).length;
		} catch {
			// The index refused something in this page: counted like a failed request.
			failed();
			break;
		}
		report.steps++;
		state.failures = 0;
		state.tries = 0;
		if (step.done) {
			if (step.complete) { report.removed += index.removeUnseen(plugin.id, state.started!).length; state.full = state.started; }
			state.since = state.started;
			state.finished = context.now().toISOString();
			delete state.cursor;
			delete state.started;
			delete state.progress;
			report.done = true;
		} else {
			state.cursor = step.cursor;
			if (step.progress) state.progress = step.progress;
		}
		// Before the whole records are stored, so a run that is cut off carries on from the next page.
		index.setState(syncKey(plugin.id), state);
		if (deps.raw) {
			const whole = [
				...step.documents.filter((record) => record.raw !== undefined).map((record) => ({ key: rawKey(plugin.id, record.document.id), raw: record.raw })),
				...(step.highlights ?? []).filter((highlight) => highlight.raw !== undefined).map((highlight) => ({ key: rawKey(plugin.id, `highlights/${highlight.id}`), raw: highlight.raw }))
			];
			// The index is what search needs: a storage hiccup must not hold the pass at this page.
			await keepRaw(deps.raw, whole).catch(() => { report.rawFailed = (report.rawFailed ?? 0) + whole.length; });
		}
		if (step.done) break;
	}
	if (report.failed || report.busy) index.setState(syncKey(plugin.id), state);
	return report;
}

export interface PageText { text: string; links?: string[]; image?: string }

/** How many thin links' pages are fetched at once: their parsing still goes one at a time (`./page`). */
export const PAGES_AT_ONCE = 6;
/** How many thin links a round reads, when not told. */
export const PAGES_A_ROUND = 12;

/**
 * Reads the pages of links that came with few words of their own (a Raindrop bookmark, an Are.na
 * link block) and keeps their text. Each is tried once; a page that can't be read stays thin.
 */
export async function fillThin(index: SourceIndex, read: (url: string, isPublic: boolean) => Promise<PageText | null>, limit = PAGES_A_ROUND, keys?: string[], atOnce = PAGES_AT_ONCE): Promise<{ read: number; filled: number }> {
	const thin = index.thin(limit, keys);
	// Every one is marked as tried before any is read: a page big enough to take the Worker down is then never asked for twice.
	for (const { key } of thin) index.fill(key, null);
	let filled = 0, next = 0;
	const worker = async () => {
		while (next < thin.length) {
			const { key, url, private: hidden } = thin[next++];
			const page = await read(url, !hidden).catch(() => null);
			if (page?.text) { index.fill(key, page); filled++; }
		}
	};
	await Promise.all(Array.from({ length: Math.min(Math.max(atOnce, 1), thin.length) }, worker));
	return { read: thin.length, filled };
}

/** A pass's progress as a fraction of the whole pass, with the part under way named. */
export function progressOf(progress: SyncProgress): { label: string; fraction: number; done?: number; total?: number } {
	const within = progress.total ? Math.min((progress.done ?? 0) / progress.total, 1) : 0;
	const fraction = Math.min(Math.max((progress.part + within) / Math.max(progress.parts, 1), 0), 1);
	return { label: progress.label, fraction: Math.round(fraction * 1000) / 1000, ...(progress.done !== undefined ? { done: progress.done } : {}), ...(progress.total !== undefined ? { total: progress.total } : {}) };
}

/** Where each source's sync stands, for the owner's settings. */
export function syncStatus(index: SourceIndex, plugins: SourcePlugin[], links: Partial<Record<string, SourceLink>>) {
	const stats = new Map(index.stats().map((entry) => [entry.source, entry]));
	return plugins.map((plugin) => {
		const kept = index.state<Kept>(syncKey(plugin.id)) ?? {};
		const entry = stats.get(plugin.id);
		const waiting = kept.waiting && Date.parse(kept.waiting) > Date.now() ? kept.waiting : undefined;
		return {
			...(kept.cursor && kept.progress ? { progress: progressOf(kept.progress) } : {}), ...(waiting ? { waiting } : {}), embedded: entry?.embedded ?? 0,
			source: plugin.id, name: plugin.name, icon: plugin.icon, linked: !!links[plugin.id], configured: plugin.configured(links[plugin.id]), documents: entry?.documents ?? 0, private: entry?.private ?? 0, highlights: entry?.highlights ?? 0,
			withText: entry?.withText ?? 0, ...(entry?.newest ? { newest: entry.newest } : {}), ...(kept.finished ? { synced: kept.finished } : {}), syncing: !!kept.cursor || !!waiting, everything: !!kept.since
		};
	});
}
