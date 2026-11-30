/**
 * A table kept in step between the people on a call at it (tldraw sync). The owner's page and
 * each guest's connect to the table's room (`server/tables/sync-room.ts`), which takes every
 * change, settles what order they happened in and passes them on, so everyone can change the
 * table by hand at once.
 *
 * The room keeps nothing. It lives only while the owner's page is connected: that page gives it
 * the table as it stands, and goes on saving the table as it always has, guests' changes
 * included. When the owner leaves, the room closes and guests' canvases stop where they were.
 */

/** Where a table's room is reached: `/parties/table-sync/<table id>`. */
export const SYNC_PREFIX = '/parties/table-sync/';
/** How the Worker tells the room who a connection is; set by the Worker alone. */
export const SYNC_ROLE_HEADER = 'x-table-role';
/** With it for anyone but the owner: which invitations their browser holds, so the owner can take them back (`CALL_PASSES_HEADER`). */
export const SYNC_PASSES_HEADER = 'x-table-passes';
/** Refused with this while the owner's page isn't connected: a guest's page tries again. */
export const SYNC_NO_HOST = 409;

export const syncPath = (table: string) => `${SYNC_PREFIX}${table}`;

/** The table a room's address names, or null. */
export function syncTable(pathname: string): string | null {
	return pathname.startsWith(SYNC_PREFIX) ? (/^([a-z0-9-]{4,40})$/.exec(pathname.slice(SYNC_PREFIX.length))?.[1] ?? null) : null;
}

/** How the canvas stands with the room. `live`: in step. `waiting`: not connected, and trying. */
export type SyncStatus = 'waiting' | 'live';
