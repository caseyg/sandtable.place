import type { RequestHandler } from './$types';
import { ASSET_COPY, ASSET_MAX_BYTES, assetHash, assetKey, assetSrc, keepsType, validAssetName } from '$lib/table-assets';
import { PRIVATE, signedInWrite } from '$lib/server/tables-api';

export const prerender = false;

/** A file never changes under its name, which is what it holds. */
const KEPT = { 'cache-control': 'public, max-age=31536000, immutable' };

/**
 * A file set down on a table (`$lib/table-assets`), or with `?w=640` its lighter copy (the whole
 * file where there is none). Anyone may read one: a published table shows them, and a name can't
 * be guessed.
 */
export const GET: RequestHandler = async ({ params, url, platform, request }) => {
	const bucket = platform?.env?.STATE;
	if (!bucket || !validAssetName(params.name)) return new Response('Not found', { status: 404 });
	const copy = url.searchParams.get('w') === String(ASSET_COPY);
	// A video is read a part at a time.
	const range = request.headers.get('range') ? { range: request.headers } : {};
	const object = (copy ? await bucket.get(assetKey(params.name, true)) : null) ?? (await bucket.get(assetKey(params.name), range));
	if (!object) return new Response('Not found', { status: 404 });
	const headers = new Headers(KEPT);
	headers.set('content-type', object.httpMetadata?.contentType ?? 'application/octet-stream');
	headers.set('accept-ranges', 'bytes');
	headers.set('x-content-type-options', 'nosniff');
	// Never run as a page of the site's own, whatever was set down.
	headers.set('content-security-policy', "default-src 'none'; sandbox");
	const part = object.range && 'offset' in object.range && object.range.length !== undefined && object.range.length < object.size ? object.range : null;
	if (part) {
		const start = part.offset ?? 0;
		headers.set('content-range', `bytes ${start}-${start + part.length! - 1}/${object.size}`);
		headers.set('content-length', String(part.length));
		return new Response(object.body, { status: 206, headers });
	}
	headers.set('content-length', String(object.size));
	return new Response(object.body, { headers });
};

/**
 * Keeps a file under the name of what it holds (checked here), or with `?w=640` the lighter copy
 * of one already kept. Anyone signed in: a name is what the file holds, so no one can replace another's.
 */
export const PUT: RequestHandler = async ({ params, url, request, platform }) => {
	const allowed = await signedInWrite(request, platform?.env);
	if (allowed instanceof Response) return allowed;
	const bucket = allowed.store.bucket;
	const refuse = (error: string, status = 400) => Response.json({ error }, { status, headers: PRIVATE });
	if (!validAssetName(params.name)) return refuse('That isn’t a file’s name.');
	const type = (request.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
	if (!keepsType(type)) return refuse('Only pictures and video are kept.', 415);
	if (Number(request.headers.get('content-length') ?? 0) > ASSET_MAX_BYTES) return refuse('That file is too large to keep.', 413);
	const bytes = await request.arrayBuffer();
	if (!bytes.byteLength) return refuse('Nothing was sent.');
	if (bytes.byteLength > ASSET_MAX_BYTES) return refuse('That file is too large to keep.', 413);
	const copy = url.searchParams.get('w') === String(ASSET_COPY);
	if (copy) {
		if (!(await bucket.head(assetKey(params.name)))) return refuse('No such file.', 404);
	} else if ((await assetHash(bytes)) !== params.name) return refuse('The file isn’t what its name says.');
	await bucket.put(assetKey(params.name, copy), bytes, { httpMetadata: { contentType: type } });
	return Response.json({ src: assetSrc(params.name) }, { headers: PRIVATE });
};
