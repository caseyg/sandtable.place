/*
 * Tables kept on this device, so their owner can open and change them without the internet.
 *
 * Each table its owner opens is copied into the browser's own database (IndexedDB) after every
 * change. A change that couldn't reach Sandtable is marked unsent and goes up as soon as the
 * connection is back: when the browser says it's online, when the table is opened again, or when
 * the app comes back to the front. iOS has no background sync, so a change only goes up while
 * Sandtable is open.
 *
 * Also kept: what each table in the list says, for searching it offline (`$lib/table-words`), and who is signed in (name and id, never the session or its CSRF token), so a table opened
 * offline knows it is its owner's. Signing out empties all of it (`forgetDevice`).
 *
 * Copies are kept per person (`<person>:<table>`), so a second account on the same device never
 * opens the first one's copy.
 */

import { newTableId } from './tables';

const DB_NAME = 'sandtable-offline';
const TABLES = 'tables';
/** What happened with saving and the service worker, newest last, for the Offline page (`src/routes/offline-status`). */
const LOG = 'log';
const LOG_KEEP = 200;
/** What each table in the list says, for searching it as you type, also offline (`$lib/table-words`). */
export const WORDS = 'words';
const WHO_KEY = 'sandtable-who';

export interface KeptTable {
	key: string;
	person: string;
	table: string;
	/** The canvas, as the page saves it. */
	document: unknown;
	/** When it was last changed on this device. */
	changed: string;
	/** The table's `updated` from Sandtable when this copy was last in step with it. */
	synced: string | null;
	/** The canvas as it was then: what changes made here are told apart from changes made elsewhere by. */
	base?: unknown;
	/** Changed here and not yet saved to Sandtable. */
	unsent: boolean;
	/** Made on this device without a connection: Sandtable hasn't got it at all yet, and `table` is a `local-` id until it has. */
	local?: boolean;
	/** Its name and whether it is published, as last known here: for opening it offline without its page (`routes/tables/draft`). */
	name?: string;
	published?: boolean;
	/** A table made here that Sandtable has now: the id it was given there. */
	movedTo?: string;
}

/** Who was last signed in on this device: enough to open their own tables offline. */
export interface KnownPerson {
	id: string;
	name: string;
	handle?: string | null;
}

let opening: Promise<IDBDatabase> | undefined;

export function open(): Promise<IDBDatabase> {
	opening ??= new Promise((resolve, reject) => {
		const request = indexedDB.open(DB_NAME, 3);
		request.onupgradeneeded = () => {
			const db = request.result;
			if (!db.objectStoreNames.contains(TABLES)) db.createObjectStore(TABLES, { keyPath: 'key' }).createIndex('person', 'person');
			if (!db.objectStoreNames.contains(LOG)) db.createObjectStore(LOG, { autoIncrement: true });
			if (!db.objectStoreNames.contains(WORDS)) db.createObjectStore(WORDS, { keyPath: 'table' });
		};
		request.onsuccess = () => {
			// A newer build wants to change the database (in another tab): step aside rather than block it.
			request.result.onversionchange = () => {
				request.result.close();
				opening = undefined;
			};
			resolve(request.result);
		};
		request.onerror = () => reject(request.error);
		request.onblocked = () => reject(new Error('blocked'));
	});
	opening.catch(() => (opening = undefined));
	return opening;
}

/**
 * A page being left lets go of the database. iOS keeps a page just left frozen in memory (to go
 * back to it quickly), and a frozen page's open transaction holds every other page's reads and
 * writes of the same store until it is thawed, which may be never: a table that wouldn't open,
 * and sending that never finished.
 */
if (typeof window !== 'undefined') {
	window.addEventListener('pagehide', () => {
		const was = opening;
		opening = undefined;
		void was?.then((db) => db.close()).catch(() => undefined);
	});
}

export function done<T>(request: IDBRequest<T>): Promise<T> {
	return new Promise((resolve, reject) => {
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject(request.error);
	});
}

/** Writes a copy, and answers once it is on the device for good (the transaction committed), not just asked for: a page left straight after would otherwise lose it. */
async function put(copy: KeptTable): Promise<void> {
	const tables = await store('readwrite');
	tables.put(copy);
	await new Promise<void>((resolve, reject) => {
		tables.transaction.oncomplete = () => resolve();
		tables.transaction.onerror = tables.transaction.onabort = () => reject(tables.transaction.error ?? new Error('Not kept on this device.'));
	});
}

async function store(mode: IDBTransactionMode): Promise<IDBObjectStore> {
	return (await open()).transaction(TABLES, mode).objectStore(TABLES);
}

const keyOf = (person: string, table: string) => `${person}:${table}`;

/** The copy of a table on this device, if there is one. Never throws: no copy is the answer then. */
export async function keptTable(person: string, table: string): Promise<KeptTable | null> {
	try {
		return ((await done((await store('readonly')).get(keyOf(person, table)))) as KeptTable | undefined) ?? null;
	} catch {
		return null;
	}
}

/** Keeps the canvas as it is now. `unsent` until Sandtable has it. */
export async function keepTable(person: string, table: string, document: unknown, state: { unsent: boolean; synced?: string | null; name?: string; published?: boolean }): Promise<void> {
	try {
		const before = await keptTable(person, table);
		const inStep = !state.unsent;
		const copy: KeptTable = { ...(before?.local ? { local: true } : {}), name: state.name ?? before?.name, published: state.published ?? before?.published, key: keyOf(person, table), person, table, document, changed: new Date().toISOString(), synced: state.synced !== undefined ? state.synced : (before?.synced ?? null), base: inStep ? document : before?.base, unsent: state.unsent };
		await put(copy);
	} catch {
		/* No database (private browsing, storage full): the table still saves online as before. */
	}
}

/** Sandtable has the copy now: it is no longer unsent. Leaves a copy changed again since alone. */
export async function sentTable(person: string, table: string, document: unknown, updated: string): Promise<void> {
	try {
		const copy = await keptTable(person, table);
		if (!copy) return;
		// A newer change was kept while this one was on its way: it is still to send.
		const unsent = copy.unsent && copy.document !== document && JSON.stringify(copy.document) !== JSON.stringify(document);
		await put({ ...copy, synced: updated, base: document, unsent });
	} catch {
		/* As above. */
	}
}

/**
 * Which canvas a table should open with: the copy on this device when it has changes Sandtable
 * hasn't, or is newer than what the page was given (a page kept for offline use can be older than
 * the last change made on it); Sandtable's otherwise.
 */
export function newerCopy(copy: KeptTable | null, given: { updated?: string } | null | undefined): KeptTable | null {
	if (!copy) return null;
	if (copy.unsent) return copy;
	if (!given?.updated) return null;
	return copy.synced && copy.synced > given.updated ? copy : null;
}

/** Whether this device has a canvas for a table, anyone's: the service worker opens it from there when its page isn't kept. */
export async function deviceHasTable(table: string): Promise<boolean> {
	try {
		return ((await done((await store('readonly')).getAll())) as KeptTable[]).some((copy) => copy.table === table && !copy.movedTo);
	} catch {
		return false;
	}
}

/** Every table kept on this device for this person. */
export async function keptTables(person: string): Promise<KeptTable[]> {
	try {
		return ((await done((await store('readonly')).index('person').getAll(person))) as KeptTable[]).filter((copy) => !copy.movedTo);
	} catch {
		return [];
	}
}

/** The tables on this device with changes Sandtable hasn't got: made here, or changed without a connection. */
export async function unsentTables(person: string): Promise<KeptTable[]> {
	try {
		const all = (await done((await store('readonly')).index('person').getAll(person))) as KeptTable[];
		return all.filter((copy) => copy.unsent && !copy.movedTo);
	} catch {
		return [];
	}
}

/** A table made on this device without a connection has an id of its own until Sandtable gives it one. */
export const LOCAL_PREFIX = 'local-';
export const isLocalTable = (id: string) => id.startsWith(LOCAL_PREFIX);

/**
 * Starts a table on this device: local first, so a new table opens at once, with or without a
 * connection, and reaches Sandtable after (`sendLocalTable`) with the same id. Returns its id.
 */
export async function startLocalTable(person: string, name: string, table = newTableId()): Promise<string> {
	const now = new Date().toISOString();
	const copy: KeptTable = { key: keyOf(person, table), person, table, document: null, changed: now, synced: null, unsent: true, local: true, name };
	await put(copy);
	void logSync({ from: 'page', what: 'made-here', table, detail: 'new table made on this device; goes to Sandtable as soon as it can be reached' });
	return table;
}

/** The tables made on this device that Sandtable hasn't got yet. */
export async function localTables(person: string): Promise<KeptTable[]> {
	try {
		const all = (await done((await store('readonly')).index('person').getAll(person))) as KeptTable[];
		return all.filter((copy) => copy.local);
	} catch {
		return [];
	}
}

/**
 * Gives Sandtable a table made on this device: `create` makes it there, with its name, canvas and id
 * (an older `local-` id gets a new one, and the copy here moves to it, leaving a note under the old).
 * Returns that table, or null when there was no such copy (sent already, from another page).
 */
export async function sendLocalTable<T extends { id: string; updated: string }>(person: string, id: string, create: (name: string, document: unknown, id?: string) => Promise<T>, document?: unknown): Promise<T | null> {
	const copy = await keptTable(person, id);
	if (!copy?.local) return null;
	const doc = document !== undefined ? document : copy.document;
	const table = await create(copy.name ?? 'Untitled table', doc, isLocalTable(id) ? undefined : id);
	// Changed again while it was on its way: still to send, as a change to the table Sandtable has now.
	const latest = await keptTable(person, id);
	const changedSince = !!latest && latest.document !== copy.document && JSON.stringify(latest.document) !== JSON.stringify(doc);
	// Both writes in one transaction made with nothing awaited between them (Safari ends a transaction that waits).
	const tables = await store('readwrite');
	tables.put({ key: keyOf(person, table.id), person, table: table.id, document: changedSince ? latest!.document : doc, changed: latest?.changed ?? copy.changed, synced: table.updated, base: doc, unsent: changedSince } satisfies KeptTable);
	if (table.id !== id) tables.put({ ...copy, document: null, base: undefined, unsent: false, local: false, movedTo: table.id });
	await new Promise<void>((resolve, reject) => {
		tables.transaction.oncomplete = () => resolve();
		tables.transaction.onerror = tables.transaction.onabort = () => reject(tables.transaction.error ?? new Error('The copy on this device couldn’t be updated.'));
	});
	void logSync({ from: 'page', what: 'made-on-sandtable', table: table.id, detail: table.id === id ? 'table made on this device is on Sandtable now' : `table made on this device (${id}) is on Sandtable now` });
	return table;
}

/** Remembers who is signed in, for opening their tables offline. */
export function rememberPerson(person: KnownPerson | null): void {
	try {
		if (person) localStorage.setItem(WHO_KEY, JSON.stringify({ id: person.id, name: person.name, handle: person.handle ?? null }));
		else localStorage.removeItem(WHO_KEY);
	} catch {
		/* No storage. */
	}
}

export function knownPerson(): KnownPerson | null {
	try {
		const kept = JSON.parse(localStorage.getItem(WHO_KEY) ?? 'null') as KnownPerson | null;
		return kept && typeof kept.id === 'string' ? kept : null;
	} catch {
		return null;
	}
}

/** Whether a failed request failed for want of a connection, rather than being refused. */
export function offlineError(error: unknown): boolean {
	return (typeof navigator !== 'undefined' && navigator.onLine === false) || error instanceof TypeError;
}

/**
 * Asks the browser to keep this site's storage rather than clear it when space runs low (and, on
 * Safari, after weeks unused). Asked once the app is installed, where it is usually granted.
 */
export async function keepStorage(): Promise<void> {
	try {
		if (navigator.storage?.persist && !(await navigator.storage.persisted())) await navigator.storage.persist();
	} catch {
		/* Not offered here. */
	}
}

/** Signing out: no table, page or person is left on this device. */
export async function forgetDevice(): Promise<void> {
	rememberPerson(null);
	try {
		(await open()).close();
	} catch {
		/* Never opened. */
	}
	opening = undefined;
	await new Promise<void>((resolve) => {
		const request = indexedDB.deleteDatabase(DB_NAME);
		request.onsuccess = request.onerror = request.onblocked = () => resolve();
	});
	try {
		for (const key of await caches.keys()) if (key.startsWith('sandtable-pages')) await caches.delete(key);
	} catch {
		/* No caches here. */
	}
}

interface Canvas {
	store: Record<string, unknown>;
	schema?: unknown;
}

const isCanvas = (value: unknown): value is Canvas => !!value && typeof value === 'object' && !!(value as Canvas).store && typeof (value as Canvas).store === 'object';
const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);

/**
 * Brings changes made on this device together with changes made elsewhere since (another device, or
 * the Claude connector), one record at a time: a canvas is tldraw's records by id (shapes, arrows,
 * pages). A record changed or removed here since `base` comes from `local`; every other record comes
 * from `remote`, so what was added or changed elsewhere stays. Where both changed the same record,
 * this device's change wins, as a save always has. Without a base, `local` wins whole.
 */
export function mergeCanvases(base: unknown, local: unknown, remote: unknown): unknown {
	if (!isCanvas(local) || !isCanvas(remote) || !isCanvas(base)) return local;
	const store: Record<string, unknown> = {};
	for (const id of new Set([...Object.keys(remote.store), ...Object.keys(local.store), ...Object.keys(base.store)])) {
		const changedHere = !same(base.store[id], local.store[id]);
		const record = changedHere ? local.store[id] : remote.store[id];
		if (record !== undefined) store[id] = record;
	}
	return { ...local, store };
}

/**
 * What was changed on this device since `base`, record by record: the records to put and the ids to
 * delete. Sent into a table's live room when a call is on at it (`sendToLiveCall`).
 */
export function canvasChanges(base: unknown, local: unknown): { puts: unknown[]; deletes: string[] } {
	if (!isCanvas(base) || !isCanvas(local)) return { puts: [], deletes: [] };
	const puts = Object.entries(local.store).filter(([id, record]) => !same(base.store[id], record)).map(([, record]) => record);
	const deletes = Object.keys(base.store).filter((id) => !(id in local.store));
	return { puts, deletes };
}

/**
 * Changes made on this device without a connection, into the table's live room if a call is on at
 * it (hosted from another device): otherwise the hosting page's next save, from the room, would
 * cover them. No room, nothing to do. Never throws.
 */
export async function sendToLiveCall(table: string, base: unknown, local: unknown): Promise<void> {
	const changes = canvasChanges(base, local);
	if (!changes.puts.length && !changes.deletes.length) return;
	try {
		const response = await fetch(`/parties/table-sync/${table}`, { method: 'PATCH', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(changes) });
		if (response.ok) void logSync({ from: 'page', what: 'sent-to-call', table, detail: `${changes.puts.length} changed and ${changes.deletes.length} removed, into the call on at this table` });
	} catch {
		/* Offline again: the save itself went through, and the table's history keeps it. */
	}
}

export interface SyncEvent {
	at: string;
	/** Who wrote it: a table page, or the service worker. */
	from: 'page' | 'worker';
	/** What happened, in a word or two: `kept`, `sent`, `offline`, `failed`, `merged`, `opened-copy`, `served-kept-page`, `served-offline-page`. */
	what: string;
	table?: string;
	detail?: string;
}

/** Notes what happened, for the offline status page. Never throws; keeps the last 200. */
export async function logSync(event: Omit<SyncEvent, 'at'>): Promise<void> {
	try {
		const db = await open();
		const tx = db.transaction(LOG, 'readwrite');
		const log = tx.objectStore(LOG);
		log.add({ at: new Date().toISOString(), ...event });
		const count = await done(log.count());
		if (count > LOG_KEEP) {
			const keys = await done(log.getAllKeys(null, count - LOG_KEEP));
			for (const key of keys) log.delete(key);
		}
	} catch {
		/* No database here. */
	}
}

/** What happened, newest first, for the Offline page. */
export async function syncLog(limit = 60): Promise<SyncEvent[]> {
	try {
		const db = await open();
		const all = (await done(db.transaction(LOG).objectStore(LOG).getAll())) as SyncEvent[];
		return all.slice(-limit).reverse();
	} catch {
		return [];
	}
}
