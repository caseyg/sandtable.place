/**
 * The Worker's side of naming untitled tables (`src/lib/table-names.ts` has the rules).
 *
 * When: a table is named once it is left, not while it is being made. The browser says so when
 * its owner leaves a table's page, which names it within a second; but a closed tab or a lost
 * connection never says anything, so every few minutes the Worker also looks for untitled tables,
 * anyone's, that were changed lately and have since sat still, and names those. Older untitled
 * tables are left alone until their owner asks for them (`nameUntitled`).
 */
import { tableAi } from './ai-settings';
import { isUntitled, nameLines, namePrompt, parseName } from '../table-names';
import type { TableSummary } from '../tables';
import { textModel as fastTextModel, type TextModelEnv } from './text-model';
import { listTables, readTable, renameUntitled, tablesStore, type TablesStore } from './tables';

export interface TableNamesEnv extends TextModelEnv {
	DB?: D1Database;
	STATE?: R2Bucket;
}

/** A model's name for these lines; null when its answer isn't a name. Throws when no model answers. */
export type AskName = (lines: string[], signal?: AbortSignal) => Promise<string | null>;

/** The text model as a namer (Workers AI by default), or undefined where no model can answer. */
export function namer(env: TextModelEnv, options: { cooperative?: boolean } = {}): AskName | undefined {
	const found = fastTextModel(env, options);
	if (!found) return undefined;
	return async (lines, signal) => {
		const { system, user } = namePrompt(lines);
		const began = Date.now();
		// The answer is a few words.
		const reply = await found.complete(system, user, { maxTokens: 600, signal: signal ?? AbortSignal.timeout(15_000) });
		const name = parseName(reply.text);
		console.log(JSON.stringify({ event: 'table_name', model: `${found.provider}:${found.model}`, ms: Date.now() - began, lines: lines.length, named: !!name }));
		return name;
	};
}

export type Named = { id: string; name: string };
/** `named`: it has a name now. `kept`: it already had one. `empty`: nothing on it to name it by. `unsure`: the model's answer wasn't a name. */
export type NameOutcome = { state: 'named'; name: string } | { state: 'kept'; name: string } | { state: 'empty' | 'unsure' | 'missing' };

/** Names one table if it is still untitled and has words on it. */
export async function nameTable(store: TablesStore, ask: AskName, id: string, signal?: AbortSignal): Promise<NameOutcome> {
	const table = await readTable(store, id);
	if (!table) return { state: 'missing' };
	if (!isUntitled(table)) return { state: 'kept', name: table.name };
	const lines = nameLines(table.document);
	if (!lines.length) return { state: 'empty' };
	const name = await ask(lines, signal);
	if (!name) return { state: 'unsure' };
	// The table is read again as it is saved, so a name or a canvas saved while the model thought is kept.
	const saved = await renameUntitled(store, id, name);
	return saved ? (saved.name === name ? { state: 'named', name } : { state: 'kept', name: saved.name }) : { state: 'missing' };
}

/* Which untitled tables were looked at and couldn't be named, so they aren't read again until they change. */
const TRIED = 'tables/names-tried.json';
type Tried = Record<string, string>;

async function readTried(bucket: R2Bucket): Promise<Tried> {
	try {
		const value = (await (await bucket.get(TRIED))?.json()) as unknown;
		return value && typeof value === 'object' && !Array.isArray(value) ? (value as Tried) : {};
	} catch {
		return {};
	}
}

/** Names these tables one after another, remembering the ones that can't be named as they are. */
async function nameEach(store: TablesStore, ask: AskName, tables: Pick<TableSummary, 'id' | 'updated'>[]): Promise<{ named: Named[]; failed: number }> {
	const tried = await readTried(store.bucket);
	const named: Named[] = [];
	let failed = 0, changed = false;
	for (const table of tables) {
		try {
			const outcome = await nameTable(store, ask, table.id);
			if (outcome.state === 'named') named.push({ id: table.id, name: outcome.name });
			else if (outcome.state === 'empty' || outcome.state === 'unsure') {
				tried[table.id] = table.updated;
				changed = true;
			}
		} catch (error) {
			// A model that didn't answer is asked again next time.
			failed += 1;
			console.error(JSON.stringify({ event: 'table_name_failed', error: String((error as Error)?.message ?? error).slice(0, 200) }));
		}
	}
	// Entries for tables changed since, or gone, are forgotten after a week.
	const old = Date.now() - 7 * 86_400_000;
	for (const [id, at] of Object.entries(tried)) if (Date.parse(at) < old) { delete tried[id]; changed = true; }
	if (changed) await store.bucket.put(TRIED, JSON.stringify(tried), { httpMetadata: { contentType: 'application/json' } }).catch(() => undefined);
	return { named, failed };
}

/** A table is left once nothing has changed on it for this long. */
export const IDLE_MS = 5 * 60_000;
/** The pass only names tables changed this lately, so the old untitled ones wait to be asked for. */
export const RECENT_MS = 3 * 60 * 60_000;
const PER_PASS = 5;

/** The pass the Worker makes every few minutes: anyone's untitled tables changed lately that have since sat still. */
export async function nameIdleTables(env: TableNamesEnv, now = Date.now(), given?: AskName): Promise<{ skipped?: true; named: number; failed: number }> {
	const store = tablesStore(env);
	const corporate = given ?? namer(env), cooperative = given ?? namer(env, { cooperative: true });
	if (!store || !corporate || !cooperative) return { skipped: true, named: 0, failed: 0 };
	const { results } = await store.db
		.prepare('SELECT id, name, updated FROM tables WHERE updated BETWEEN ? AND ? ORDER BY updated DESC LIMIT 50')
		.bind(new Date(now - RECENT_MS).toISOString(), new Date(now - IDLE_MS).toISOString())
		.all<{ id: string; name: string; updated: string }>();
	const tried = await readTried(store.bucket);
	// Only tables where the owner and everyone who has joined have naming on.
	const untitled = results.filter((table) => isUntitled(table) && tried[table.id] !== table.updated);
	// Each named by the kind of AI its owner chose.
	const due: { coop: typeof untitled; corp: typeof untitled } = { coop: [], corp: [] };
	for (const table of untitled) {
		if (due.coop.length + due.corp.length >= PER_PASS) break;
		const ai = await tableAi(store.db, table.id);
		if (ai.naming) due[ai.cooperative ? 'coop' : 'corp'].push(table);
	}
	if (!due.coop.length && !due.corp.length) return { skipped: true, named: 0, failed: 0 };
	const passes = await Promise.all([nameEach(store, corporate, due.corp), nameEach(store, cooperative, due.coop)]);
	return { named: passes.reduce((sum, one) => sum + one.named.length, 0), failed: passes.reduce((sum, one) => sum + one.failed, 0) };
}

const PER_ASK = 6;

/**
 * Every one of a person's untitled tables, however old, a few at a time. `left` is how many are
 * still to look at; ask again until it is 0.
 */
export async function nameUntitled(store: TablesStore, owner: string, ask: AskName): Promise<{ named: Named[]; left: number }> {
	const all = await listTables(store, owner, { drafts: true });
	const tried = await readTried(store.bucket);
	const candidates = all.filter((table) => isUntitled(table) && tried[table.id] !== table.updated);
	// Only tables where the owner and everyone who has joined have naming on.
	const untitled: typeof candidates = [];
	for (const table of candidates) if ((await tableAi(store.db, table.id)).naming) untitled.push(table);
	const { named, failed } = await nameEach(store, ask, untitled.slice(0, PER_ASK));
	// When the model answered for none of them, stop instead of asking for the same ones forever.
	const stuck = failed > 0 && failed === Math.min(untitled.length, PER_ASK);
	return { named, left: stuck ? 0 : Math.max(0, untitled.length - PER_ASK) + failed };
}
