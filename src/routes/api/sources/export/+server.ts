import type { RequestHandler } from './$types';
import { userRequest } from '$lib/server/accounts/session';
import { sourceBackend } from '$lib/server/sources/access';
import { listTables, readTable, tablesStore } from '$lib/server/tables';

export const prerender = false;

/**
 * Everything kept for the signed-in person, as one download: their account, their links (without
 * the Readwise token), every copied document whole with its text, highlights and the words read in
 * its picture, and their tables. JSON Lines, one record a line, written as it is read.
 */
export const GET: RequestHandler = async ({ request, platform }) => {
	const viewer = await userRequest(request, platform?.env);
	if (viewer instanceof Response) return viewer;
	const env = platform?.env;
	const backend = sourceBackend(env, viewer.id);
	const store = tablesStore(env);
	const encoder = new TextEncoder();
	const body = new ReadableStream<Uint8Array>({
		async start(controller) {
			const line = (record: unknown) => controller.enqueue(encoder.encode(`${JSON.stringify(record)}\n`));
			try {
				line({ type: 'account', exported: new Date().toISOString(), user: { id: viewer.id, email: viewer.email, name: viewer.name, handle: viewer.handle, created: viewer.created } });
				if (backend?.overview) {
					const overview = await backend.overview();
					for (const link of overview.links) line({ type: 'link', ...link });
				}
				if (backend?.exportPage) {
					let after = 0;
					for (;;) {
						const page = await backend.exportPage(after);
						for (const document of page.documents) line({ type: 'document', ...document });
						if (page.next === null) break;
						after = page.next;
					}
				}
				for (const summary of await listTables(store, viewer.id, { drafts: true })) {
					const table = await readTable(store, summary.id);
					if (table) line({ type: 'table', ...table });
				}
			} catch (error) {
				line({ type: 'error', message: 'The download stopped early. Try again.' });
				console.error(JSON.stringify({ event: 'export_failed', message: String((error as Error)?.message ?? error).slice(0, 160) }));
			}
			controller.close();
		}
	});
	const day = new Date().toISOString().slice(0, 10);
	return new Response(body, { headers: { 'content-type': 'application/x-ndjson; charset=utf-8', 'content-disposition': `attachment; filename="sandtable-${day}.jsonl"`, 'cache-control': 'private, no-store' } });
};
