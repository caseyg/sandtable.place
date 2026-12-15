import { fail, redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { approve, checkAuthorize, deny } from '$lib/server/pile/oauth';
import { consentSources } from '$lib/server/pile/consent';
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
		sources: await consentSources(sourceBackend(platform?.env, viewer.id)),
		save: checked.ok.scope.split(' ').includes('save'),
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
		// Only sites shown on this screen, and only the boxes the person ticked.
		const shown = await consentSources(sourceBackend(platform?.env, viewer.id));
		const ticked = (name: string) => new Set(form.getAll(name).map(String));
		const publicTicked = ticked('public'), privateTicked = ticked('private');
		const granted = {
			public: shown.filter((site) => site.publicCount > 0 && publicTicked.has(site.source)).map((site) => site.source),
			private: shown.filter((site) => site.privateCount > 0 && privateTicked.has(site.source)).map((site) => site.source),
			// Only when the app asked for it, and the person left the box ticked.
			save: checked.ok.scope.split(' ').includes('save') && form.get('save') === 'yes'
		};
		if (shown.length && !granted.public.length && !granted.private.length && !granted.save) return fail(400, { problem: 'Tick at least one site, or choose Not now.' });
		redirect(303, await approve(db, checked.ok, viewer.id, granted, url.origin));
	}
};
