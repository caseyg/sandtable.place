/**
 * Who a Sandpile API request is for: the owner of the `Authorization: Bearer pile_…` token.
 *
 * One exception, for the docs' playground: a request from this site's own pages
 * (`Sec-Fetch-Site: same-origin`, which other sites can't forge) with no token is answered for the
 * signed-in person, as a public-only token would be. Other sites can't use it: the session cookie is
 * SameSite=Lax, and the API's CORS answer never allows credentials.
 */
import { viewerOf } from '../accounts/session';
import { sourceBackend, type SourceBackend, type SourcesEnv } from '../sources/access';
import { ApiError } from './v1';
import { bearer, tokenGrant, type TokenGrant } from './tokens';

export interface PileEnv extends SourcesEnv { DB?: D1Database }

/** The token's grant and its owner's store, or the error to answer with. */
export async function authorize(request: Request, env: PileEnv | undefined): Promise<{ grant: TokenGrant; backend: SourceBackend }> {
	const given = bearer(request);
	if (!given && request.headers.get('sec-fetch-site') === 'same-origin') {
		const viewer = await viewerOf(request, env);
		const backend = viewer ? sourceBackend(env, viewer.id) : null;
		if (viewer && backend) return { grant: { tokenId: 'session', userId: viewer.id, scopes: ['read'], privateSources: [] }, backend };
	}
	if (!given) throw new ApiError(401, 'authentication_error', 'token_missing', 'Send your token as `Authorization: Bearer pile_…`. Make one at /account/developers.');
	if (!env?.DB) throw new ApiError(503, 'api_error', 'unavailable', 'The API isn’t available here.');
	const grant = await tokenGrant(env.DB, given);
	if (!grant) throw new ApiError(401, 'authentication_error', 'token_invalid', 'That token isn’t valid. It may have been revoked.');
	const backend = sourceBackend(env, grant.userId);
	if (!backend) throw new ApiError(503, 'api_error', 'unavailable', 'Your saves can’t be reached here.');
	return { grant, backend };
}
