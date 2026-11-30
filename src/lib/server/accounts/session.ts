/**
 * Who is asking. Every route and the Worker's socket handlers go through `viewerOf`; changes also
 * go through `userRequest(..., { write: true })`, which wants the request from this site's own
 * pages and the session's CSRF token in `x-csrf-token`.
 */
import { readCookie, sessionViewer, SESSION_COOKIE, type Viewer } from './store';

export interface AccountsEnv { DB?: D1Database }

export const PRIVATE = { 'cache-control': 'private, no-store' };

export async function viewerOf(request: Request, env: AccountsEnv | undefined): Promise<Viewer | null> {
	if (!env?.DB) return null;
	try {
		return await sessionViewer(env.DB, readCookie(request, SESSION_COOKIE));
	} catch (e) {
		console.error(JSON.stringify({ event: 'session_read_failed', message: e instanceof Error ? e.message : String(e) }));
		return null;
	}
}

/** Whether the request came from this site's own pages (or carries no Origin, as same-origin GETs may not). */
export function sameOrigin(request: Request): boolean {
	const origin = request.headers.get('origin');
	if (!origin) return request.headers.get('sec-fetch-site') !== 'cross-site';
	try { return new URL(origin).host === new URL(request.url).host; } catch { return false; }
}

/** The signed-in person, or the refusal to send. */
export async function userRequest(request: Request, env: AccountsEnv | undefined, options: { write?: boolean; admin?: boolean } = {}): Promise<Viewer | Response> {
	const viewer = await viewerOf(request, env);
	if (!viewer) return Response.json({ error: 'Sign in to do that.' }, { status: 401, headers: PRIVATE });
	if (options.admin && !viewer.admin) return Response.json({ error: 'Only an admin can do that.' }, { status: 403, headers: PRIVATE });
	if (options.write && (!sameOrigin(request) || request.headers.get('x-csrf-token') !== viewer.csrf)) {
		return Response.json({ error: 'That change didn’t come from this site.' }, { status: 403, headers: PRIVATE });
	}
	return viewer;
}

/** The public face of a person: what others on a table or a call see. */
export const publicPerson = (user: Pick<Viewer, 'id' | 'name' | 'handle'>) => ({ id: user.id, name: user.name, handle: user.handle });
