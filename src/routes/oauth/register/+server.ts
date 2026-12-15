import type { RequestHandler } from './$types';
import { OAuthError, registerClient } from '$lib/server/pile/oauth';
import { oauthAnswer, oauthJson, oauthOptions } from '$lib/server/pile/oauth-http';
import { rateLimited } from '$lib/server/rate-limit';

export const prerender = false;

/** RFC 7591 dynamic client registration, which MCP clients use to sign in for the first time. */
export const POST: RequestHandler = ({ request, platform }) => oauthAnswer(async () => {
	const db = platform?.env?.DB;
	if (!db) throw new OAuthError('temporarily_unavailable', 'Sandpile isn’t available right now.', 503);
	const slow = await rateLimited(platform?.env?.FETCH_RATE_LIMITER, request, 'oauth-register');
	if (slow) throw new OAuthError('slow_down', 'Too many registrations from here. Try again in a minute.', 429);
	if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') throw new OAuthError('invalid_client_metadata', 'Send the client metadata as JSON.');
	const text = await request.text();
	if (text.length > 16 * 1024) throw new OAuthError('invalid_client_metadata', 'That metadata is too large.');
	let metadata: unknown;
	try { metadata = JSON.parse(text); } catch { throw new OAuthError('invalid_client_metadata', 'That isn’t JSON.'); }
	if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) throw new OAuthError('invalid_client_metadata', 'Send a JSON object.');
	return oauthJson(await registerClient(db, metadata as Record<string, unknown>), 201);
});
export const OPTIONS: RequestHandler = oauthOptions;
