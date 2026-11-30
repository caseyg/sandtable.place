import type { RequestHandler } from './$types';
import { isOwner, PRIVATE } from '$lib/server/tables-api';
import { publicAddress, safePublicImageFetch } from '$lib/server/publishing/public-fetch';

export const prerender = false;

const refuse = (error: string, status: number) => Response.json({ error }, { status, headers: PRIVATE });

/** Many picture hosts refuse a request that names no browser at all. */
const ASKING = { accept: 'image/avif,image/webp,image/jpeg,image/png,image/gif,image/*;q=0.8', 'user-agent': 'Mozilla/5.0 (compatible; ImageFetcher/1.0)' };

/**
 * `?src=<address>` hands the signed-in owner's table page a picture from another site, so a
 * picture of the table can be drawn (`drawTable`): a browser may show another site's picture but
 * not read it back from a canvas unless that site allows it, and few do. Only public https
 * addresses are fetched, only pictures are passed on, and nothing is kept.
 */
export const GET: RequestHandler = async ({ url, request, platform }) => {
	if (!(await isOwner(request, platform?.env))) return refuse('Only the owner can do that.', 403);
	const src = (url.searchParams.get('src') ?? '').slice(0, 2000);
	if (!/^https:\/\//.test(src) || !publicAddress(src)) return refuse('That isn’t a public https address.', 400);
	try {
		const response = await safePublicImageFetch(src, { headers: ASKING, redirect: 'follow' });
		const type = (response.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
		if (!response.ok || !type.startsWith('image/')) {
			await response.body?.cancel();
			return refuse('That address didn’t answer with a picture.', 502);
		}
		// Someone else's file, served from this site's address: shown as a picture and allowed nothing else.
		return new Response(response.body, { headers: { 'content-type': type, 'cache-control': 'private, max-age=600', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; sandbox" } });
	} catch {
		return refuse('That picture couldn’t be fetched.', 502);
	}
};
