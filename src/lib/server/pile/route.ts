/** One `/v1` read as a SvelteKit handler: check the token, run the read, answer JSON or a Stripe-style error. */
import type { RequestEvent } from '@sveltejs/kit';
import { authorize } from './auth';
import { API_HEADERS, ApiError, apiError, apiJson } from './v1';
import type { SourceBackend } from '../sources/access';
import type { TokenGrant } from './tokens';

export function apiRead(read: (backend: SourceBackend, grant: TokenGrant, event: RequestEvent) => Promise<unknown>) {
	return async (event: RequestEvent) => {
		try {
			const { backend, grant } = await authorize(event.request, event.platform?.env);
			return apiJson(await read(backend, grant, event));
		} catch (error) {
			const answer = apiError(error);
			// RFC 9728: says where to sign in, so an app can ask the person instead of wanting a pasted token.
			if (error instanceof ApiError && error.status === 401) {
				answer.headers.set('www-authenticate', `Bearer error="invalid_token", resource_metadata="${event.url.origin}/.well-known/oauth-protected-resource/v1", scope="read"`);
			}
			return answer;
		}
	};
}

export const apiOptions = () => new Response(null, { status: 204, headers: API_HEADERS });

/** One `/v1` write: like `apiRead`, answered with `status` (201 for something made). */
export function apiWrite(write: (backend: SourceBackend, grant: TokenGrant, event: RequestEvent) => Promise<unknown>, status = 200) {
	const read = apiRead(write);
	return async (event: RequestEvent) => {
		const answer = await read(event);
		return answer.ok && status !== 200 ? new Response(answer.body, { status, headers: answer.headers }) : answer;
	};
}
