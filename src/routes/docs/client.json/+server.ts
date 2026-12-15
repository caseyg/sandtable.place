import type { RequestHandler } from './$types';
import { docsClient } from '$lib/server/pile/oauth';

export const prerender = false;

/** The docs playground's client metadata: it signs in with Sandpile like any other app. */
export const GET: RequestHandler = ({ url }) => {
	const client = docsClient(url.origin);
	return Response.json({ client_id: client.id, client_name: client.name, client_uri: `${url.origin}/docs/`, redirect_uris: client.redirectUris, grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none', scope: 'read' },
		{ headers: { 'cache-control': 'public, max-age=300', 'access-control-allow-origin': '*' } });
};
