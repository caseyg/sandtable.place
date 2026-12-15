import type { RequestHandler } from './$types';
import { serverMetadata } from '$lib/server/pile/oauth';
import { OAUTH_HEADERS, oauthOptions } from '$lib/server/pile/oauth-http';

export const prerender = false;

/** RFC 8414: where apps and MCP clients find "Sign in with Sandpile". */
export const GET: RequestHandler = ({ url }) => Response.json(serverMetadata(url.origin), { headers: { ...OAUTH_HEADERS, 'cache-control': 'public, max-age=300' } });
export const OPTIONS: RequestHandler = oauthOptions;
