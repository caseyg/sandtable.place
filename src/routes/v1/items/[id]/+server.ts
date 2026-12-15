import { apiOptions, apiRead } from '$lib/server/pile/route';
import { retrieveItem } from '$lib/server/pile/v1';

export const prerender = false;
export const GET = apiRead((backend, grant, { url, params }) => retrieveItem(backend, grant, params.id ?? '', url.searchParams));
export const OPTIONS = apiOptions;
