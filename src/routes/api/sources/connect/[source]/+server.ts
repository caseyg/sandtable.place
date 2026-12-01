import type { RequestHandler } from './$types';
import { PRIVATE, userRequest } from '$lib/server/accounts/session';
import { ConnectError, isConnectSource, startConnect } from '$lib/server/sources/connect';
import { sourceBackend } from '$lib/server/sources/access';

export const prerender = false;

/**
 * `{ input?, scope? }` begins signing in to a source and answers `{ url }`, where the page sends the
 * person next. A POST from this site's own page with the session's CSRF token, so no other site can
 * start one. `input` is a Bluesky handle or a Mastodon server; `scope` is what to include once it is
 * linked (how far back, mostly), kept in the person's copy until the sign-in comes back.
 */
export const POST: RequestHandler = async ({ request, platform, params, url }) => {
	const viewer = await userRequest(request, platform?.env, { write: true });
	if (viewer instanceof Response) return viewer;
	if (!isConnectSource(params.source)) return Response.json({ error: 'No such source.' }, { status: 404, headers: PRIVATE });
	const body = (await request.json().catch(() => null)) as { input?: unknown; scope?: unknown } | null;
	const input = typeof body?.input === 'string' ? body.input.slice(0, 300) : '';
	try {
		const next = await startConnect(platform?.env ?? {}, url.origin, viewer.id, params.source, input);
		if (body?.scope !== undefined) await sourceBackend(platform?.env, viewer.id)?.choose?.(viewer.id, params.source, body.scope);
		return Response.json({ url: next }, { headers: PRIVATE });
	} catch (error) {
		if (error instanceof ConnectError) return Response.json({ error: error.message }, { status: 400, headers: PRIVATE });
		console.error(JSON.stringify({ event: 'connect_start_failed', source: params.source, message: String((error as Error)?.message ?? error).slice(0, 160) }));
		return Response.json({ error: 'That couldn’t be reached. Check what you typed, or try again in a moment.' }, { status: 502, headers: PRIVATE });
	}
};
