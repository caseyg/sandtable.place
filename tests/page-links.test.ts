import { describe, expect, test } from 'bun:test';
import { askLinked, joinsFor, linkedWith, linksForSelection, mergeLines, pageKey } from '../src/lib/page-links';
import { edgeToward } from '../src/lib/components/tables/canvas/linkPreview';
import { linkedOnTable } from '../src/lib/server/sources/linked';
import { document, memoryIndex } from './helpers/sources';

const WEISER = 'https://en.wikipedia.org/wiki/Mark_Weiser';
const CALM = 'https://en.wikipedia.org/wiki/Calm_technology';
const KETTLE = 'https://example.com/kettles';

describe('which pages link to which', () => {
	test('the same page at another address is one page', () => {
		expect(pageKey('https://en.m.wikipedia.org/wiki/Calm_technology#History')).toBe(pageKey(CALM));
		expect(pageKey('http://www.example.com/a%20b/')).toBe(pageKey('https://example.com/a b'));
		expect(pageKey('https://example.com/a?utm_source=x')).toBe(pageKey('https://example.com/a'));
	});

	test('a page links to some pages on the table and is linked from others, never itself', () => {
		const found = linkedWith({ url: CALM, links: [WEISER, 'https://en.wikipedia.org/wiki/Xerox_PARC', CALM] }, [
			{ url: WEISER, links: ['https://en.m.wikipedia.org/wiki/Calm_technology'] },
			{ url: KETTLE, links: [] },
			{ url: 'https://en.wikipedia.org/wiki/Ubiquitous_computing', links: [CALM] },
			{ url: `${CALM}#History`, links: [CALM] }
		]);
		expect(found).toEqual({ to: [WEISER], from: [WEISER, 'https://en.wikipedia.org/wiki/Ubiquitous_computing'] });
	});

	test('the answer becomes one join for each block, both ways when each links to the other', () => {
		const others = [{ id: 'a', url: WEISER }, { id: 'b', url: KETTLE }, { id: 'c', url: 'https://x.org' }];
		expect(joinsFor({ to: [WEISER, 'https://x.org'], from: [WEISER] }, others)).toEqual([
			{ other: 'a', to: true, from: true },
			{ other: 'c', to: true, from: false }
		]);
	});

	test('asking with nothing else on the table asks nothing; a failed ask is no joins', async () => {
		let asked = 0;
		const fetcher = (async () => { asked++; throw new Error('offline'); }) as unknown as typeof fetch;
		expect(await askLinked(CALM, [], fetcher)).toEqual({ to: [], from: [] });
		expect(asked).toBe(0);
		expect(await askLinked(CALM, [WEISER], fetcher)).toEqual({ to: [], from: [] });
		expect(asked).toBe(1);
	});
});

describe('pages on a table, from the person’s copy', () => {
	test('a page already read is matched by the links kept with its text, both ways', async () => {
		const index = memoryIndex();
		index.upsert([
			document({ id: 'w', source: 'raindrop', kind: 'link', url: WEISER, links: [CALM, 'https://en.wikipedia.org/wiki/Xerox_PARC'] }),
			document({ id: 'c', source: 'raindrop', kind: 'link', url: CALM, links: [WEISER] })
		]);
		expect(await linkedOnTable(index, CALM, [WEISER, KETTLE])).toEqual({ to: [WEISER], from: [WEISER] });
		// A page that isn't kept is known only by what links to it.
		expect(await linkedOnTable(index, 'https://en.wikipedia.org/wiki/Xerox_PARC', [WEISER, CALM])).toEqual({ to: [], from: [WEISER] });
	});

	test('a bookmark just saved has its page read once, then and there, and kept', async () => {
		const index = memoryIndex();
		index.upsert([
			document({ id: 'w', source: 'raindrop', kind: 'link', url: WEISER, links: [CALM] }),
			document({ id: 'c', source: 'raindrop', kind: 'link', url: CALM, summary: 'Calm technology' })
		]);
		const reads: string[] = [];
		const read = async (url: string) => { reads.push(url); return { text: `See [Mark Weiser](${WEISER}).`, links: [WEISER] }; };
		expect(await linkedOnTable(index, CALM, [WEISER], read)).toEqual({ to: [WEISER], from: [WEISER] });
		expect(await linkedOnTable(index, CALM, [WEISER], read)).toEqual({ to: [WEISER], from: [WEISER] });
		expect(reads).toEqual([CALM]);
		expect(index.thin(10).map((page) => page.url)).not.toContain(CALM);
	});

	test('a page that can’t be read is tried once, and the next round doesn’t try it again', async () => {
		const index = memoryIndex();
		index.upsert([document({ id: 'c', source: 'raindrop', kind: 'link', url: CALM })]);
		let reads = 0;
		const read = async () => { reads++; return null; };
		expect(await linkedOnTable(index, CALM, [WEISER], read)).toEqual({ to: [], from: [] });
		await linkedOnTable(index, CALM, [WEISER], read);
		expect(reads).toBe(1);
		expect(index.thin(10)).toEqual([]);
	});
});

describe('Link, for what is selected', () => {
	test('a pair found from both sides is one line, with heads at both ends when each links to the other', () => {
		expect(mergeLines([
			{ from: 'a', to: 'b', both: false },
			{ from: 'b', to: 'a', both: false },
			{ from: 'c', to: 'a', both: false },
			{ from: 'a', to: 'c', both: false },
			{ from: 'd', to: 'a', both: false },
			{ from: 'a', to: 'a', both: true }
		])).toEqual([
			{ from: 'a', to: 'b', both: true },
			{ from: 'a', to: 'c', both: true },
			{ from: 'd', to: 'a', both: false }
		]);
	});

	test('several selected pages: each is asked about once, and two selected pages that link are joined once', async () => {
		const pages = [{ id: 'w', url: WEISER }, { id: 'c', url: CALM }, { id: 'k', url: KETTLE }, { id: 'u', url: 'https://en.wikipedia.org/wiki/Ubiquitous_computing' }];
		const links: Record<string, string[]> = { [WEISER]: [CALM, pages[3].url], [CALM]: [WEISER], [pages[3].url]: [WEISER] };
		const asked: string[] = [];
		const ask = async (url: string, others: string[]) => {
			asked.push(url);
			return linkedWith({ url, links: links[url] }, others.map((other) => ({ url: other, links: links[other] })));
		};
		const lines = await linksForSelection(['shape:w', 'shape:c', 'shape:k'], pages, ask);
		expect(asked.toSorted()).toEqual([CALM, KETTLE, WEISER].toSorted());
		expect(lines.toSorted((a, b) => a.to.localeCompare(b.to))).toEqual([
			{ from: 'c', to: 'w', both: true },
			{ from: 'u', to: 'w', both: true }
		].toSorted((a, b) => a.to.localeCompare(b.to)));
	});

	test('a preview line leaves each block at its edge, toward the other', () => {
		expect(edgeToward({ x: 0, y: 0, w: 100, h: 50 }, { x: 300, y: 25 })).toEqual({ x: 100, y: 25 });
		expect(edgeToward({ x: 0, y: 0, w: 100, h: 50 }, { x: 50, y: -200 }, 5)).toEqual({ x: 50, y: -5 });
	});
});
