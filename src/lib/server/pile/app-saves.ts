/**
 * What apps signed in with Sandpile save for someone (scope `save`): links, text and files, each kept
 * in the app's own private collection among the person's saves (source `apps`, one place per app),
 * processed as any save is, and answered with what processing found.
 *
 * Only the person and the app that saved it can read it back: other apps and tokens see `apps`
 * saves only if the person ticks them, like any private source. Ids start with the app's tag
 * (`appTag`), which is how an app's reads find its own.
 */
import type { SourceDocument } from '../sources/types';
import type { SourceBackend } from '../sources/access';
import { sha256 } from '../social/dpop';
import { ApiError, itemFull, itemId, type ApiItemFull } from './v1';
import { processLink, tagsFor, vectorFor, TryError, type ProcessedItem, type TryEnv } from './try';
import type { TokenGrant } from './tokens';

export const APPS = 'apps';
/** The most text kept from one save. */
const TEXT_MOST = 200_000;
/** The largest file an app may send. */
export const FILE_MOST = 10 * 1024 * 1024;
const TEXT_TYPES = /^(text\/|application\/(json|xml|x-yaml|yaml|markdown|x-markdown))/;

export interface AppSaveEnv extends TryEnv {
	STATE?: R2Bucket;
}

/** What an app sends: a link, some text, or a file, with an optional title and tags. */
export type AppSaveGiven =
	| { url: string; title?: string; tags?: string[] }
	| { text: string; title?: string; tags?: string[] }
	| { file: { name: string; type: string; bytes: Uint8Array }; title?: string; tags?: string[] };

/** What comes back: the save as `/v1/items/:id` gives it, and what processing found. */
export interface AppSaved extends ApiItemFull {
	collection: string;
	processed: {
		words: number;
		screenshot_url: string | null;
		tags: string[];
		embedding: ProcessedItem['embedding'];
		file: { name: string; type: string; bytes: number; read: boolean } | null;
	};
}

const clean = (value: unknown, most: number) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, most) : '');
const cleanTags = (tags: unknown) => (Array.isArray(tags) ? [...new Set(tags.map((tag) => clean(tag, 40).toLowerCase()).filter(Boolean))].slice(0, 20) : []);

/** Whether a grant may save. */
export function mustSave(grant: TokenGrant): asserts grant is TokenGrant & { clientId: string; appTag: string; appName: string } {
	if (!grant.scopes.includes('save') || !grant.clientId || !grant.appTag) {
		throw new ApiError(403, 'permission_error', 'scope_missing', 'This token can’t save. Apps sign in with Sandpile asking for `scope=read save`; personal tokens only read.');
	}
}

/** Makes a save from what an app sent, processing it on the way. */
export async function saveForApp(env: AppSaveEnv, backend: SourceBackend, grant: TokenGrant, given: AppSaveGiven, origin: string): Promise<AppSaved> {
	mustSave(grant);
	if (!backend.keepAppSave) throw new ApiError(503, 'api_error', 'unavailable', 'Saving isn’t available here.');
	const now = new Date().toISOString();
	const tags = cleanTags(given.tags);
	let document: SourceDocument, processed: AppSaved['processed'];

	if ('url' in given) {
		let item: ProcessedItem;
		try { item = await processLink(env, String(given.url), origin); } catch (error) {
			if (error instanceof TryError) throw new ApiError(error.status === 422 ? 422 : 400, 'invalid_request_error', error.code, error.message, 'url');
			throw error;
		}
		document = {
			source: APPS, id: `${grant.appTag}~${(await sha256(item.url)).slice(0, 16).replace(/[^A-Za-z0-9]/g, '')}`, kind: 'link', title: clean(given.title, 300) || item.title, url: item.url,
			text: item.text, summary: item.description ?? undefined, site: item.site ?? undefined, image: item.image ?? undefined, tags: [...new Set([...tags, ...item.tags])].slice(0, 20),
			places: [grant.appName], created: now, updated: now, private: true
		};
		processed = { words: item.words, screenshot_url: item.screenshot_url, tags: item.tags, embedding: item.embedding, file: null };
	} else {
		let text: string, title: string, kind: string, file: AppSaved['processed']['file'] = null;
		if ('text' in given) {
			text = String(given.text ?? '').slice(0, TEXT_MOST);
			if (!text.trim()) throw new ApiError(400, 'invalid_request_error', 'parameter_missing', 'Send `url`, `text` or a file.', 'text');
			title = clean(given.title, 300) || clean(text.split('\n').find((line) => line.trim())?.replace(/^#+\s*/, ''), 120) || 'Note';
			kind = 'text';
		} else {
			const { name, type, bytes } = given.file;
			if (bytes.byteLength > FILE_MOST) throw new ApiError(413, 'invalid_request_error', 'file_too_large', `Files can be up to ${FILE_MOST / 1024 / 1024} MB.`, 'file');
			const readable = TEXT_TYPES.test(type) || /\.(md|markdown|txt|csv|json|html?)$/i.test(name);
			text = readable ? new TextDecoder().decode(bytes).slice(0, TEXT_MOST) : '';
			title = clean(given.title, 300) || clean(name.replace(/\.[a-z0-9]{1,6}$/i, ''), 200) || 'File';
			kind = type.startsWith('image/') ? 'image' : type === 'application/pdf' ? 'pdf' : 'file';
			file = { name: clean(name, 200), type, bytes: bytes.byteLength, read: readable };
		}
		const hash = (await sha256(text || `${file?.name}:${file?.bytes}:${now}`)).slice(0, 16).replace(/[^A-Za-z0-9]/g, '');
		const id = `${grant.appTag}~${hash}`;
		if (file && 'file' in given) await env.STATE?.put(`people/${grant.userId}/apps/${id}`, given.file.bytes, { httpMetadata: { contentType: given.file.type || 'application/octet-stream' } });
		const [found, embedding] = await Promise.all([tagsFor(env, title, text), vectorFor(env, title, text)]);
		document = {
			source: APPS, id, kind, title, url: `${origin}/v1/items/${itemId(`${APPS}:${id}`)}`, text: text || undefined, tags: [...new Set([...tags, ...found])].slice(0, 20),
			places: [grant.appName], created: now, updated: now, private: true
		};
		processed = { words: text ? text.split(/\s+/).filter(Boolean).length : 0, screenshot_url: null, tags: found, embedding, file };
	}

	const key = await backend.keepAppSave(grant.userId, document);
	const kept = await backend.get(key, { owner: true, limit: 20_000 });
	if (!kept) throw new ApiError(500, 'api_error', 'not_kept', 'The save didn’t keep. Try again.');
	return { ...itemFull(kept), collection: grant.appName, processed };
}

/** Takes away one of the app's own saves. Other saves can't be removed this way. */
export async function forgetForApp(backend: SourceBackend, grant: TokenGrant, key: string | null): Promise<{ id: string; object: 'item'; deleted: true }> {
	mustSave(grant);
	const id = key?.startsWith(`${APPS}:${grant.appTag}~`) ? key.slice(APPS.length + 1) : null;
	if (!id || !backend.forgetAppSave || !(await backend.forgetAppSave(grant.userId, id))) throw new ApiError(404, 'not_found_error', 'resource_missing', 'No save of this app by that id.', 'id');
	return { id: itemId(key!), object: 'item', deleted: true };
}
