/**
 * Who else is on this page, shared between the layout's live cursors (`CursorPresence`, which
 * holds the connection to the page's room) and whatever on the page wants to know: a table shows
 * the others what it sees and follows what they see (`tables/canvas/follow.ts`).
 *
 * Only ever written in the browser, so nothing here is shared between visitors on the server.
 */
import type { Cursor, CursorView, TablePoint } from './cursors';

class Here {
	/** This page's own connection, while it has one. */
	self = $state('');
	/** Everyone else on the page, by connection. */
	cursors = $state<Record<string, Cursor>>({});
	/** What this page sees of its table, for the others; null anywhere else. */
	view = $state.raw<CursorView | null>(null);
	/** Whose view this page is following. */
	following = $state('');
	/** Follows someone's view, or stops when it is already theirs; set by a page that can. */
	follow = $state.raw<((id: string) => void) | null>(null);
	/**
	 * On a table: where a point in the window falls on the canvas, in tldraw's page space, or null
	 * when it is off the canvas. Set by the table's page; while it is, cursors are sent this way
	 * and drawn by the canvas itself, not the page's cursor layer.
	 */
	toTable = $state.raw<((x: number, y: number) => TablePoint | null) | null>(null);
}

export const here = new Here();

/** One of the others whose view can be followed, as the controls show them. */
export interface Followable {
	id: string;
	color: string;
	following: boolean;
}

/** The others who have said what they see, in a steady order. */
export function followable(cursors: Record<string, Cursor>, following: string): Followable[] {
	return Object.entries(cursors).filter(([, cursor]) => cursor.view).sort(([a], [b]) => (a < b ? -1 : 1)).map(([id, cursor]) => ({ id, color: cursor.color, following: id === following }));
}

/**
 * Whether to stop following because the person followed has started following this page: two
 * views following each other would only drift. Whoever was following first gives way, so
 * `mutual` is whether they were already following this page when it began following them.
 */
export function yields(leader: Cursor | undefined, self: string, mutual: boolean): boolean {
	return !mutual && !!self && leader?.view?.following === self;
}
