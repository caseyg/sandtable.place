/** HTTP plumbing for the OAuth endpoints: CORS for apps in browsers, no caching, OAuth's error shape. */
import { OAuthError } from './oauth';

export const OAUTH_HEADERS = {
	'access-control-allow-origin': '*',
	'access-control-allow-methods': 'GET, POST, OPTIONS',
	'access-control-allow-headers': 'content-type, authorization, mcp-protocol-version',
	'cache-control': 'no-store',
	pragma: 'no-cache'
};

export const oauthJson = (data: unknown, status = 200) => Response.json(data, { status, headers: OAUTH_HEADERS });

export const oauthOptions = () => new Response(null, { status: 204, headers: OAUTH_HEADERS });

/** Runs an endpoint and turns a thrown `OAuthError` into its JSON answer. */
export async function oauthAnswer(run: () => Promise<Response>): Promise<Response> {
	try {
		return await run();
	} catch (error) {
		if (error instanceof OAuthError) return oauthJson(error.body(), error.status);
		console.error(JSON.stringify({ event: 'oauth_failed', message: error instanceof Error ? error.message : String(error) }));
		return oauthJson({ error: 'server_error', error_description: 'Sandpile couldn’t answer just now.' }, 500);
	}
}

/** A form-encoded body, as the token and revocation endpoints take, capped in size. */
export async function formOf(request: Request): Promise<URLSearchParams> {
	const type = request.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
	const text = await request.text();
	if (text.length > 16 * 1024) throw new OAuthError('invalid_request', 'That request is too large.');
	if (type === 'application/x-www-form-urlencoded') return new URLSearchParams(text);
	if (type === 'application/json') {
		try {
			const data = JSON.parse(text) as Record<string, unknown>;
			return new URLSearchParams(Object.entries(data).filter(([, v]) => typeof v === 'string') as [string, string][]);
		} catch { /* below */ }
	}
	throw new OAuthError('invalid_request', 'Send application/x-www-form-urlencoded.');
}
