import { describe, expect, test } from 'bun:test';
import { parseHTML } from 'linkedom';
import { allBookmarks, bookmarkLines, bookmarkNodes, firstBookmarks, isBookmarkFile, readBookmarks } from '../src/lib/bookmarks';

const parse = (html: string) => parseHTML(`<!doctype html><html><body>${html.replace(/<!DOCTYPE[^>]*>/i, '')}</body></html>`).document as unknown as Document;

// As Chrome's Bookmark manager → Export bookmarks writes it.
const EXPORT = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<!-- This is an automatically generated file.
     It will be read and overwritten.
     DO NOT EDIT! -->
<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">
<TITLE>Bookmarks</TITLE>
<H1>Bookmarks</H1>
<DL><p>
    <DT><H3 ADD_DATE="1700000000" LAST_MODIFIED="1700000001" PERSONAL_TOOLBAR_FOLDER="true">Bookmarks bar</H3>
    <DL><p>
        <DT><A HREF="https://are.na/" ADD_DATE="1700000000" ICON="data:image/png;base64,AAAA">Are.na</A>
        <DT><H3 ADD_DATE="1700000000">Reading</H3>
        <DL><p>
            <DT><A HREF="https://example.com/essay" ADD_DATE="1700000000">An essay &amp; more</A>
            <DT><A HREF="javascript:(function(){alert(1)})()">A bookmarklet</A>
        </DL><p>
        <DT><H3>Empty</H3>
        <DL><p>
        </DL><p>
    </DL><p>
    <DT><H3>Other bookmarks</H3>
    <DL><p>
        <DT><A HREF="chrome://settings/">Settings</A>
        <DT><A HREF="https://tldraw.dev/">tldraw</A>
    </DL><p>
</DL><p>
`;

describe('readBookmarks', () => {
	test('an export keeps its folders, names and order; bookmarklets and empty folders are left out', () => {
		expect(isBookmarkFile(EXPORT)).toBe(true);
		expect(readBookmarks(EXPORT, parse)).toEqual({
			title: 'Bookmarks',
			items: [
				{ title: 'Bookmarks bar', items: [{ title: 'Are.na', url: 'https://are.na/' }, { title: 'Reading', items: [{ title: 'An essay & more', url: 'https://example.com/essay' }] }] },
				{ title: 'Other bookmarks', items: [{ title: 'tldraw', url: 'https://tldraw.dev/' }] }
			]
		});
	});

	test('a folder copied from the opened file, without its first line, is that folder', () => {
		const html = '<dl><dt><h3>Reading</h3><dl><dt><a href="https://a.com/">A</a></dt><dt><a href="https://b.com/">B</a></dt></dl></dt></dl>';
		expect(readBookmarks(html, parse)).toEqual({ title: 'Reading', items: [{ title: 'A', url: 'https://a.com/' }, { title: 'B', url: 'https://b.com/' }] });
	});

	test('other HTML is not bookmarks', () => {
		expect(readBookmarks('<p>Hello <a href="https://a.com/">there</a></p>', parse)).toBeNull();
		expect(readBookmarks('<dl><dt>Term</dt><dd>What it means, <a href="https://a.com/">see</a></dd></dl>', parse)).toBeNull();
	});

	test('a big export is cut to its first links, keeping their folders', () => {
		const folder = readBookmarks(EXPORT, parse)!;
		const first = firstBookmarks(folder, 2);
		expect(allBookmarks(first).map((b) => b.title)).toEqual(['Are.na', 'An essay & more']);
		expect(first.items.map((item) => item.title)).toEqual(['Bookmarks bar']);
	});

	test('as nodes: each folder and link under the folder it is in', () => {
		const nodes = bookmarkNodes(readBookmarks(EXPORT, parse)!);
		expect(nodes.map((node) => [node.id, node.parent ?? null, node.folder ?? node.bookmark!.title])).toEqual([
			['b0', null, 'Bookmarks'],
			['b1', 'b0', 'Bookmarks bar'],
			['b2', 'b1', 'Are.na'],
			['b3', 'b1', 'Reading'],
			['b4', 'b3', 'An essay & more'],
			['b5', 'b0', 'Other bookmarks'],
			['b6', 'b5', 'tldraw']
		]);
	});
});

describe('bookmarkLines', () => {
	test('Chrome’s copied bookmarks: a link a line, bookmarklets and chrome:// pages left out', () => {
		expect(bookmarkLines('https://a.com/\njavascript:(function(){ var x = 1; alert(x) })()\nchrome://flags/\nhttps://b.com/x\nhttps://a.com/')).toEqual(['https://a.com/', 'https://b.com/x']);
	});

	test('words among the lines, or no web link, are not bookmarks', () => {
		expect(bookmarkLines('Reading\nhttps://a.com/')).toBeNull();
		expect(bookmarkLines('javascript:void(0)')).toBeNull();
		expect(bookmarkLines('')).toBeNull();
	});
});
