/**
 * Who may do what to a table. A table belongs to the person who made it: only they change its
 * settings, publish it, invite people to it, see its history or use their private copy on it.
 * Anyone may look at a published one; a draft is seen by its owner and by holders of a pass.
 */
import { PRIVATE, userRequest, viewerOf } from './accounts/session';
import type { Viewer } from './accounts/store';
import { readTable, tablesStore, type TablesStore } from './tables';
import type { Table } from '../tables';

export { PRIVATE };

type Env = App.Platform['env'];

const unavailable = () => Response.json({ error: 'Tables can’t be saved here.' }, { status: 503, headers: PRIVATE });
const missing = () => Response.json({ error: 'No such table.' }, { status: 404, headers: PRIVATE });

/** A signed-in person changing their own things (making a table, their names, their pictures). */
export async function signedInWrite(request: Request, env: Env): Promise<{ viewer: Viewer; store: TablesStore } | Response> {
	const viewer = await userRequest(request, env, { write: true });
	if (viewer instanceof Response) return viewer;
	const store = tablesStore(env);
	return store ? { viewer, store } : unavailable();
}

/** The owner changing one of their tables. Someone else's table answers as if it weren't there. */
export async function ownerWrite(request: Request, env: Env, id: string): Promise<{ viewer: Viewer; store: TablesStore; table: Table } | Response> {
	const allowed = await signedInWrite(request, env);
	if (allowed instanceof Response) return allowed;
	const table = await readTable(allowed.store, id);
	if (!table || table.owner !== allowed.viewer.id) return missing();
	return { ...allowed, table };
}

/** Whether the person asking owns this table. */
export async function ownsTable(request: Request, env: Env, table: Pick<Table, 'owner'> | null): Promise<boolean> {
	if (!table) return false;
	return (await viewerOf(request, env))?.id === table.owner;
}

/** Whether the person asking owns the table with this id: what calls, cursors and table sync ask before treating someone as its owner. */
export async function ownsTableId(request: Request, env: Env, id: string): Promise<boolean> {
	const viewer = await viewerOf(request, env);
	if (!viewer || !env?.DB) return false;
	const row = await env.DB.prepare('SELECT owner FROM tables WHERE id = ?').bind(id).first<{ owner: string }>();
	return row?.owner === viewer.id;
}

/** The signed-in person, if any, without refusing anyone. */
export const viewerFor = (request: Request, env: Env) => viewerOf(request, env);
