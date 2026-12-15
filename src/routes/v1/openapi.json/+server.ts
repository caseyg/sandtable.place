import type { RequestHandler } from './$types';
import { openApi } from '$lib/server/pile/openapi';

export const prerender = false;
/** The API's description, for SDK generators and docs: public, no token needed. */
export const GET: RequestHandler = ({ url }) => Response.json(openApi(url.origin), { headers: { 'access-control-allow-origin': '*', 'cache-control': 'public, max-age=300' } });
