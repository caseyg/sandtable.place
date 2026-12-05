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
			if (url) into.items.push({ title: wordsOf(child) || url, url });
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
