import type { RequestHandler } from './$types';
import { PRIVATE, userRequest } from '$lib/server/accounts/session';
import { updateProfile, userByHandle, validHandle } from '$lib/server/accounts/store';

export const prerender = false;

/** `{ name?, handle? }`: what others see of the signed-in person on tables and calls. */
export const POST: RequestHandler = async ({ request, platform }) => {
	const viewer = await userRequest(request, platform?.env, { write: true });
	if (viewer instanceof Response) return viewer;
	const db = platform!.env!.DB!;
	const body = (await request.json().catch(() => null)) as { name?: unknown; handle?: unknown } | null;
	const changes: { name?: string; handle?: string | null } = {};
	if (typeof body?.name === 'string') {
		if (!body.name.trim()) return Response.json({ error: 'A name can’t be empty.' }, { status: 400, headers: PRIVATE });
		changes.name = body.name;
	}
	if (body?.handle !== undefined) {
		const handle = typeof body.handle === 'string' ? body.handle.trim().toLowerCase() : '';
		if (handle && !validHandle(handle)) return Response.json({ error: 'A handle is 2 to 30 letters, numbers or hyphens.' }, { status: 400, headers: PRIVATE });
		const taken = handle ? await userByHandle(db, handle) : null;
		if (taken && taken.id !== viewer.id) return Response.json({ error: 'That handle is taken.' }, { status: 409, headers: PRIVATE });
		changes.handle = handle || null;
	}
	const user = await updateProfile(db, viewer.id, changes);
	return Response.json({ user: user && { id: user.id, name: user.name, handle: user.handle, email: user.email, admin: user.admin } }, { headers: PRIVATE });
};
