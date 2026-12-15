import { redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
import { listTokens } from '$lib/server/pile/tokens';
import { privateSources } from '$lib/server/pile/consent';
import { sourceBackend } from '$lib/server/sources/access';

export const prerender = false;

/** Sandpile's developer page: the person's tokens for the API and MCP server. Theirs alone. */
export const load: PageServerLoad = async ({ locals, platform, url, setHeaders }) => {
	const viewer = locals.viewer;
	if (!viewer) redirect(303, `/signin?return=${encodeURIComponent(url.pathname)}`);
	setHeaders({ 'cache-control': 'private, no-store', 'referrer-policy': 'no-referrer' });
	const db = platform?.env?.DB;
	const [tokens, sources] = await Promise.all([db ? listTokens(db, viewer.id) : [], privateSources(sourceBackend(platform?.env, viewer.id))]);
	return { csrf: viewer.csrf, tokens, privateSources: sources, origin: url.origin };
};
