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
				{ title: 'Bookmarks bar', items: [{ title: 'Are.na', url: 'https://are.na/', added: '2023-11-14T22:13:20.000Z' }, { title: 'Reading', items: [{ title: 'An essay & more', url: 'https://example.com/essay', added: '2023-11-14T22:13:20.000Z' }] }] },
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

import { cleanBookmarkFile, packBookmarks } from '../src/lib/bookmarks';
import { bookmarks as plugin } from '../src/lib/server/sources/plugins/bookmarks';

const ADDED = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<H1>Bookmarks</H1>
<DL><p>
    <DT><H3>Bookmarks bar</H3>
    <DL><p>
        <DT><A HREF="https://are.na/" ADD_DATE="1600000000">Are.na</A>
        <DT><H3>Reading</H3>
        <DL><p>
            <DT><A HREF="https://example.com/essay" ADD_DATE="1700000000">An essay</A>
        </DL><p>
    </DL><p>
    <DT><A HREF="https://loose.example/" ADD_DATE="1750000000">Loose</A>
</DL><p>`;

describe('a bookmarks file kept as a source', () => {
	const file = packBookmarks(readBookmarks(ADDED, parse)!, 'bookmarks_12_5_26.html');

	test('packed: each folder path once, each bookmark with its folder and when it was added', () => {
		expect(file).toEqual({
			name: 'bookmarks_12_5_26.html',
			folders: ['Bookmarks bar', 'Bookmarks bar / Reading'],
			items: [['https://are.na/', 'Are.na', 0, 1600000000], ['https://example.com/essay', 'An essay', 1, 1700000000], ['https://loose.example/', 'Loose', -1, 1750000000]]
		});
	});

	test('what the browser sends is checked: no other links, no folder that isn’t there, no doubles', () => {
		expect(cleanBookmarkFile({ folders: ['A'], items: [['javascript:alert(1)', 'x', 0], ['https://a.com/', '  A  ', 7, 'soon'], ['https://a.com/', 'again', 0], 'junk'] })).toEqual({ folders: ['A'], items: [['https://a.com/', 'A', -1]] });
		expect(cleanBookmarkFile({ folders: [], items: [] })).toBeNull();
		expect(cleanBookmarkFile(null)).toBeNull();
	});

	const context = (scope = {}) => ({ env: {}, link: { source: 'bookmarks' as const, items: 3, scope, linked: '' }, file, fetcher: fetch, now: () => new Date(), markdown: () => '' });

	test('the survey offers its folders, with how many each holds', async () => {
		const survey = await plugin.survey!(context());
		expect(survey.items).toBe(3);
		expect(survey.places).toEqual([{ id: 'Bookmarks bar', name: 'Bookmarks bar', count: 1 }, { id: 'Bookmarks bar / Reading', name: 'Bookmarks bar / Reading', count: 1 }]);
		expect(survey.earliest).toBe(new Date(1600000000 * 1000).toISOString());
	});

	test('a pass lists the whole file as private links, within the chosen dates', async () => {
		const step = await plugin.sync(context({ from: new Date(1650000000 * 1000).toISOString() }), {});
		expect(step.done && step.complete).toBe(true);
		expect(step.documents.map((record) => [record.document.url, record.document.places, record.document.private])).toEqual([
			['https://example.com/essay', ['Bookmarks bar / Reading'], true],
			['https://loose.example/', [], true]
		]);
	});
});
