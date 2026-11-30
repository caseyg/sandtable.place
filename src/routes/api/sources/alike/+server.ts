import type { RequestHandler } from './$types';
import { userRequest } from '$lib/server/accounts/session';
import { personBucket } from '$lib/server/sources/person-bucket';
import { sourceBackend, sourceBlock, sourcesFor } from '$lib/server/sources/access';
import type { SourceHit } from '$lib/server/sources/index';
import { LIKE_SEEDS_MAX, LIKE_WORDS_MAX, type LikeSeed } from '$lib/table-feed';

export const prerender = false;

const NDJSON = 'application/x-ndjson';
const PRIVATE = { 'cache-control': 'private, no-store', 'x-robots-tag': 'noindex, nofollow' };

const text = (value: unknown, max: number) => (typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : undefined);

/**
 * What in the site's own copy of Casey's saves is like the things selected on a table, for the
 * signed-in owner only; everyone else gets 401 before the copy is touched. A `POST` because a
 * sticky's words don't fit an address, though it changes nothing but the words read from pictures.
 *
 * Takes `{ seeds: [{ url?, words?, picture? }], limit? }`: a block by its address (and its picture's
 * when it is a picture), a sticky or text box by its words. Answers `{ blocks }`, what is near
 * more of them first. A picture's words are read by a vision model the first time and kept.
 *
 * Asked with `accept: application/x-ndjson`, it answers a line at a time: `{ blocks }` for what has been
 * found so far each time more is (one thing's likes before another's, what looks like a picture before
 * what reads like it), each line the whole list, then the last with `done`.
 */
export const POST: RequestHandler = async ({ request, platform }) => {
	const session = await userRequest(request, platform?.env);
	if (session instanceof Response) return session;
	const sources = sourcesFor(sourceBackend(platform?.env, session.id), { owner: true });
	if (!sources) return Response.json({ blocks: [] }, { headers: PRIVATE });
	const body = (await request.json().catch(() => null)) as { seeds?: unknown; limit?: unknown } | null;
	const seeds: LikeSeed[] = (Array.isArray(body?.seeds) ? body.seeds : [])
		.slice(0, LIKE_SEEDS_MAX)
		.map((seed: Record<string, unknown> | null) => ({ url: text(seed?.url, 2000), words: text(seed?.words, LIKE_WORDS_MAX), picture: text(seed?.picture, 2000) }))
		.filter((seed: LikeSeed) => seed.url || seed.words || seed.picture);
	if (!seeds.length) return Response.json({ blocks: [] }, { headers: PRIVATE });
	const limit = Math.min(Math.max(Number(body?.limit) || 24, 1), 50);
	if (!request.headers.get('accept')?.includes(NDJSON)) {
		const hits = await sources.alike({ seeds, limit }).catch(() => []);
		return Response.json({ blocks: hits.map(sourceBlock) }, { headers: PRIVATE });
	}
	const encoder = new TextEncoder();
	const stream = new ReadableStream<Uint8Array>({
		async start(controller) {
			let done = false;
			const line = (hits: SourceHit[], last = false) => {
				if (done) return;
				done = last;
				controller.enqueue(encoder.encode(`${JSON.stringify({ blocks: hits.map(sourceBlock), ...(last ? { done: true } : {}) })}\n`));
			};
			// Asked again plainly if passing what is found along the way fails: the answer matters more than its parts.
			line(await sources.alike({ seeds, limit }, (hits) => line(hits)).catch(() => sources.alike({ seeds, limit })).catch(() => []), true);
			controller.close();
		}
	});
	return new Response(stream, { headers: { ...PRIVATE, 'content-type': `${NDJSON}; charset=utf-8` } });
};
