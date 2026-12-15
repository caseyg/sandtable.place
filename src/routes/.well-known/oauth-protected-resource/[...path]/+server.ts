import type { RequestHandler } from './$types';
import { resourceMetadata } from '$lib/server/pile/oauth';
import { OAUTH_HEADERS, oauthOptions } from '$lib/server/pile/oauth-http';

export const prerender = false;

/**
 * RFC 9728: an MCP client that was refused at `/mcp` reads this to learn that Sandpile itself
 * signs people in. Asked for with no path, it is about `/mcp`.
 */
export const GET: RequestHandler = ({ params, url }) => {
	const path = params.path ? `/${params.path}` : '/mcp';
	if (path !== '/mcp' && path !== '/v1') return new Response('Not found', { status: 404 });
	return Response.json(resourceMetadata(url.origin, path), { headers: { ...OAUTH_HEADERS, 'cache-control': 'public, max-age=300' } });
};
export const OPTIONS: RequestHandler = oauthOptions;
