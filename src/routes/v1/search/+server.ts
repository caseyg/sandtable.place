import { apiOptions, apiRead } from '$lib/server/pile/route';
import { search } from '$lib/server/pile/v1';

export const prerender = false;
export const GET = apiRead((backend, grant, { url }) => search(backend, grant, url.searchParams));
export const OPTIONS = apiOptions;
