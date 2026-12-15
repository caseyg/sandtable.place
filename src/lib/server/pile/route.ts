/** One `/v1` read as a SvelteKit handler: check the token, run the read, answer JSON or a Stripe-style error. */
import type { RequestEvent } from '@sveltejs/kit';
import { authorize } from './auth';
import { API_HEADERS, apiError, apiJson } from './v1';
import type { SourceBackend } from '../sources/access';
import type { TokenGrant } from './tokens';

export function apiRead(read: (backend: SourceBackend, grant: TokenGrant, event: RequestEvent) => Promise<unknown>) {
	return async (event: RequestEvent) => {
		try {
			const { backend, grant } = await authorize(event.request, event.platform?.env);
			return apiJson(await read(backend, grant, event));
		} catch (error) {
			return apiError(error);
		}
	};
}

export const apiOptions = () => new Response(null, { status: 204, headers: API_HEADERS });
