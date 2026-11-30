import type { RequestHandler } from './$types';
import { PRIVATE, viewerOf } from '$lib/server/accounts/session';

export const prerender = false;

/** Who is signed in here, with the token their changes carry. */
export const GET: RequestHandler = async ({ request, platform }) => {
	const viewer = await viewerOf(request, platform?.env);
	return Response.json(viewer ? { authenticated: true, user: { id: viewer.id, name: viewer.name, handle: viewer.handle, email: viewer.email, admin: viewer.admin }, csrf: viewer.csrf } : { authenticated: false }, { headers: PRIVATE });
};
