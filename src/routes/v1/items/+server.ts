import { apiOptions, apiRead, apiWrite } from '$lib/server/pile/route';
import { ApiError, listItems } from '$lib/server/pile/v1';
import { FILE_MOST, saveForApp, type AppSaveGiven } from '$lib/server/pile/app-saves';

export const prerender = false;
export const GET = apiRead((backend, grant, { url }) => listItems(backend, grant, url.searchParams));

/**
 * Saves a link, some text or a file into the app's own private collection, and answers what
 * processing found. JSON `{ url | text, title?, tags? }`, or `multipart/form-data` with `file`.
 */
export const POST = apiWrite(async (backend, grant, { request, platform, url }) => {
	const type = request.headers.get('content-type') ?? '';
	let given: AppSaveGiven;
	if (type.startsWith('multipart/form-data')) {
		if (Number(request.headers.get('content-length') ?? 0) > FILE_MOST + 64 * 1024) throw new ApiError(413, 'invalid_request_error', 'file_too_large', 'Files can be up to 10 MB.', 'file');
		const form = await request.formData().catch(() => null);
		const file = form?.get('file');
		const tags = form?.getAll('tags').map(String) ?? [];
		const title = form?.get('title')?.toString();
		if (file && typeof file !== 'string') given = { file: { name: file.name, type: file.type, bytes: new Uint8Array(await file.arrayBuffer()) }, title, tags };
		else if (form?.get('url')) given = { url: String(form.get('url')), title, tags };
		else if (form?.get('text')) given = { text: String(form.get('text')), title, tags };
		else throw new ApiError(400, 'invalid_request_error', 'parameter_missing', 'Send `url`, `text` or a `file`.', 'file');
	} else {
		const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
		if (!body || typeof body !== 'object') throw new ApiError(400, 'invalid_request_error', 'body_invalid', 'Send JSON: `{ "url": … }` or `{ "text": … }`, or a file as multipart/form-data.');
		const extra = { title: typeof body.title === 'string' ? body.title : undefined, tags: Array.isArray(body.tags) ? (body.tags as string[]) : undefined };
		if (typeof body.url === 'string') given = { url: body.url, ...extra };
		else if (typeof body.text === 'string') given = { text: body.text, ...extra };
		else throw new ApiError(400, 'invalid_request_error', 'parameter_missing', 'Send `url` or `text`.', 'url');
	}
	return saveForApp(platform?.env ?? {}, backend, grant, given, url.origin);
}, 201);

export const OPTIONS = apiOptions;
