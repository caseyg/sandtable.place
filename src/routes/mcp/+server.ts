import type { RequestHandler } from './$types';
import { authorize } from '$lib/server/pile/auth';
import { MCP_HEADERS, mcpUnauthorized, serveMcp } from '$lib/server/pile/mcp';
import { ApiError } from '$lib/server/pile/v1';

export const prerender = false;

/** Sandpile's MCP server, for agents: "Sign in with Sandpile" (OAuth) or a personal token (`/account/developers`). */
export const POST: RequestHandler = async ({ request, platform, url }) => {
	try {
		const { backend, grant } = await authorize(request, platform?.env);
		return await serveMcp(request, backend, grant, { env: platform?.env ?? {}, origin: url.origin });
	} catch (error) {
		if (error instanceof ApiError && error.status === 401) return mcpUnauthorized(error.message, url.origin);
		return Response.json({ jsonrpc: '2.0', id: null, error: { code: -32603, message: 'Sandpile isn’t available right now.' } }, { status: 503, headers: MCP_HEADERS });
	}
};
export const GET: RequestHandler = () => new Response('Sandpile’s MCP server: POST JSON-RPC here with Authorization: Bearer pile_…', { status: 405, headers: { ...MCP_HEADERS, allow: 'POST, OPTIONS' } });
export const OPTIONS: RequestHandler = () => new Response(null, { status: 204, headers: MCP_HEADERS });
