/**
 * Bookmarks brought over from a browser, read as an outline: folders hold links and other folders.
 *
 * What a browser hands a page differs by how the bookmarks come (checked against Chromium's
 * `bookmark_node_data.cc` and `bookmark_pasteboard_helper_mac.mm`):
 *
 * - Copied in Chrome's bookmark manager (⌘C on bookmarks or a folder): only plain text reaches a
 *   page. On a Mac it is every link one to a line, a folder's links included (flattened, no
 *   folder names, no titles); on Windows and Linux a folder is only its name. The folder layout and
 *   titles sit in Chrome's own clipboard format, which pages can't read. `bookmarkLines` reads it.
 * - Exported (Bookmark manager → ⋮ → Export bookmarks): an HTML file in the old Netscape bookmark
 *   format, which Firefox and Safari also write, folders and titles kept. Dropped or pasted as a
 *   file, or opened in the browser and copied as a page, it is read by `readBookmarks`.
 *
 * Pure: the canvas sets the outline down (`canvas/TableEditor.tsx`, `addBookmarks`).
 */

export interface Bookmark {
	title: string;
	url: string;
	/** ISO time it was bookmarked, where the file says (`ADD_DATE`). */
	added?: string;
}

export interface BookmarkFolder {
	title: string;
	items: BookmarkItem[];
}

export type BookmarkItem = Bookmark | BookmarkFolder;

export const isFolder = (item: BookmarkItem): item is BookmarkFolder => 'items' in item;

/** The Netscape bookmark file's first line, as Chrome, Firefox and Safari write it. */
const NETSCAPE = /<!DOCTYPE\s+NETSCAPE-Bookmark-file/i;

/** Whether text is a bookmarks export, by its first line (an `.html` file, or its source pasted). */
export const isBookmarkFile = (text: string) => NETSCAPE.test(text.slice(0, 2000));

/** A file that may be a bookmarks export, by its name or type: its words then say (`isBookmarkFile`). */
export const mayBeBookmarkFile = (file: { name: string; type?: string }) => /\.html?$/i.test(file.name) || file.type === 'text/html';

/** Links a page can open: bookmarklets (`javascript:`), `chrome://` pages and the like are left behind. */
export function webLink(href: string | null | undefined): string | null {
	if (!href) return null;
	try {
		const url = new URL(href.trim());
		return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null;
	} catch {
		return null;
	}
}

type Parse = (html: string) => Document;
const parseHtml: Parse = (html) => new DOMParser().parseFromString(html, 'text/html');

const wordsOf = (element: Element) => (element.textContent ?? '').replace(/\s+/g, ' ').trim();
const tag = (element: Element) => element.tagName.toUpperCase();

/**
 * Bookmarks in HTML: an exported bookmarks file (its source or the page as copied from a browser).
 * A folder is a heading (`<H3>`) with a list (`<DL>`) after it; a bookmark is a link. Null when the
 * HTML isn't bookmarks: other pasted pages go their ordinary way. Links that aren't web links, and
 * folders left with nothing in them, are left out.
 *
 * Without the file's first line, the HTML is taken for bookmarks only when it is a definition list
 * whose every entry is a link or a folder, as a bookmarks file copied from the page is.
 */
export function readBookmarks(html: string, parse: Parse = parseHtml): BookmarkFolder | null {
	if (!html.trim()) return null;
	const doc = parse(html);
	const lists = [...doc.querySelectorAll('dl')];
	if (!lists.length) return null;
	if (!isBookmarkFile(html)) {
		const entries = lists.flatMap((list) => [...list.children].filter((child) => tag(child) === 'DT'));
		const shaped = entries.filter((entry) => { const first = entry.firstElementChild; return !!first && (tag(first) === 'A' || tag(first) === 'H3'); });
		if (!shaped.length || shaped.length < entries.length) return null;
	}
	const heading = doc.querySelector('h1');
	const root: BookmarkFolder = { title: heading ? wordsOf(heading) : '', items: [] };
	// From the top: a copy of part of the page can start inside a list, its folders' headings outside any.
	walk(doc.body ?? doc.documentElement, root, { folder: null });
	const kept = prune(root);
	if (!kept) return null;
	// A copy of part of the page, without the file's title: its one folder is the whole of it.
	if (!kept.title && kept.items.length === 1 && isFolder(kept.items[0])) return kept.items[0];
	return kept;
}

/**
 * Goes through a list's entries in order. A heading opens a folder that the next list fills (in
 * the same entry as written, though an HTML reader may set the list beside it); a link is a
 * bookmark; anything else (`<DT>`, `<P>`, a reader's own wrappers) is looked into.
 */
function walk(element: Element, into: BookmarkFolder, state: { folder: BookmarkFolder | null }) {
	for (const child of element.children) {
		const name = tag(child);
		if (name === 'A') {
			const url = webLink(child.getAttribute('href') ?? child.getAttribute('HREF'));
			const added = addedAt(child.getAttribute('add_date') ?? child.getAttribute('ADD_DATE'));
			if (url) into.items.push({ title: wordsOf(child) || url, url, ...(added ? { added } : {}) });
		} else if (name === 'H3') {
			const folder: BookmarkFolder = { title: wordsOf(child) || 'Folder', items: [] };
			into.items.push(folder);
			state.folder = folder;
		} else if (name === 'DL') {
			const folder = state.folder;
			state.folder = null;
			walk(child, folder ?? into, { folder: null });
		} else if (name !== 'H1' && name !== 'TITLE' && name !== 'META' && name !== 'SCRIPT' && name !== 'STYLE') walk(child, into, state);
	}
}

/** `ADD_DATE` as an ISO time: seconds since 1970 (Chrome, Safari), or milli- or microseconds where a browser wrote those. */
function addedAt(value: string | null): string | undefined {
	const number = Number(value);
	if (!value || !Number.isFinite(number) || number <= 0) return undefined;
	const ms = number > 1e14 ? number / 1000 : number > 1e11 ? number : number * 1000;
	const date = new Date(ms);
	return date.getFullYear() >= 1990 && date.getTime() <= Date.now() + 86_400_000 ? date.toISOString() : undefined;
}

/** A folder without the folders in it that hold no links. Null when it holds none. */
function prune(folder: BookmarkFolder): BookmarkFolder | null {
	const items = folder.items.flatMap((item): BookmarkItem[] => (isFolder(item) ? [prune(item)].filter((kept): kept is BookmarkFolder => !!kept) : [item]));
	return items.length ? { ...folder, items } : null;
}

/** The folder with only its first `max` bookmarks, in reading order, and the folders that hold them. */
export function firstBookmarks(folder: BookmarkFolder, max: number): BookmarkFolder {
	let left = max;
	const cut = (into: BookmarkFolder): BookmarkFolder => ({ ...into, items: into.items.flatMap((item): BookmarkItem[] => (isFolder(item) ? [cut(item)] : left-- > 0 ? [item] : [])) });
	return prune(cut(folder)) ?? { ...folder, items: [] };
}

/** Every bookmark in a folder, its folders' too, in order. */
export const allBookmarks = (folder: BookmarkFolder): Bookmark[] => folder.items.flatMap((item) => (isFolder(item) ? allBookmarks(item) : [item]));

/** Whether a folder holds folders, or only links. */
export const hasFolders = (folder: BookmarkFolder) => folder.items.some(isFolder);

/**
 * Bookmarks copied in Chrome's bookmark manager, as their plain text: a link a line. Every line
 * must be an address, of any kind; the web links among them are kept, in order, once each.
 * Bookmarklets and `chrome://` pages are left out, so one in the copy doesn't turn the rest into
 * words. Null when a line isn't an address, or none is a web link.
 */
export function bookmarkLines(text: string): string[] | null {
	const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
	if (!lines.length) return null;
	const links: string[] = [];
	for (const line of lines) {
		if (!/^[a-z][a-z0-9+.-]*:\S/i.test(line)) return null;
		try {
			new URL(line);
		} catch {
			// A bookmarklet's code can hold spaces and still not parse: it is an address all the same.
			if (!/^javascript:/i.test(line)) return null;
		}
		const url = webLink(line);
		if (url && !links.includes(url)) links.push(url);
	}
	return links.length ? links : null;
}

/** The outline as nodes for the canvas: folders and bookmarks, each under the folder it is in. */
export interface BookmarkNode {
	id: string;
	parent?: string;
	folder?: string;
	bookmark?: Bookmark;
}

/** The folder's nodes in reading order (`b0`, `b1`, …), the folder itself first where it has a title. */
export function bookmarkNodes(folder: BookmarkFolder): BookmarkNode[] {
	const nodes: BookmarkNode[] = [];
	const add = (item: BookmarkItem, parent?: string) => {
		const id = `b${nodes.length}`;
		if (isFolder(item)) {
			nodes.push({ id, ...(parent ? { parent } : {}), folder: item.title });
			for (const inner of item.items) add(inner, id);
		} else nodes.push({ id, ...(parent ? { parent } : {}), bookmark: item });
	};
	if (folder.title) add(folder);
	else for (const item of folder.items) add(item);
	return nodes;
}

/**
 * A bookmarks file kept as a source (`server/sources/plugins/bookmarks.ts`): small enough to keep
 * whole in the person's own copy. Each folder path is written once (`Bookmarks bar / Reading`);
 * each bookmark is `[address, title, folder, seconds it was added]`, its folder an index into
 * `folders` (-1 when it sits in no folder).
 */
export interface BookmarkFile {
	/** The file's own name, as the person's page shows it. */
	name?: string;
	folders: string[];
	items: [url: string, title: string, folder: number, added?: number][];
}

/** As many bookmarks as a file brings in. */
export const BOOKMARK_FILE_MAX = 5000;
const TITLE_MOST = 300;
const FOLDER_MOST = 300;

/** A file's bookmarks packed to keep: folder paths without the file's own title, the first `max` links. */
export function packBookmarks(folder: BookmarkFolder, name?: string, max = BOOKMARK_FILE_MAX): BookmarkFile {
	const folders: string[] = [];
	const items: BookmarkFile['items'] = [];
	const walkFolder = (into: BookmarkFolder, path: string[]) => {
		const at = path.length ? folders.push(path.join(' / ').slice(0, FOLDER_MOST)) - 1 : -1;
		for (const item of into.items) {
			if (items.length >= max) return;
			if (isFolder(item)) walkFolder(item, [...path, item.title]);
			else items.push([item.url, item.title.slice(0, TITLE_MOST), at, ...(item.added ? [Math.round(Date.parse(item.added) / 1000)] : [])] as BookmarkFile['items'][number]);
		}
	};
	walkFolder(folder, []);
	// Folders left with nothing of their own still name the path to those under them; unused ones go.
	const used = new Set(items.map((item) => item[2]));
	const kept = folders.map((path, index) => (used.has(index) ? path : null));
	const renumber = new Map(kept.flatMap((path, index) => (path === null ? [] : [[index, 0]])).map(([index], at) => [index, at]));
	return {
		...(name ? { name: name.slice(0, 200) } : {}),
		folders: kept.filter((path): path is string => path !== null),
		items: items.map(([url, title, at, added]) => [url, title, at < 0 ? -1 : renumber.get(at)!, ...(added ? [added] : [])] as BookmarkFile['items'][number])
	};
}

/** A bookmarks file as the browser sent it, made safe to keep. Null when it holds no web link. */
export function cleanBookmarkFile(value: unknown): BookmarkFile | null {
	const raw = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
	const folders = Array.isArray(raw.folders) ? raw.folders.slice(0, BOOKMARK_FILE_MAX).map((path) => (typeof path === 'string' ? path.replace(/\s+/g, ' ').trim().slice(0, FOLDER_MOST) : '')) : [];
	const items: BookmarkFile['items'] = [];
	const seen = new Set<string>();
	for (const entry of Array.isArray(raw.items) ? raw.items : []) {
		if (items.length >= BOOKMARK_FILE_MAX) break;
		if (!Array.isArray(entry)) continue;
		const url = typeof entry[0] === 'string' && entry[0].length <= 4000 ? webLink(entry[0]) : null;
		if (!url || seen.has(url)) continue;
		seen.add(url);
		const title = typeof entry[1] === 'string' ? entry[1].replace(/\s+/g, ' ').trim().slice(0, TITLE_MOST) : '';
		const folder = Number.isInteger(entry[2]) && entry[2] >= 0 && entry[2] < folders.length && folders[entry[2]] ? entry[2] : -1;
		const added = Number.isFinite(entry[3]) && entry[3] > 631152000 && entry[3] < Date.now() / 1000 + 86400 ? Math.round(entry[3]) : undefined;
		items.push([url, title || url, folder, ...(added ? [added] : [])] as BookmarkFile['items'][number]);
	}
	if (!items.length) return null;
	const name = typeof raw.name === 'string' ? raw.name.replace(/\s+/g, ' ').trim().slice(0, 200) : '';
	return { ...(name ? { name } : {}), folders, items };
}
