import { syncTable, SYNC_PASSES_HEADER, SYNC_ROLE_HEADER } from '../../table-sync';
import { callPasses, callRole } from '../call';

interface SyncEnv {
	TABLE_SYNC?: DurableObjectNamespace;
	STATE?: Pick<R2Bucket, 'get' | 'put' | 'delete'>;
}

const notFound = () => new Response('Not found', { status: 404 });

/**
 * Sends `/parties/table-sync/<table>` to that table's `TableRoom`: the owner's page giving it the
 * table (`POST`), the owner's changes made offline on another device (`PATCH`), and WebSockets from the owner and from guests invited to a call at the table.
 * Only this site's own pages may ask (a browser sends `Origin` on a WebSocket and on a POST), and
 * the room is told who is asking in a header set here, whatever the browser sent.
 */
export async function tableSyncRequest(request: Request, env: SyncEnv, owner: (table: string) => Promise<boolean> = async () => false): Promise<Response> {
	const url = new URL(request.url);
	const table = syncTable(url.pathname);
	if (!env.TABLE_SYNC || !table) return notFound();
	let origin: string | null = null;
	try { origin = new URL(request.headers.get('Origin') ?? '').host; } catch { /* none sent */ }
	if (origin !== url.host) return new Response('Forbidden', { status: 403 });
	const role = await callRole(request, env, table, owner);
	if (!role) return new Response('Forbidden', { status: 403 });
	const headers = new Headers(request.headers);
	headers.set(SYNC_ROLE_HEADER, role);
	headers.delete(SYNC_PASSES_HEADER);
	const passes = await callPasses(request, env, table, role);
	if (passes.length) headers.set(SYNC_PASSES_HEADER, passes.join(','));
	const room = env.TABLE_SYNC.get(env.TABLE_SYNC.idFromName(table));
	return room.fetch(new Request(request.url, { method: request.method, headers, body: request.method === 'POST' || request.method === 'DELETE' || request.method === 'PATCH' ? request.body : undefined }));
}
