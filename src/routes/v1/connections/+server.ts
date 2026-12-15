import { apiOptions, apiRead } from '$lib/server/pile/route';
import { listConnections } from '$lib/server/pile/v1';

export const prerender = false;
export const GET = apiRead((backend, grant) => listConnections(backend, grant));
export const OPTIONS = apiOptions;
