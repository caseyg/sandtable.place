import type { RequestHandler } from './$types';
import { userRequest } from '$lib/server/accounts/session';
import { personBucket } from '$lib/server/sources/person-bucket';
import { sourceBackend } from '$lib/server/sources/access';
import { rawKey } from '$lib/server/sources/sync';
import { isSourceId } from '$lib/source-links';

export const prerender = false;

const PRIVATE = { 'cache-control': 'private, no-store', 'x-robots-tag': 'noindex, nofollow' };
/** The most of a service's own record sent to the page: the rest is in the download. */
const RAW_MOST = 200_000;

/**
 * What is kept for the signed-in person, to look through, and nobody else's: the copy is found by
 * their session's user id.
 *
 * `GET` with `?source=` (optional), `q` (optional words), `offset` and `limit` answers a page,
 * newest first, as `{ total, items }`, each item a search hit with what is kept for it in brief.
 * With `?key=<source:id>` it answers that one document whole, `{ item, raw }`: every field, its whole
 * text, highlights, what was read in its picture, its likeness, and the record as the service sent it.
 */
export const GET: RequestHandler = async ({ request, url, platform }) => {
	const session = await userRequest(request, platform?.env);
	if (session instanceof Response) return session;
	const backend = sourceBackend(platform?.env, session.id);
	if (!backend?.browse || !backend.stored) return Response.json({ available: false, total: 0, items: [] }, { headers: PRIVATE });
	const key = url.searchParams.get('key');
	if (key) {
		const item = await Promise.resolve(backend.stored(key.slice(0, 600))).catch(() => null);
		if (!item) return Response.json({ error: 'Nothing is kept under that.' }, { status: 404, headers: PRIVATE });
		let raw: string | null = null;
		const whole = platform?.env?.STATE;
		if (whole) {
			const file = await personBucket(whole, session.id).get(rawKey(item.source, item.id)).catch(() => null);
			raw = file ? await file.text() : null;
		}
		return Response.json({ item, raw: raw && raw.length > RAW_MOST ? `${raw.slice(0, RAW_MOST)}…` : raw, rawBytes: raw?.length ?? 0 }, { headers: PRIVATE });
	}
	const source = url.searchParams.get('source');
	const limit = Math.min(Math.max(Number(url.searchParams.get('limit')) || 40, 1), 100);
	const offset = Math.max(Number(url.searchParams.get('offset')) || 0, 0);
	const query = url.searchParams.get('q')?.slice(0, 200) || undefined;
	const page = await backend.browse({ source: source && isSourceId(source) ? source : undefined, query, limit, offset });
	return Response.json({ available: true, ...page }, { headers: PRIVATE });
};
