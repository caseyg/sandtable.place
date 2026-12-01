import { describe, expect, test } from 'bun:test';
import { memoryD1, person } from './helpers/d1';
import { dropHook, hookOwner, isHookToken, makeHook, sameSecret } from '../src/lib/server/sources/hooks';
import { fromHook } from '../src/lib/server/sources/plugins/readwise';
import { forbiddenForm } from '../src/lib/server/form-origin';
import { linkView, type SourceLink } from '../src/lib/source-links';

const markdown = (html: string) => html;
// As Readwise's docs show a Reader document delivery.
const reader = (over: Record<string, unknown> = {}) => ({
	id: '01gwfvp9pyaabcdgmx14f6ha0', url: 'https://read.readwise.io/new/read/01gwfvp9pyaabcdgmx14f6ha0', source_url: 'https://example.com/essay', title: 'An essay',
	author: 'Someone', source: 'Reader RSS', category: 'article', location: 'new', tags: { reading: { name: 'reading', type: 'manual', created: 1 } }, site_name: 'Example',
	word_count: 1200, created_at: '2026-12-01T22:00:00Z', updated_at: '2026-12-01T22:00:00Z', summary: 'About things.', image_url: 'https://example.com/a.jpg', content: null,
	notes: '', parent_id: null, reading_progress: 0, saved_at: '2026-12-01T22:00:00Z', event_type: 'reader.any_document.created', secret: 'abcdefghij1234567890', ...over
});

describe('webhook addresses', () => {
	test('an address finds its owner, and a new one forgets the old', async () => {
		const db = memoryD1();
		const id = await person(db);
		const first = await makeHook(db, id, 'readwise');
		expect(isHookToken(first)).toBe(true);
		expect(await hookOwner(db, 'readwise', first)).toBe(id);
		const second = await makeHook(db, id, 'readwise');
		expect(await hookOwner(db, 'readwise', first)).toBeNull();
		expect(await hookOwner(db, 'readwise', second)).toBe(id);
		await dropHook(db, id, 'readwise');
		expect(await hookOwner(db, 'readwise', second)).toBeNull();
	});

	test('only the hash is kept, and nonsense finds nobody', async () => {
		const db = memoryD1();
		const id = await person(db);
		const token = await makeHook(db, id, 'readwise');
		const row = await db.prepare('SELECT token_hash FROM source_hooks').bind().first<{ token_hash: string }>();
		expect(row?.token_hash).not.toBe(token);
		expect(await hookOwner(db, 'readwise', 'x')).toBeNull();
		expect(await hookOwner(db, 'readwise', token.slice(0, -1) + (token.endsWith('A') ? 'B' : 'A'))).toBeNull();
	});

	test('secrets compare', async () => {
		expect(await sameSecret('abc', 'abc')).toBe(true);
		expect(await sameSecret('abc', 'abd')).toBe(false);
	});

	test('the page sees the address but never the secret', () => {
		const link: SourceLink = { source: 'readwise', token: 't', scope: {}, linked: '', hook: { token: 'addr', made: '', secret: 's3cret' } };
		const view = linkView(link);
		expect(view.hook?.token).toBe('addr');
		expect(view.hook?.hasSecret).toBe(true);
		expect(JSON.stringify(view)).not.toContain('s3cret');
	});

	test('Readwise may post a form to it, which other routes refuse', () => {
		const request = new Request('https://sandtable.place/api/sources/readwise/hook/x', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', origin: 'https://readwise.io' } });
		expect(forbiddenForm(request, '/api/sources/readwise/hook/[token]')).toBe(false);
		expect(forbiddenForm(request, '/api/sources/links')).toBe(true);
	});
});

describe('what a delivery brings', () => {
	test('a new Reader document, without the secret or the event', () => {
		const { documents } = fromHook(reader(), {}, markdown);
		expect(documents).toHaveLength(1);
		expect(documents[0].document).toMatchObject({ source: 'readwise', id: '01gwfvp9pyaabcdgmx14f6ha0', title: 'An essay', url: 'https://example.com/essay', places: ['Inbox'], tags: ['reading'], private: true, created: '2026-12-01T22:00:00.000Z' });
		expect(JSON.stringify(documents[0].raw)).not.toContain('abcdefghij');
	});

	test('the feed, and shelves or dates left out, bring nothing', () => {
		expect(fromHook(reader({ location: 'feed', event_type: 'reader.feed_document.created' }), {}, markdown).documents).toHaveLength(0);
		expect(fromHook(reader(), { places: ['later'] }, markdown).documents).toHaveLength(0);
		expect(fromHook(reader(), { from: '2026-12-02' }, markdown).documents).toHaveLength(0);
		expect(fromHook(reader(), { tags: ['other'] }, markdown).documents).toHaveLength(0);
	});

	test('a highlight made in Reader joins its document', () => {
		const { documents, highlights } = fromHook(reader({ id: 'h1', category: 'highlight', parent_id: 'doc1', content: 'A line worth keeping', notes: 'yes' }), {}, markdown);
		expect(documents).toHaveLength(0);
		expect(highlights).toEqual([expect.objectContaining({ id: 'h1', parent: 'doc1', text: 'A line worth keeping', note: 'yes' })]);
	});

	test('a Readwise highlight, a test, or nonsense brings nothing directly (the sync fetches it)', () => {
		expect(fromHook({ id: 1, text: 'x', book_id: 2, event_type: 'readwise.highlight.created' }, {}, markdown).documents).toHaveLength(0);
		expect(fromHook({}, {}, markdown).documents).toHaveLength(0);
		expect(fromHook(null, {}, markdown).documents).toHaveLength(0);
		expect(fromHook('hello', {}, markdown).documents).toHaveLength(0);
	});
});
