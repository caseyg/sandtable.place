/*
 * Sends what was changed on this device without a connection, from whichever page is open: each
 * table with unsent changes (merged with what changed on Sandtable meanwhile, as a table's own page
 * does) and each table made here. A table whose page is open sends its own (`skip`), so the two never
 * send the same table at once. Also says, for the sync status every page shows, whether Sandtable can
 * be reached and how many tables are still to send.
 *
 * Whether Sandtable can be reached is found by asking it: a phone can say it's online with no way
 * through (Wi-Fi with no internet), and then a request can hang, so each one gives up after a few seconds.
 */

import {
  createTable,
  nameOnLeave,
  saveTable,
  tablesSession,
} from "./tables-client";
import {
  keptTable,
  knownPerson,
  logSync,
  mergeCanvases,
  offlineError,
  sendLocalTable,
  sendToLiveCall,
  sentTable,
  unsentTables,
} from "./offline-tables";
import type { Table } from "./tables";

/** How long a check or a send waits for Sandtable before taking it as unreachable. */
export const REACH_TIMEOUT = 5000;
const RETRY = 30_000;
/** How long sending one table may take before it is given up on until next time. */
const TABLE_TIMEOUT = 30_000;

/** A step that may hang (a request, the device's database), given up on after `ms`. */
function within<T>(ms: number, step: Promise<T>): Promise<T> {
  return Promise.race([
    step,
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error(`no answer in ${ms / 1000}s`)), ms),
    ),
  ]);
}

/** Whether a canvas has anything on it to name the table by. */
const hasThings = (canvas: unknown) =>
  Object.values(
    (canvas as { store?: Record<string, { typeName?: string }> } | null)
      ?.store ?? {},
  ).some((record) => record?.typeName === "shape");

/** The steps sending a table goes through, in words, for the Offline page's outbox. */
export const MADE_STEPS = ["Kept on this device", "Reaching Sandtable", "Making it on Sandtable", "Sent"];
export const CHANGED_STEPS = [
  "Kept on this device",
  "Reaching Sandtable",
  "Getting the latest from Sandtable",
  "Merging with changes made there",
  "Saving to Sandtable",
  "Telling anyone on a call",
  "Sent",
];

/** Where sending one table has got to: `done` steps of `steps` are finished; `failed` says why it stopped. */
export interface SendState {
  steps: string[];
  done: number;
  failed?: string;
}

class OfflineSync {
  /** Whether Sandtable answered the last time it was asked; null before it has been. */
  reachable = $state<boolean | null>(null);
  /** Tables on this device with changes Sandtable hasn't got. */
  unsent = $state(0);
  sending = $state(false);
  /** While sending: how many of how many tables have gone. */
  progress = $state({ done: 0, of: 0 });
  /** Each table's way through sending, by table id, while sending and after (until the next try). */
  tables = $state<Record<string, SendState>>({});
  /** Sent this many a moment ago: shown briefly. */
  sent = $state(0);
  #skip: () => string | null = () => null;
  #timer: ReturnType<typeof setInterval> | undefined;
  #running: Promise<void> | undefined;

  /** Whether to treat Sandtable as out of reach right now, without asking (making a table, opening Add). */
  get offline() {
    return (
      this.reachable === false ||
      (typeof navigator !== "undefined" && navigator.onLine === false)
    );
  }

  #keepers = new Set<() => Promise<void>>();

  /** Something to put on the device before the page is left (a table page's waiting change). Answers the way to stop. */
  keepBeforeLeaving(keep: () => Promise<void>): () => void {
    this.#keepers.add(keep);
    return () => this.#keepers.delete(keep);
  }

  /** Puts what is waiting on the device, for a page about to be left; a second at most. */
  async keepAll(): Promise<void> {
    await Promise.race([
      Promise.allSettled([...this.#keepers].map((keep) => keep())),
      new Promise((resolve) => setTimeout(resolve, 1000)),
    ]);
  }

  /** Starts watching, from the root layout. `skip`: the table whose page is open, which sends its own. */
  watch(skip: () => string | null): () => void {
    this.#skip = skip;
    const go = () => void this.sync();
    const hidden = () => document.visibilityState === "visible" && go();
    addEventListener("online", go);
    addEventListener("offline", () => (this.reachable = false));
    document.addEventListener("visibilitychange", hidden);
    this.#timer = setInterval(() => {
      if (this.reachable === false || this.unsent > 0) go();
    }, RETRY);
    go();
    return () => {
      removeEventListener("online", go);
      document.removeEventListener("visibilitychange", hidden);
      clearInterval(this.#timer);
    };
  }

  /** Counts again (a table page kept or sent a change). */
  async count(): Promise<void> {
    const person = knownPerson();
    this.unsent = person ? (await unsentTables(person.id)).length : 0;
  }

  /** A table page reached Sandtable, or couldn't. */
  saw(reached: boolean) {
    this.reachable = reached;
    void this.count();
  }

  sync(): Promise<void> {
    this.#running ??= this.#sync().finally(() => (this.#running = undefined));
    return this.#running;
  }

  async #sync(): Promise<void> {
    const person = knownPerson();
    const waiting = person
      ? await within(REACH_TIMEOUT, unsentTables(person.id)).catch(() => [])
      : [];
    this.unsent = waiting.length;
    const session = await Promise.race([
      tablesSession(),
      new Promise<null>((resolve) =>
        setTimeout(() => resolve(null), REACH_TIMEOUT),
      ),
    ]);
    if (!session || session.offline) {
      this.reachable = false;
      // Not a failure: each waits for a connection (the Offline page says so).
      for (const copy of waiting) delete this.tables[copy.table];
      return;
    }
    this.reachable = true;
    if (!person || session.user?.id !== person.id || !session.csrf) return;
    const open = this.#skip();
    const sending = waiting.filter((copy) => copy.table !== open);
    if (!sending.length) return;
    this.sending = true;
    this.progress = { done: 0, of: sending.length };
    for (const copy of sending)
      this.tables[copy.table] = {
        steps: copy.local ? MADE_STEPS : CHANGED_STEPS,
        done: 2,
      };
    const step = (table: string, done: number) => {
      const state = this.tables[table];
      if (state) state.done = done;
    };
    let sent = 0;
    try {
      for (const copy of sending) {
        try {
          await within(
            TABLE_TIMEOUT,
            (async () => {
              if (copy.local) {
                step(copy.table, 2);
                const made = await sendLocalTable(
                  person.id,
                  copy.table,
                  (name, document, id) =>
                    createTable(session, name, document, id),
                );
                if (made) {
                  step(copy.table, 4);
                  sent++;
                  // Made untitled: Sandtable names it from what is on it, as it does a table left untitled.
                  if (made.count || hasThings(copy.document))
                    nameOnLeave(session, made);
                }
                return;
              }
              const now = await keptTable(person.id, copy.table);
              if (!now?.unsent) return step(copy.table, CHANGED_STEPS.length);
              const response = await fetch(`/api/tables/${copy.table}`, {
                credentials: "same-origin",
                cache: "no-store",
                signal: AbortSignal.timeout(REACH_TIMEOUT * 2),
              });
              if (!response.ok)
                throw new Error(`Sandtable answered ${response.status}`);
              const { table } = (await response.json()) as { table: Table };
              step(copy.table, 3);
              const merged =
                now.base && now.synced && table.updated !== now.synced
                  ? mergeCanvases(now.base, now.document, table.document)
                  : now.document;
              step(copy.table, 4);
              const saved = await saveTable(session, copy.table, {
                document: merged,
                keep: true,
              });
              await sentTable(
                person.id,
                copy.table,
                now.document,
                saved.updated,
              );
              step(copy.table, 5);
              if (now.base)
                await sendToLiveCall(copy.table, now.base, now.document);
              void logSync({
                from: "page",
                what: "sent",
                table: copy.table,
                detail: `from ${location.pathname}${merged !== now.document ? "; merged with changes made on Sandtable since" : ""} (${saved.updated})`,
              });
              step(copy.table, CHANGED_STEPS.length);
              if (hasThings(merged))
                nameOnLeave(session, { id: copy.table, name: saved.name });
              sent++;
            })(),
          );
          this.progress = { ...this.progress, done: this.progress.done + 1 };
        } catch (error) {
          const state = this.tables[copy.table];
          if (state)
            state.failed = offlineError(error)
              ? "Lost the connection"
              : String((error as Error)?.message ?? error).slice(0, 120);
          void logSync({
            from: "page",
            what: offlineError(error) ? "offline" : "failed",
            table: copy.table,
            detail: `sending from ${location.pathname}: ${String((error as Error)?.message ?? error).slice(0, 200)}`,
          });
          if (offlineError(error)) {
            this.reachable = false;
            break;
          }
        }
      }
    } finally {
      this.sending = false;
    }
    await this.count();
    if (sent) {
      this.sent = sent;
      setTimeout(() => (this.sent = 0), 4000);
    }
  }
}

export const offlineSync = new OfflineSync();
