import { fail, redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { approve, checkAuthorize, deny } from '$lib/server/pile/oauth';
import { privateSources } from '$lib/server/pile/consent';
import { sourceBackend } from '$lib/server/sources/access';
import { sameOrigin } from '$lib/server/form-origin';

export const prerender = false;

const NO_FRAMES = { 'cache-control': 'private, no-store', 'x-frame-options': 'DENY', 'referrer-policy': 'no-referrer' };

/**
 * "Sign in with Sandpile": the consent screen an app sends someone to. A bad app or redirect is
 * shown here and never followed; anything else wrong goes back to the app as an OAuth error.
 */
export const load: PageServerLoad = async ({ url, locals, platform, setHeaders }) => {
	setHeaders(NO_FRAMES);
	const db = platform?.env?.DB;
	if (!db) return { problem: 'Sandpile isn’t available right now. Try again in a moment.' as string, app: null };
	const checked = await checkAuthorize(db, url.searchParams, url.origin);
	if ('show' in checked) return { problem: checked.show, app: null };
	if ('back' in checked) redirect(303, checked.back);
	const viewer = locals.viewer;
	if (!viewer) redirect(303, `/signin?return=${encodeURIComponent(url.pathname + url.search)}`);
	const { client, redirectUri } = checked.ok;
	const to = new URL(redirectUri);
	return {
		problem: null,
		app: { name: client.name, firstParty: !!client.firstParty, home: client.clientUri ?? null, returnsTo: to.protocol === 'https:' || to.protocol === 'http:' ? to.host : `${to.protocol}//`, registered: client.id.startsWith('cli_') },
		person: { name: viewer.name, handle: viewer.handle },
		privateSources: await privateSources(sourceBackend(platform?.env, viewer.id)),
		csrf: viewer.csrf
	};
};

export const actions: Actions = {
	default: async ({ request, url, locals, platform }) => {
		const db = platform?.env?.DB;
		const viewer = locals.viewer;
		if (!db || !viewer) return fail(401, { problem: 'Sign in again, then try once more.' });
		const form = await request.formData();
		if (!sameOrigin(request) || form.get('csrf') !== viewer.csrf) return fail(403, { problem: 'That answer didn’t come from this page. Try again.' });
		const checked = await checkAuthorize(db, url.searchParams, url.origin);
		if ('show' in checked) return fail(400, { problem: checked.show });
		if ('back' in checked) redirect(303, checked.back);
		if (form.get('decision') !== 'allow') redirect(303, deny(checked.ok, url.origin));
		// Only sources shown on this screen, and only when the person ticked the box.
		const shown = (await privateSources(sourceBackend(platform?.env, viewer.id))).map((source) => source.source);
		const sources = form.get('private') === 'yes' ? shown : [];
		redirect(303, await approve(db, checked.ok, viewer.id, sources, url.origin));
	}
};
