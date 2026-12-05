/**
 * Browser bookmarks: the bookmarks file a person exports from Chrome (or Firefox, or Safari) and
 * chooses on their account page. The page reads the file and sends only the bookmarks
 * (`$lib/bookmarks`, `packBookmarks`); the copy keeps them apart from the link (`file`), and a
 * pass turns them into saves, a few hundred at a time. Nothing is fetched from the browser or
 * anywhere else to list them, so a pass is quick; thin bookmarks have their pages read afterwards,
 * as other links are.
 *
 * Every pass lists the whole file, so a newer file takes away the bookmarks it no longer has.
 */
import { inScope } from '../../../source-links';
import type { BookmarkFile } from '../../../bookmarks';
import { host } from './http';
import type { SourceDocument, SourcePlugin, SourceSurvey, SyncContext, SyncStep } from '../types';

export const BOOKMARKS = 'bookmarks';
/** Bookmarks made into saves in one step. */
const STEP = 500;

const fileOf = (context: SyncContext): BookmarkFile | null => {
	const file = context.file as BookmarkFile | undefined;
	return file && Array.isArray(file.items) && Array.isArray(file.folders) ? file : null;
};

/** One bookmark as a save: its folder path (`Bookmarks bar / Reading`) is its place. */
export function bookmarkDocument(file: BookmarkFile, [url, title, folder, added]: BookmarkFile['items'][number]): SourceDocument {
	const place = folder >= 0 ? file.folders[folder] : undefined;
	const created = added ? new Date(added * 1000).toISOString() : undefined;
	return {
		source: BOOKMARKS, id: url, kind: 'link', title, url, site: host(url), tags: [],
		places: place ? [place] : [], ...(created ? { created } : {}), private: true
	};
}

export const bookmarks: SourcePlugin = {
	id: BOOKMARKS,
	name: 'Browser bookmarks',
	icon: '🔖',
	configured: (link) => !!link?.items,
	// Nothing changes between files: live mode needn't look often.
	liveEverySeconds: 300,
	async survey(context): Promise<SourceSurvey> {
		const file = fileOf(context);
		if (!file) return { items: 0, pictures: 0, problem: 'Choose your bookmarks file again.' };
		const counts = new Map<number, number>();
		let earliest: number | undefined;
		for (const [, , folder, added] of file.items) {
			counts.set(folder, (counts.get(folder) ?? 0) + 1);
			if (added && (!earliest || added < earliest)) earliest = added;
		}
		const places = file.folders.map((name, index) => ({ id: name, name, count: counts.get(index) ?? 0 })).filter((place) => place.count);
		return { items: file.items.length, pictures: 0, places, ...(earliest ? { earliest: new Date(earliest * 1000).toISOString() } : {}) };
	},
	async count(context, scope) {
		const file = fileOf(context);
		if (!file) return null;
		const items = file.items.filter((item) => inScope(scope, bookmarkDocument(file, item))).length;
		return { items, pictures: 0 };
	},
	async sync(context, state): Promise<SyncStep> {
		const file = fileOf(context);
		if (!file) return { documents: [], done: true };
		const scope = context.link?.scope ?? {};
		const at = typeof state.cursor === 'number' ? state.cursor : 0;
		const batch = file.items.slice(at, at + STEP);
		const documents = batch.map((item) => bookmarkDocument(file, item)).filter((document) => inScope(scope, document)).map((document) => ({ document }));
		const next = at + batch.length;
		const progress = { label: 'Bookmarks', part: 0, parts: 1, done: next, total: file.items.length };
		return next < file.items.length ? { documents, cursor: next, done: false, progress } : { documents, done: true, complete: true, progress };
	}
};
