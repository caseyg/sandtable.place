import type { RequestHandler } from './$types';
import { OAuthError, revokeByToken } from '$lib/server/pile/oauth';
import { formOf, oauthAnswer, oauthOptions, OAUTH_HEADERS } from '$lib/server/pile/oauth-http';

export const prerender = false;

/** RFC 7009: an app signs out by sending back its access or refresh token. */
export const POST: RequestHandler = ({ request, platform }) => oauthAnswer(async () => {
	const db = platform?.env?.DB;
	if (!db) throw new OAuthError('temporarily_unavailable', 'Sandpile isn’t available right now.', 503);
	await revokeByToken(db, (await formOf(request)).get('token'));
	return new Response(null, { status: 200, headers: OAUTH_HEADERS });
});
export const OPTIONS: RequestHandler = oauthOptions;
