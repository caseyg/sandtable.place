import type { RequestHandler } from './$types';
import { PRIVATE, userRequest } from '$lib/server/accounts/session';
import { sourceBackend } from '$lib/server/sources/access';
import { setIndexing } from '$lib/server/sources/indexing';
import { aiOf } from '$lib/server/ai-settings';
import { dropHook, makeHook } from '$lib/server/sources/hooks';
import { readwiseTakes } from '$lib/server/sources/plugins/readwise';
import { cleanBookmarkFile } from '$lib/bookmarks';
import { cleanAccount, cleanToken, cleanUrls, isSourceId, NO_FILE, NOT_CONNECTED, sourceInfo, type LinkGiven } from '$lib/source-links';

export const prerender = false;

const fail = (error: string, status = 400) => Response.json({ error }, { status, headers: PRIVATE });

/** The person's links, what each would bring, and the estimate. */
export const GET: RequestHandler = async ({ request, platform }) => {
	const viewer = await userRequest(request, platform?.env);
	if (viewer instanceof Response) return viewer;
	const backend = sourceBackend(platform?.env, viewer.id);
	if (!backend?.overview) return Response.json({ available: false }, { headers: PRIVATE });
	return Response.json({ available: true, ...(await backend.overview()), status: await backend.status() }, { headers: PRIVATE });
};

/**
 * `{ action: 'link', source, account?, urls?, token?, scope? }` links a source or changes what is
 * included (for a source linked by signing in, only what is included: see `connect/[source]`); `{ action: 'unlink', source }` removes it and everything copied from it;
 * `{ action: 'survey', source }` looks again; `{ action: 'confirm', source, accept }` answers a choice
 * reaching back further than a week, which waits for that yes (`link.pending`); `{ action: 'start' }` and `{ action: 'pause' }` start
 * and stop copying.
 */
export const POST: RequestHandler = async ({ request, platform }) => {
	const viewer = await userRequest(request, platform?.env, { write: true });
	if (viewer instanceof Response) return viewer;
	const backend = sourceBackend(platform?.env, viewer.id);
	if (!backend?.link || !backend.unlink || !backend.start || !backend.pause || !backend.survey || !backend.overview) return fail('Sources aren’t set up here.', 503);
	const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
	const action = body?.action;
	try {
		// The copy works with the person's AI choice as their account has it, even if it was deleted and made again since.
		if (action === 'link' || action === 'start') await backend.setAi?.(viewer.id, await aiOf(platform?.env?.DB, viewer.id));
		if (action === 'start') {
			const overview = await backend.start(viewer.id);
			await setIndexing(platform?.env?.DB, viewer.id, true);
			return Response.json(overview, { headers: PRIVATE });
		}
		if (action === 'pause') {
			const overview = await backend.pause(viewer.id);
			await setIndexing(platform?.env?.DB, viewer.id, false);
			return Response.json(overview, { headers: PRIVATE });
		}
		const source = body?.source;
		if (!isSourceId(source)) return fail('No such source.');
		if (action === 'unlink') {
			if (source === 'readwise' && platform?.env?.DB) await dropHook(platform.env.DB, viewer.id, 'readwise');
			return Response.json(await backend.unlink(viewer.id, source), { headers: PRIVATE });
		}
		if (action === 'hook' || action === 'unhook' || action === 'hook-secret') {
			const db = platform?.env?.DB;
			if (source !== 'readwise' || !db || !backend.setHook || !backend.setHookSecret) return fail('Webhooks aren’t set up here.', 503);
			if (action === 'hook-secret') {
				const secret = typeof body?.secret === 'string' ? body.secret.trim() : '';
				if (secret && !/^[\x21-\x7e]{8,200}$/.test(secret)) return fail('That doesn’t look like the secret Readwise shows.');
				return Response.json(await backend.setHookSecret(viewer.id, secret || null), { headers: PRIVATE });
			}
			if (action === 'unhook') {
				await dropHook(db, viewer.id, 'readwise');
				return Response.json(await backend.setHook(viewer.id, null), { headers: PRIVATE });
			}
			return Response.json(await backend.setHook(viewer.id, await makeHook(db, viewer.id, 'readwise')), { headers: PRIVATE });
		}
		if (action === 'survey') {
			await backend.survey(source);
			return Response.json(await backend.overview(), { headers: PRIVATE });
		}
		if (action === 'confirm') {
			if (!backend.confirm) return fail('Sources aren’t set up here.', 503);
			return Response.json(await backend.confirm(viewer.id, source, body?.accept === true), { headers: PRIVATE });
		}
		if (action !== 'link') return fail('Nothing to do.');
		const info = sourceInfo(source)!;
		// Sources linked by signing in take only what to include here: who they are comes from the sign-in.
		const given: LinkGiven = { source, scope: body?.scope, confirm: body?.confirm === true };
		if (info.ask.kind === 'account' && body?.account !== undefined) {
			const account = cleanAccount(source, body.account);
			if (!account) return fail(`That doesn’t look like a ${info.ask.label.toLowerCase()}.`);
			given.account = account;
		}
		if (info.ask.kind === 'urls' && body?.urls !== undefined) {
			const urls = cleanUrls(body.urls);
			if (!urls.length) return fail('Add at least one address.');
			given.urls = urls;
		}
		if (info.ask.kind === 'token' && typeof body?.token === 'string' && body.token.trim()) {
			const token = cleanToken(body.token);
			if (!token) return fail('That doesn’t look like a Readwise access token. Copy it again from readwise.io/access_token.');
			if ((await readwiseTakes(token)) === false) return fail('Readwise didn’t accept that token. Copy it again from readwise.io/access_token: a token made there before may have been replaced.');
			given.token = token;
		}
		if (info.ask.kind === 'file' && body?.bookmarks !== undefined) {
			const file = cleanBookmarkFile(body.bookmarks);
			if (!file) return fail('That file has no bookmarks in it. In Chrome’s Bookmark manager, press ⋮ and choose Export bookmarks, then choose the file it saves.');
			given.bookmarks = file;
		}
		return Response.json(await backend.link(viewer.id, given), { headers: PRIVATE });
	} catch (error) {
		if (String((error as Error)?.message ?? '').includes(NOT_CONNECTED)) return fail(NOT_CONNECTED, 409);
		if (String((error as Error)?.message ?? '').includes(NO_FILE)) return fail(NO_FILE);
		console.error(JSON.stringify({ event: 'source_link_failed', action, message: String((error as Error)?.message ?? error).slice(0, 160) }));
		return fail('That didn’t go through. Try again in a moment.', 500);
	}
};
