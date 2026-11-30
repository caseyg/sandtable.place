import type { RequestHandler } from './$types';
import { PRIVATE, userRequest } from '$lib/server/accounts/session';
import { createInvite, deleteInvite, listInvites, listUsers, setSetting, siteSettings } from '$lib/server/accounts/store';

export const prerender = false;

/**
 * For admins: invites, who has joined, and whether anyone may sign up. People's sources, copies
 * and drafts are not here and can't be reached from here: an admin sees only names, emails and
 * when they joined.
 */
export const GET: RequestHandler = async ({ request, platform, url }) => {
	const viewer = await userRequest(request, platform?.env, { admin: true });
	if (viewer instanceof Response) return viewer;
	const db = platform!.env!.DB!;
	const [invites, users, settings] = await Promise.all([listInvites(db), listUsers(db), siteSettings(db)]);
	return Response.json({
		settings,
		invites: invites.map((invite) => ({ ...invite, url: `${url.origin}/signin?invite=${invite.code}` })),
		users: users.map((user) => ({ id: user.id, name: user.name, handle: user.handle, email: user.email, admin: user.admin, created: user.created }))
	}, { headers: PRIVATE });
};

/** `{ action: 'invite', note?, uses?, days? }`, `{ action: 'revoke', code }`, `{ action: 'open', value }`. */
export const POST: RequestHandler = async ({ request, platform, url }) => {
	const viewer = await userRequest(request, platform?.env, { write: true, admin: true });
	if (viewer instanceof Response) return viewer;
	const db = platform!.env!.DB!;
	const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
	if (body?.action === 'invite') {
		const uses = body.uses === null ? null : Math.min(Math.max(Number(body.uses) || 1, 1), 1000);
		const days = Number(body.days) > 0 ? Math.min(Number(body.days), 365) : null;
		const invite = await createInvite(db, viewer.id, { note: typeof body.note === 'string' ? body.note : '', uses, days });
		return Response.json({ invite: { ...invite, url: `${url.origin}/signin?invite=${invite.code}` } }, { headers: PRIVATE });
	}
	if (body?.action === 'revoke' && typeof body.code === 'string') {
		await deleteInvite(db, body.code);
		return Response.json({ revoked: true }, { headers: PRIVATE });
	}
	if (body?.action === 'open' && typeof body.value === 'boolean') {
		await setSetting(db, 'open_signup', String(body.value));
		return Response.json({ settings: await siteSettings(db) }, { headers: PRIVATE });
	}
	return Response.json({ error: 'Nothing to do.' }, { status: 400, headers: PRIVATE });
};
