import { describe, expect, test } from 'bun:test';
import { document, memoryIndex } from './helpers/sources';

describe('looking through what is kept', () => {
	const seeded = () => {
		const index = memoryIndex();
		index.upsert([
			document({ id: 'a', source: 'arena', kind: 'image', title: 'Kettle', image: 'https://images.example/kettle.jpg', tags: ['tea'], places: ['Kitchen'], text: 'A kettle on a stove.' }),
			document({ id: 'b', source: 'raindrop', kind: 'link', title: 'Calm technology', created: '2026-11-25T12:00:00.000Z' }),
			document({ id: 'c', source: 'arena', kind: 'text', title: 'Notes', created: '2026-11-21T12:00:00.000Z', highlights: [{ id: 'h', text: 'Keep it quiet' }] })
		]);
		index.fill('raindrop:b', { text: 'The page the bookmark leads to.' });
		index.setImageText('https://images.example/kettle.jpg', 'WHISTLE', '@cf/moondream#3', undefined, 'A steel kettle.');
		index.setKeptPicture('https://images.example/kettle.jpg', { hash: 'abc123', type: 'image/jpeg', bytes: 2048, at: '2026-11-22T00:00:00.000Z' });
		index.saveVector('arena:a', 'text', [3, 4]);
		index.embedded('text', ['arena:a'], '2026-11-22T01:00:00.000Z');
		return index;
	};

	test('a page of one source, newest first, says in brief what is kept for each', () => {
		const index = seeded();
		const page = index.browse({ source: 'arena' });
		expect(page.total).toBe(2);
		expect(page.items.map((item) => item.key)).toEqual(['arena:c', 'arena:a']);
		const kettle = page.items[1];
		expect(kettle).toMatchObject({ likeness: true, pictureKept: true, pictureRead: true, pictureLikeness: false });
		expect(index.browse({}).items.find((item) => item.key === 'raindrop:b')).toMatchObject({ textFrom: 'page', likeness: false, pictureKept: false });
		expect(index.browse({ query: 'kettle' }).items.map((item) => item.key)).toEqual(['arena:a']);
	});

	test('one document whole: text, highlights, picture words, the kept file and likeness, without the numbers', () => {
		const stored = seeded().stored('arena:a')!;
		expect(stored).toMatchObject({ title: 'Kettle', text: 'A kettle on a stove.', tags: ['tea'], places: ['Kitchen'], private: true });
		expect(stored.picture).toMatchObject({ words: 'WHISTLE', about: 'A steel kettle.' });
		expect(stored.pictureFile).toMatchObject({ kept: true, hash: 'abc123', bytes: 2048 });
		expect(stored.likeness.words).toMatchObject({ made: true, dimensions: 2, first: [0.6, 0.8] });
		expect(stored.likeness.words!.numbers).toBeUndefined();
		expect(seeded().stored('arena:c')!.highlights.map((highlight) => highlight.text)).toEqual(['Keep it quiet']);
		expect(seeded().stored('arena:nothing')).toBeNull();
	});

	test('the download keeps to one source when asked, and has the numbers only when asked', () => {
		const index = seeded();
		expect(index.exportPage(0, 50, { source: 'raindrop' }).documents.map((document) => document.key)).toEqual(['raindrop:b']);
		expect(index.exportPage(0).documents).toHaveLength(3);
		const withNumbers = index.exportPage(0, 50, { source: 'arena', numbers: true }).documents.find((document) => document.key === 'arena:a')!;
		expect(withNumbers.likeness.words!.numbers).toEqual([0.6, 0.8]);
	});
});
