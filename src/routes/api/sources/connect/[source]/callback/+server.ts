import type { RequestHandler } from './$types';
import { PRIVATE, viewerOf } from '$lib/server/accounts/session';
import { sourceBackend } from '$lib/server/sources/access';
import { ConnectError, finishConnect, isConnectSource } from '$lib/server/sources/connect';
import { finishBroker, isBrokerSource, isBrokerState } from '$lib/server/sources/broker';
import { aiOf } from '$lib/server/ai-settings';

export const prerender = false;

const back = (origin: string, query: Record<string, string>) =>
	new Response(null, { status: 303, headers: { ...PRIVATE, location: `${origin}/account/?${new URLSearchParams(query)}#sources`, 'referrer-policy': 'no-referrer' } });

/**
 * Where a service sends the person back after they sign in. The sign-in has to have been begun by
 * this same signed-in person within ten minutes (`connect.ts`); then the account it proved is linked,
 * and the person is back on their account page to choose what to include.
 */
export const GET: RequestHandler = async ({ request, platform, params, url }) => {
	// A sign-in this copy is doing for another copy (`broker.ts`): nobody here is signed in for it.
	const db = platform?.env?.DB;
	if (db && isBrokerSource(params.source) && (await isBrokerState(db, url.searchParams.get('state')))) {
		try {
			const next = await finishBroker(platform?.env ?? {}, url.origin, params.source, url.searchParams);
			return new Response(null, { status: 303, headers: { ...PRIVATE, location: next, 'referrer-policy': 'no-referrer' } });
		} catch (error) {
			const message = error instanceof ConnectError ? error.message : 'That sign-in didn’t go through. Try again in a moment.';
			return new Response(message, { status: 400, headers: { ...PRIVATE, 'content-type': 'text/plain; charset=utf-8' } });
		}
	}
	const viewer = await viewerOf(request, platform?.env);
	if (!viewer) return back(url.origin, { connect_error: 'Sign in to Sandtable first, then connect again.' });
	if (!isConnectSource(params.source)) return back(url.origin, { connect_error: 'No such source.' });
	const backend = sourceBackend(platform?.env, viewer.id);
	if (!backend?.link) return back(url.origin, { connect_error: 'Sources aren’t set up here.' });
	try {
		const connected = await finishConnect(platform?.env ?? {}, url.origin, viewer.id, params.source, url.searchParams);
		await backend.setAi?.(viewer.id, await aiOf(platform?.env?.DB, viewer.id));
		await backend.link(viewer.id, { source: params.source, account: connected.account, auth: connected.auth, scope: undefined });
		return back(url.origin, { linked: params.source });
	} catch (error) {
		if (error instanceof ConnectError) return back(url.origin, { connect_error: error.message });
		console.error(JSON.stringify({ event: 'connect_finish_failed', source: params.source, message: String((error as Error)?.message ?? error).slice(0, 160) }));
		return back(url.origin, { connect_error: 'That sign-in didn’t go through. Try again in a moment.' });
	}
};
