import type { Handle } from '@sveltejs/kit';
import { forbiddenForm } from '$lib/server/form-origin';
import { viewerOf } from '$lib/server/accounts/session';
import { withSecurityHeaders } from '$lib/server/security-headers';

export const handle: Handle = async ({ event, resolve }) => {
	if (forbiddenForm(event.request, event.route.id)) {
		return new Response('Cross-site form submissions are forbidden', { status: 403 });
	}
	// Who is signed in, for pages and layouts: read once, from the session cookie.
	const env = event.platform?.env;
	event.locals.viewer = env ? await viewerOf(event.request, env).catch(() => null) : null;
	const response = await resolve(event);
	// A page that knows who you are is never cached anywhere.
	if (event.locals.viewer && !response.headers.has('cache-control')) response.headers.set('cache-control', 'private, no-store');
	return withSecurityHeaders(event.request, event.route.id, response);
};
