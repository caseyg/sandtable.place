import type { PageServerLoad } from './$types';
import { openApi } from '$lib/server/pile/openapi';

export const prerender = false;

/** Sandpile's API docs and playground, written from the same OpenAPI description the API serves. Public. */
export const load: PageServerLoad = ({ url, locals }) => ({ spec: openApi(url.origin), signedIn: !!locals.viewer });
