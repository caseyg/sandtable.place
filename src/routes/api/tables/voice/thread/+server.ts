import type { RequestHandler } from './$types';
import { CHAT_ID } from '$lib/chat';
import { chatViewer } from '$lib/server/chat/identity';
import { newThreadId, threadStub } from '$lib/server/chat/threads';
import { ProtocolError } from '$lib/server/publishing/auth';
import { editorSession, validateEditorSubmission } from '$lib/server/publishing/syndication-editor';
import { PRIVATE } from '$lib/server/tables-api';
import { validId } from '$lib/tables';

export const prerender = false;

const refuse = (error: string, status: number) => Response.json({ error }, { status, headers: PRIVATE });

/**
 * A voice note kept as a chat (`src/lib/voice-thread.ts`): the table page sends each passage as it
 * settles, `{ table, name?, thread?, turns, end? }`, and is told the thread's id, which it sends
 * back with the next ones. The first passages of a voice note make its thread. Only the signed-in
 * owner's browser may write here.
 */
export const POST: RequestHandler = async ({ request, platform, url }) => {
	const env = (platform?.env ?? {}) as NonNullable<App.Platform['env']>;
	const session = await editorSession(request, env).catch(() => null);
	try {
		await validateEditorSubmission(request, session, request.headers.get('x-csrf-token'));
	} catch (cause) {
		if (cause instanceof ProtocolError) return refuse('Only the owner can do that.', cause.status);
		throw cause;
	}
	const viewer = await chatViewer(request, env).catch(() => null);
	if (!viewer?.owner) return refuse('Only the owner can do that.', 401);
	const body = (await request.json().catch(() => null)) as { table?: unknown; name?: unknown; thread?: unknown; turns?: unknown; end?: unknown } | null;
	if (!validId(body?.table)) return refuse('Say which table the voice note is on.', 400);
	const id = typeof body?.thread === 'string' && CHAT_ID.test(body.thread) ? body.thread : newThreadId();
	const stub = threadStub(env, id);
	if (!stub) return refuse('Chat isn’t available here.', 503);
	const name = typeof body?.name === 'string' ? body.name.replace(/\s+/g, ' ').trim().slice(0, 120) : undefined;
	const result = await stub.voice(id, url.origin + '/', viewer, { id: body.table, ...(name ? { name } : {}) }, body?.turns, body?.end === true);
	if ('error' in result) return refuse(result.error, 400);
	return Response.json({ id }, { headers: PRIVATE });
};
