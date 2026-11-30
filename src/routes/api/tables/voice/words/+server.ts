import type { RequestHandler } from './$types';
import { userRequest } from '$lib/server/accounts/session';
import { personBucket } from '$lib/server/sources/person-bucket';
import { PRIVATE } from '$lib/server/tables-api';
import { changeWords, readWords } from '$lib/server/voice-words';

export const prerender = false;

const refuse = (error: string, status: number) => Response.json({ error }, { status, headers: PRIVATE });

/**
 * A person's voice-note known words (`docs/tables/voice-notes.md`, "Known words"): kept in their
 * own part of the site's storage, so they are the same on every device, and read or changed only
 * by them. Nothing public ever lists them.
 *
 * `GET` answers `{ words }`. `POST { add?, remove? }` changes the list and answers it whole;
 * changes are words to add and take out, not a new list, so two devices don't undo each other.
 */
export const GET: RequestHandler = async ({ request, platform }) => {
	const viewer = await userRequest(request, platform?.env);
	if (viewer instanceof Response) return viewer;
	const bucket = platform?.env?.STATE;
	return Response.json({ words: await readWords(bucket ? personBucket(bucket, viewer.id) : undefined) }, { headers: PRIVATE });
};

export const POST: RequestHandler = async ({ request, platform }) => {
	const viewer = await userRequest(request, platform?.env, { write: true });
	if (viewer instanceof Response) return viewer;
	const bucket = platform?.env?.STATE;
	if (!bucket) return refuse('Known words can’t be saved here.', 503);
	const body = (await request.json().catch(() => null)) as { add?: unknown; remove?: unknown } | null;
	return Response.json({ words: await changeWords(personBucket(bucket, viewer.id), body?.add, body?.remove) }, { headers: PRIVATE });
};
