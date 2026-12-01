import type { RequestHandler } from './$types';
import { userRequest } from '$lib/server/accounts/session';
import { personBucket } from '$lib/server/sources/person-bucket';
import { sourceBackend, sourceBlock, sourcesFor } from '$lib/server/sources/access';
import type { SourceHit } from '$lib/server/sources/index';
import { pictureFile, type PictureBucket } from '$lib/server/sources/pictures';
import { isFeedSource, type FeedItem } from '$lib/table-feed';

export const prerender = false;

const PRIVATE = { 'cache-control': 'private, no-store', 'x-robots-tag': 'noindex, nofollow' };

/**
 * The signed-in person's own copy of their linked sources, and nobody else's: the copy is found by
 * their session's user id. Anyone signed out gets 401 before a copy is touched.
 *
 * `GET` answers where each source's sync stands; with `?q=` (and optionally `source`, `limit`)
 * it searches and answers `{ total, hits, blocks }`, the blocks being what a table would hold.
 * With `?since=` (an ISO time; optionally `until`, `offset`) it lists what was saved in that time,
 * newest first, as `{ total, items }` for the tables Add menu's feed. What is like the things
 * selected on a table is asked of `/api/sources/alike`. With `?pictures` it answers how far reading
 * the words in stored pictures has got (`PictureReading`), and with `?pictures=failed` the pictures that
 * couldn't be fetched, counted by why, source, year and host (`PictureFailures`). With `?picture=<address>` it answers the
 * site's own copy of the picture saved from that address, exactly as it was fetched, or 404.
 * With `?progress=<key>,<key>…` (keys from the feed's items, at most 50) it answers how far each has
 * got (`$lib/live-progress`) and its block as it reads now, for what live mode set down on a table.
 *
 * `POST` starts a sync; with a JSON body `{ read: <count> }` it instead has the words read in that
 * many more stored pictures (0 stops), which is never done in bulk unasked. With `{ live: true }`
 * (a table watching for new saves) it asks for a round soon that syncs each source not synced in the
 * last few seconds, and answers at once; what came in is then listed with `?since=`.
 */
const feedItem = (hit: SourceHit): FeedItem | null => (isFeedSource(hit.source) && hit.saved ? { block: sourceBlock(hit), at: hit.saved, source: hit.source, key: hit.key } : null);
const isoTime = (value: string | null) => (value && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : undefined);

export const GET: RequestHandler = async ({ request, url, platform }) => {
	const session = await userRequest(request, platform?.env);
	if (session instanceof Response) return session;
	const backend = sourceBackend(platform?.env, session.id);
	if (!backend) return Response.json({ available: false, sources: [] }, { headers: PRIVATE });
	const query = url.searchParams.get('q');
	const since = isoTime(url.searchParams.get('since'));
	if (since) {
		const sources = sourcesFor(backend, { owner: true })!;
		const limit = Math.min(Math.max(Number(url.searchParams.get('limit')) || 100, 1), 100);
		const offset = Math.max(Number(url.searchParams.get('offset')) || 0, 0);
		const result = await sources.search({ since, until: isoTime(url.searchParams.get('until')), source: url.searchParams.get('source') || undefined, limit, offset });
		return Response.json({ total: result.total, items: result.hits.map(feedItem).filter((item) => item !== null) }, { headers: PRIVATE });
	}
	const progress = url.searchParams.get('progress');
	if (progress !== null) {
		const keys = [...new Set(progress.split(',').map((key) => key.trim()).filter(Boolean))].slice(0, 50);
		// For a few minutes after a deploy the copy still runs the version before, which may not know this question.
		const items = keys.length ? await Promise.resolve(backend.progress?.(keys)).catch(() => null) : [];
		return Response.json(items ? { items } : { updating: true }, { status: items ? 200 : 503, headers: PRIVATE });
	}
	const picture = url.searchParams.get('picture');
	if (picture) {
		const kept = await Promise.resolve(backend.keptPicture?.(picture)).catch(() => null);
		const whole = platform?.env?.STATE;
		const bucket = whole ? (personBucket(whole, session.id) as unknown as PictureBucket) : undefined;
		const file = kept && bucket ? await bucket.get(pictureFile(kept.hash)) : null;
		if (!kept || !file) return new Response(null, { status: 404, headers: PRIVATE });
		// Someone else's file, served from this site's address: shown as a picture and allowed nothing else.
		return new Response(file.body, { headers: {
			'content-type': kept.type.startsWith('image/') ? kept.type : 'application/octet-stream', 'content-length': String(kept.bytes), etag: `"${kept.hash}"`,
			'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox", 'cache-control': 'private, max-age=86400', 'x-robots-tag': 'noindex, nofollow'
		} });
	}
	if (url.searchParams.get('pictures') === 'failed') {
		const failures = await Promise.resolve(backend.pictureFailures?.()).catch(() => null);
		return Response.json(failures ? { available: true, failures } : { available: true, updating: true }, { status: failures ? 200 : 503, headers: PRIVATE });
	}
	if (url.searchParams.has('pictures')) {
		// For a few minutes after a deploy the copy still runs the version before, which may not know this question.
		const pictures = await Promise.resolve(backend.pictures()).catch(() => null);
		return Response.json(pictures ? { available: true, pictures } : { available: true, updating: true }, { status: pictures ? 200 : 503, headers: PRIVATE });
	}
	if (query === null) return Response.json({ available: true, sources: await backend.status() }, { headers: PRIVATE });
	const sources = sourcesFor(backend, { owner: true })!;
	const limit = Math.min(Math.max(Number(url.searchParams.get('limit')) || 24, 1), 60);
	const result = await sources.search({ query: query.slice(0, 200), source: url.searchParams.get('source') || undefined, limit });
	return Response.json({ total: result.total, hits: result.hits, blocks: result.hits.map(sourceBlock) }, { headers: PRIVATE });
};

/** Starts a sync now, wherever this is (a branch preview only syncs when asked). Answers where each source stands. */
export const POST: RequestHandler = async ({ request, platform }) => {
	const session = await userRequest(request, platform?.env, { write: true });
	if (session instanceof Response) return session;
	const backend = sourceBackend(platform?.env, session.id);
	if (!backend) return Response.json({ error: 'The source cache isn’t set up here.' }, { status: 503, headers: PRIVATE });
	const asked = request.headers.get('content-type')?.includes('json') ? ((await request.json().catch(() => null)) as { read?: unknown; live?: unknown } | null) : null;
	if (asked?.live === true) {
		const asking = backend.tick({ live: true }).catch(() => []);
		(platform as { ctx?: ExecutionContext } | undefined)?.ctx?.waitUntil(asking);
		await asking;
		return Response.json({ available: true, live: true }, { headers: PRIVATE });
	}
	if (typeof asked?.read === 'number' && Number.isFinite(asked.read)) {
		const pictures = await backend.readPictures(Math.min(Math.max(Math.floor(asked.read), 0), 100_000)).catch(() => null);
		return Response.json(pictures ? { available: true, pictures } : { available: true, updating: true }, { status: pictures ? 200 : 503, headers: PRIVATE });
	}
	const wait = (platform as { ctx?: ExecutionContext } | undefined)?.ctx;
	const sync = backend.tick({ force: true }).catch(() => []);
	wait?.waitUntil(sync);
	// A first sync takes minutes; this answers once the first round is in, or after a few seconds.
	await Promise.race([sync, new Promise((resolve) => setTimeout(resolve, 5000))]);
	return Response.json({ available: true, sources: await backend.status() }, { headers: PRIVATE });
};
