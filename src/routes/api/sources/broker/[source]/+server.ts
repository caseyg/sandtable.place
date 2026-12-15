import type { RequestHandler } from './$types';
import { PRIVATE } from '$lib/server/accounts/session';
import { ConnectError } from '$lib/server/sources/connect';
import { isBrokerSource, startBroker } from '$lib/server/sources/broker';
import { rateLimited } from '$lib/server/rate-limit';

export const prerender = false;

const page = (message: string, status: number) =>
	new Response(`<!doctype html><meta charset="utf-8"><title>Sign-in</title><p style="font:1rem system-ui;margin:3rem auto;max-width:32rem">${message.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)}</p>`, { status, headers: { ...PRIVATE, 'content-type': 'text/html; charset=utf-8' } });

/**
 * Another copy of Sandpile sends someone here to sign in to Are.na or Raindrop with this copy's app
 * (`broker.ts`). Nobody needs an account here.
 */
export const GET: RequestHandler = async ({ request, platform, params, url }) => {
	if (!isBrokerSource(params.source)) return page('No such source.', 404);
	const limited = await rateLimited(platform?.env?.FETCH_RATE_LIMITER, request, 'broker');
	if (limited) return limited;
	try {
		const next = await startBroker(platform?.env ?? {}, url.origin, params.source, url.searchParams);
		return new Response(null, { status: 303, headers: { ...PRIVATE, location: next, 'referrer-policy': 'no-referrer' } });
	} catch (error) {
		if (error instanceof ConnectError) return page(error.message, 400);
		console.error(JSON.stringify({ event: 'broker_start_failed', source: params.source, message: String((error as Error)?.message ?? error).slice(0, 160) }));
		return page('That couldn’t start. Try again in a moment.', 502);
	}
};
