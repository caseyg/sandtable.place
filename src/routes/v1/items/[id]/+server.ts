import { apiOptions, apiRead, apiWrite } from '$lib/server/pile/route';
import { itemKey, retrieveItem } from '$lib/server/pile/v1';
import { forgetForApp } from '$lib/server/pile/app-saves';

export const prerender = false;
export const GET = apiRead((backend, grant, { url, params }) => retrieveItem(backend, grant, params.id ?? '', url.searchParams));
/** An app takes back one of its own saves. */
export const DELETE = apiWrite((backend, grant, { params }) => forgetForApp(backend, grant, itemKey(params.id ?? '')));
export const OPTIONS = apiOptions;
