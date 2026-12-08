import { routePartykitRequest } from 'partyserver';
import { CURSOR_PARTY } from '../../cursors';
import { CALL_PASSES_HEADER, CALL_QUERY, CALL_ROLE_HEADER, CALL_USER_HEADER, callTable, type CallRole } from '../../call';
import { viewerOf } from '../accounts/session';
import { callPasses, callRole } from '../call';

const notFound = () => new Response('Not found', { status: 404 });

interface RoomEnv {
	CURSORS?: DurableObjectNamespace;
	DB?: D1Database;
	STATE?: Pick<R2Bucket, 'get' | 'put' | 'delete'>;
}

/** The request as the room should see it: saying who is calling only when the Worker says so, whatever the browser sent. */
function withRole(request: Request, role: CallRole | null, passes: string[], user?: string): Request {
	const headers = new Headers(request.headers);
	headers.delete(CALL_ROLE_HEADER);
	headers.delete(CALL_PASSES_HEADER);
	headers.delete(CALL_USER_HEADER);
	if (role) headers.set(CALL_ROLE_HEADER, role);
	if (role && user) headers.set(CALL_USER_HEADER, user);
	if (role && passes.length) headers.set(CALL_PASSES_HEADER, passes.join(','));
	// A fresh request rather than `new Request(request, …)`, which some runtimes let keep the old headers.
	return new Request(request.url, { method: request.method, headers });
}

/**
 * Sends `/parties/cursors/<page>` WebSockets to that page's `CursorRoom`. Only this site's own
 * pages may connect (a browser always sends `Origin` on a WebSocket), and plain HTTP to a room is
 * refused: rooms only speak WebSocket.
 *
 * A connection for a table's call (`?call=1`) is let through only for the owner or a guest with
 * an invitation, and the room is told which in a header set here.
 */
export async function cursorRequest(request: Request, env: RoomEnv, owner: (table: string) => Promise<boolean> = async () => false): Promise<Response> {
	if (!env.CURSORS) return notFound();
	const url = new URL(request.url);
	if (!url.pathname.startsWith(`/parties/${CURSOR_PARTY}/`)) return notFound();
	if (originHost(request.headers.get('Origin')) !== url.host) return new Response('Forbidden', { status: 403 });

	let role: CallRole | null = null;
	let passes: string[] = [];
	let user: string | undefined;
	if (url.searchParams.get(CALL_QUERY) === '1') {
		const table = callTable(roomOf(url.pathname));
		role = await callRole(request, env, table, owner);
		if (!role) return new Response('Forbidden', { status: 403 });
		passes = await callPasses(request, env, table, role);
		// Who they are, for Mutual (`$lib/server/mutual`): everyone on a call is signed in.
		user = (await viewerOf(request, env).catch(() => null))?.id;
	}
	const response = await routePartykitRequest(withRole(request, role, passes, user), env as never, {
		prefix: 'parties',
		onBeforeRequest: () => notFound()
	});
	return response ?? notFound();
}

/** The page a room's address names. */
function roomOf(pathname: string): string {
	try {
		return decodeURIComponent(pathname.split('/')[3] ?? '');
	} catch {
		return '';
	}
}

function originHost(origin: string | null) {
	try {
		return origin ? new URL(origin).host : null;
	} catch {
		return null;
	}
}
