import type { RequestHandler } from './$types';
import { userRequest } from '$lib/server/accounts/session';
import { sourceBackend } from '$lib/server/sources/access';
import { listTables, readTable, tablesStore } from '$lib/server/tables';
import { isSourceId } from '$lib/source-links';
import { exportResponse, visibleItems } from '$lib/server/pile/export';

export const prerender = false;

/**
 * Everything kept for the signed-in person, as one download: their account, their links (without
 * the Readwise token), every copied document whole with its text, highlights, the words read in
 * its picture, whether its picture has a file kept and its likeness, and their tables. JSON Lines,
 * one record a line, written as it is read.
 *
 * `?source=arena` keeps to one source (its link and its documents, no tables). `?likeness` adds
 * each likeness vector's numbers, which are most of the file's size.
 *
 * `?format=markdown` (a .zip, a file per save) or `?format=sql` (a SQLite script) give the saves
 * alone, private ones included, in Sandpile's export shapes (`$lib/server/pile/export`).
 */
export const GET: RequestHandler = async ({ request, url, platform }) => {
	const viewer = await userRequest(request, platform?.env);
	if (viewer instanceof Response) return viewer;
	const env = platform?.env;
	const backend = sourceBackend(env, viewer.id);
	const store = tablesStore(env);
	const asked = url.searchParams.get('source');
	const source = asked && isSourceId(asked) ? asked : undefined;
	const numbers = url.searchParams.has('likeness');
	const format = url.searchParams.get('format');
	if (format === 'markdown' || format === 'sql') {
		if (!backend) return new Response('Your saves can’t be reached here.', { status: 503 });
		const response = exportResponse(visibleItems(backend, 'owner', source), format, source ? `sandpile-${source}` : 'sandpile');
		response.headers.delete('access-control-allow-origin');
		return response;
	}
	const encoder = new TextEncoder();
	const body = new ReadableStream<Uint8Array>({
		async start(controller) {
			const line = (record: unknown) => controller.enqueue(encoder.encode(`${JSON.stringify(record)}\n`));
			try {
				if (!source) line({ type: 'account', exported: new Date().toISOString(), user: { id: viewer.id, email: viewer.email, name: viewer.name, handle: viewer.handle, created: viewer.created } });
				if (backend?.overview) {
					const overview = await backend.overview();
					for (const link of overview.links) if (!source || link.source === source) line({ type: 'link', ...link });
				}
				if (backend?.exportPage) {
					let after = 0;
					for (;;) {
						const page = await backend.exportPage(after, { source, numbers });
						for (const document of page.documents) line({ type: 'document', ...document });
						if (page.next === null) break;
						after = page.next;
					}
				}
				if (!source) for (const summary of await listTables(store, viewer.id, { drafts: true })) {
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
	const name = ['sandtable', source, numbers ? 'with-likeness' : '', day].filter(Boolean).join('-');
	return new Response(body, { headers: { 'content-type': 'application/x-ndjson; charset=utf-8', 'content-disposition': `attachment; filename="${name}.jsonl"`, 'cache-control': 'private, no-store' } });
};
