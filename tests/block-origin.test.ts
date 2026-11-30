import { describe, expect, test } from 'bun:test';
import { blockOrigin } from '../src/lib/block-origin';
import { contextItems } from '../src/lib/table-menus';

describe('opening a block where it came from', () => {
	test('each source is opened on its own service, by name', () => {
		expect(blockOrigin({ url: 'https://www.are.na/block/2092617' })).toEqual({ url: 'https://www.are.na/block/2092617', name: 'Are.na' });
		expect(blockOrigin({ url: 'https://bsky.app/profile/someone.bsky.social/post/3abc' })?.name).toBe('Bluesky');
		expect(blockOrigin({ url: 'https://mastodon.social/@someone/1234' })?.name).toBe('mastodon.social');
		expect(blockOrigin({ url: 'https://example.com/article', ref: 'readwise:document:01abc' })).toEqual({ url: 'https://read.readwise.io/read/01abc', name: 'Reader' });
		expect(blockOrigin({ url: 'https://example.com/book', ref: 'readwise:book:42' })).toEqual({ url: 'https://readwise.io/bookreview/42', name: 'Readwise' });
		expect(blockOrigin({ url: 'https://www.example.com/a#:~:text=words' })).toEqual({ url: 'https://www.example.com/a', name: 'example.com' });
	});

	test('the site’s own pages and odd addresses have none', () => {
		expect(blockOrigin({ url: '/tables/abcd1234/' })).toBeNull();
		expect(blockOrigin({ url: 'https://sandtable.place/tables/abcd1234/' })).toBeNull();
		expect(blockOrigin({ url: 'javascript:alert(1)' })).toBeNull();
		expect(blockOrigin(undefined)).toBeNull();
	});

	test('the right-click menu names the service', () => {
		const items = contextItems({ selection: [{ id: 'a' }], tool: 'select', canUndo: false, canRedo: false, origin: { name: 'Are.na' } });
		expect(items[0]).toMatchObject({ value: 'origin', label: 'Open on Are.na' });
		expect(contextItems({ selection: [], tool: 'select', canUndo: false, canRedo: false }).some((item) => item.value === 'origin')).toBe(false);
	});
});
