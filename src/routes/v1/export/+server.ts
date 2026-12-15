import type { RequestEvent } from '@sveltejs/kit';
import { authorize } from '$lib/server/pile/auth';
import { exportResponse, formatOf, visibleItems } from '$lib/server/pile/export';
import { apiOptions } from '$lib/server/pile/route';
import { ApiError, apiError } from '$lib/server/pile/v1';

export const prerender = false;

/** Everything the token may see, as JSON Lines, a .zip of Markdown, or a SQLite script (`$lib/server/pile/export`). */
export async function GET(event: RequestEvent) {
	try {
		const format = formatOf(event.url.searchParams);
		const source = event.url.searchParams.get('source') ?? undefined;
		if (source !== undefined && !/^[a-z]{2,20}$/.test(source)) throw new ApiError(400, 'invalid_request_error', 'parameter_invalid', '`source` must be a source id, like `bluesky`.', 'source');
		const { backend, grant } = await authorize(event.request, event.platform?.env);
		return exportResponse(visibleItems(backend, grant, source), format, source ? `sandpile-${source}` : 'sandpile');
	} catch (error) {
		const answer = apiError(error);
		if (error instanceof ApiError && error.status === 401) answer.headers.set('www-authenticate', `Bearer error="invalid_token", resource_metadata="${event.url.origin}/.well-known/oauth-protected-resource/v1", scope="read"`);
		return answer;
	}
}
export const OPTIONS = apiOptions;
