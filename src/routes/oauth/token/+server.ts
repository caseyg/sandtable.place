import type { RequestHandler } from './$types';
import { OAuthError, exchangeCode, refresh } from '$lib/server/pile/oauth';
import { formOf, oauthAnswer, oauthJson, oauthOptions } from '$lib/server/pile/oauth-http';

export const prerender = false;

/** Codes and refresh tokens in, access tokens out. Public clients only, so no client secret. */
export const POST: RequestHandler = ({ request, platform }) => oauthAnswer(async () => {
	const db = platform?.env?.DB;
	if (!db) throw new OAuthError('temporarily_unavailable', 'Sandpile isn’t available right now.', 503);
	const form = await formOf(request);
	const grant = form.get('grant_type');
	if (grant === 'authorization_code') {
		return oauthJson(await exchangeCode(db, { code: form.get('code'), code_verifier: form.get('code_verifier'), client_id: form.get('client_id'), redirect_uri: form.get('redirect_uri') }));
	}
	if (grant === 'refresh_token') return oauthJson(await refresh(db, { refresh_token: form.get('refresh_token'), client_id: form.get('client_id') }));
	throw new OAuthError('unsupported_grant_type', 'grant_type is authorization_code or refresh_token.');
});
export const OPTIONS: RequestHandler = oauthOptions;
