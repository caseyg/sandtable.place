import { describe, expect, test } from 'bun:test';
import { isTweetUrl, tweetPageText, tweetWords } from '../src/lib/post-words';
import { document, memoryIndex } from './helpers/sources';

describe('the words of a post on X', () => {
	test('knows a post’s address', () => {
		expect(isTweetUrl('https://twitter.com/CaseyG/status/1647637267383562241')).toBe(true);
		expect(isTweetUrl('https://x.com/garychou/status/1647637267383562241/photo/1')).toBe(true);
		expect(isTweetUrl('https://twitter.com/garychou')).toBe(false);
		expect(isTweetUrl('https://example.com/x.com/a/status/1')).toBe(false);
	});

	test('finds them in a page’s text, as X titles its pages', () => {
		const page = 'Accept all cookies Tweet Conversation Gary Chou @garychou Sad that beanie weather is behind us 4:25 PM · Apr 16, 2023 ... Gary Chou on Twitter: "Sad that beanie weather is behind us" / Twitter. Don’t miss what’s happening';
		expect(tweetWords(page)).toBe('Sad that beanie weather is behind us');
		expect(tweetWords(tweetPageText({ title: 'Gary Chou (@garychou) on X', description: 'People often ask: "what can I expect?" Studios aren’t courses.' }))).toBe('People often ask: "what can I expect?" Studios aren’t courses.');
	});

	test('finds them in the words read from a screenshot of the post', () => {
		const read = ['Gary Chou', '@garychou · Follow', 'I can only work on things in the (often random)', 'order my brain allows me to', '7:11 PM · Apr 16, 2023', '7', 'Reply', 'Copy link to post', 'Read more on X'].join('\n');
		expect(tweetWords(undefined, read)).toBe('I can only work on things in the (often random) order my brain allows me to');
		expect(tweetWords('A photo of a beach at sunset')).toBeNull();
	});

	test('a page with no words for the post keeps nothing', () => {
		expect(tweetPageText({ title: 'X' })).toBeNull();
	});
});

describe('posts on X in search results', () => {
	test('show what each one says, not its title again', () => {
		const index = memoryIndex();
		index.upsert([
			document({ id: '1', source: 'raindrop', kind: 'link', title: 'Gary Chou (garychou)', url: 'https://twitter.com/CaseyG/status/1647637267383562241' }),
			document({ id: '2', source: 'raindrop', kind: 'link', title: 'Gary Chou (garychou)', url: 'https://twitter.com/CaseyG/status/1652873012851376129' })
		]);
		index.fill('raindrop:1', { text: tweetPageText({ title: 'Gary Chou (@garychou) on X', description: 'Sad that beanie weather is behind us' })! });
		const hits = index.search({ owner: true, query: 'gary chou' }).hits;
		expect(hits.find((hit) => hit.id === '1')?.excerpt).toBe('Sad that beanie weather is behind us');
		// With nothing read for it yet, the title isn't repeated as its excerpt.
		expect(hits.find((hit) => hit.id === '2')?.excerpt).toBeUndefined();
	});

	test('posts read before their words were looked for are read again, once', () => {
		const index = memoryIndex();
		index.upsert([document({ id: '1', source: 'raindrop', kind: 'link', title: 'Twitter', url: 'https://twitter.com/a/status/1' }), document({ id: '2', source: 'raindrop', kind: 'link', title: 'Page', url: 'https://example.com/' })]);
		index.fill('raindrop:1', { text: 'JavaScript is not available.' });
		index.fill('raindrop:2', { text: 'A page.' });
		expect(index.thin(10).map((row) => row.key)).toEqual([]);
		index.setState('reread:tweets:1', null);
		index.migrate();
		expect(index.thin(10).map((row) => row.key)).toEqual(['raindrop:1']);
		index.fill('raindrop:1', null);
		index.migrate();
		expect(index.thin(10)).toEqual([]);
	});
});
