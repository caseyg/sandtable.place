import type { RequestHandler } from './$types';
import { blueskyClientMetadata } from '$lib/server/sources/connect';

export const prerender = false;

/** Who Sandtable is to Bluesky's sign-in: atproto reads this at the client id. */
export const GET: RequestHandler = async ({ platform, url }) => {
	const bucket = platform?.env?.STATE;
	if (!bucket) return new Response('Not set up.', { status: 503 });
	return Response.json(await blueskyClientMetadata(url.origin, bucket), { headers: { 'cache-control': 'public, max-age=300' } });
};
