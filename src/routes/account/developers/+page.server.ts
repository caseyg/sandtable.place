import { redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
import { listTokens } from '$lib/server/pile/tokens';
import { listApps } from '$lib/server/pile/oauth';
import { privateSources } from '$lib/server/pile/consent';
import { sourceBackend } from '$lib/server/sources/access';

export const prerender = false;

/** Sandpile's developer page: the person's tokens and the apps they let in. Theirs alone. */
export const load: PageServerLoad = async ({ locals, platform, url, setHeaders }) => {
	const viewer = locals.viewer;
	if (!viewer) redirect(303, `/signin?return=${encodeURIComponent(url.pathname)}`);
	setHeaders({ 'cache-control': 'private, no-store', 'referrer-policy': 'no-referrer' });
	const db = platform?.env?.DB;
	const [tokens, apps, sources] = await Promise.all([db ? listTokens(db, viewer.id) : [], db ? listApps(db, viewer.id) : [], privateSources(sourceBackend(platform?.env, viewer.id))]);
	return { csrf: viewer.csrf, tokens, apps, privateSources: sources, origin: url.origin };
};
