import { redirect } from '@sveltejs/kit';
import { passkeysFor } from '$lib/server/accounts/store';
import { aiSettings } from '$lib/server/ai-settings';
import { cooperativeReady } from '$lib/server/text-model';
import { CONNECT_SOURCES, connectAvailable } from '$lib/server/sources/connect';
import type { PageServerLoad } from './$types';

export const prerender = false;

export const load: PageServerLoad = async ({ locals, platform, url, setHeaders }) => {
	const viewer = locals.viewer;
	if (!viewer) redirect(303, `/signin?return=${encodeURIComponent(url.pathname)}`);
	setHeaders({ 'cache-control': 'private, no-store', 'referrer-policy': 'no-referrer' });
	const passkeys = platform?.env?.DB ? (await passkeysFor(platform.env.DB, viewer.id)).map(({ id, name, created }) => ({ id, name, created })) : [];
	return {
		user: { id: viewer.id, email: viewer.email, name: viewer.name, handle: viewer.handle, admin: viewer.admin, created: viewer.created },
		csrf: viewer.csrf,
		passkeys,
		welcome: url.searchParams.has('welcome'),
		ai: { ...(await aiSettings(platform?.env?.DB, viewer.id)), cooperativeReady: cooperativeReady(platform?.env) },
		// Which sources can be linked by signing in here (their app is set up), and how the last sign-in went.
		connect: Object.fromEntries(CONNECT_SOURCES.map((source) => [source, connectAvailable(platform?.env, source)])) as Record<string, boolean>,
		connected: url.searchParams.get('linked'),
		connectError: url.searchParams.get('connect_error')?.slice(0, 200) ?? null
	};
};
