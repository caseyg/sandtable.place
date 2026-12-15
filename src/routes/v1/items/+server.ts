import { apiOptions, apiRead } from '$lib/server/pile/route';
import { listItems } from '$lib/server/pile/v1';

export const prerender = false;
export const GET = apiRead((backend, grant, { url }) => listItems(backend, grant, url.searchParams));
export const OPTIONS = apiOptions;
