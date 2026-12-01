import type { RequestHandler } from './$types';
import { sourceBackend } from '$lib/server/sources/access';
import { hookOwner } from '$lib/server/sources/hooks';

export const prerender = false;

const HEADERS = { 'cache-control': 'no-store', 'x-robots-tag': 'noindex, nofollow' };
/** Far more than any one document Readwise sends, with its text. */
const MOST_BYTES = 2_000_000;

const answer = (status: number, body: Record<string, unknown>) => Response.json(body, { status, headers: HEADERS });

/**
 * Where Readwise's webhook delivers (readwise.io/webhook): a new highlight, a document saved to Reader or moved
 * between its shelves. The address's last part is a secret only its owner was shown on their account page; it is
 * looked up to whose copy the delivery is for (`hooks.ts`), and that copy checks it again, and Readwise's own
 * secret when the person kept one. Readwise's Test Endpoint button posts here before the webhook is made, and is
 * answered 200 so the webhook can be created. An unknown address is 404, whatever is sent.
 */
export const POST: RequestHandler = async ({ request, params, platform }) => {
	const db = platform?.env?.DB;
	const owner = db ? await hookOwner(db, 'readwise', params.token).catch(() => null) : null;
	const backend = owner ? sourceBackend(platform?.env, owner) : null;
	if (!owner || !backend?.hooked) return answer(404, { error: 'No such webhook.' });
	const length = Number(request.headers.get('content-length') ?? 0);
	if (length > MOST_BYTES) return answer(413, { error: 'Too large.' });
	const text = await request.text().catch(() => '');
	if (text.length > MOST_BYTES) return answer(413, { error: 'Too large.' });
	let payload: unknown = null;
	try { payload = text ? JSON.parse(text) : null; } catch { payload = Object.fromEntries(new URLSearchParams(text)); }
	const result = await backend.hooked(params.token, payload).catch((error) => {
		console.error(JSON.stringify({ event: 'source_hook_failed', source: 'readwise', message: String((error as Error)?.message ?? error).slice(0, 160) }));
		return { status: 500 };
	});
	return answer(result.status, result.status === 200 ? { ok: true } : { error: result.status === 401 ? 'Wrong secret.' : result.status === 404 ? 'No such webhook.' : 'Try again.' });
};

/** Opened in a browser, an address says whether it is one: nothing more. */
export const GET: RequestHandler = async ({ params, platform }) => {
	const db = platform?.env?.DB;
	const owner = db ? await hookOwner(db, 'readwise', params.token).catch(() => null) : null;
	return owner ? answer(200, { ok: true, about: 'Sandtable’s address for your Readwise webhook. Readwise posts to it; there is nothing to see here.' }) : answer(404, { error: 'No such webhook.' });
};
