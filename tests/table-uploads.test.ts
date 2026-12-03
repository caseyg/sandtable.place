import { describe, expect, test } from 'bun:test';
import { EMBED_DIMENSIONS, READ_MODEL, alike, embedPending, imageWords } from '../src/lib/server/sources/embed';
import { cleanUpload, ownAddress, ownPicture, uploadDocument, uploadTitle, UPLOADS } from '../src/lib/server/sources/uploads';
import { sourceBlock } from '../src/lib/server/sources/access';
import { assetKey, assetSrc } from '../src/lib/table-assets';
import { noteKeptFiles, noteUpload } from '../src/lib/components/tables/canvas/tableAssets';
import { document, memoryIndex } from './helpers/sources';

const NAME = 'a'.repeat(64), OTHER = 'b'.repeat(64);

/** A bucket holding a few kept table files, each "picture" being its words, so the stand-in model can tell them apart. */
function bucket(files: Record<string, string>, gets: string[] = []) {
	return {
		get: async (key: string) => {
			gets.push(key);
			const text = files[key];
			if (text === undefined) return null;
			const data = new TextEncoder().encode(text);
			return { size: data.length, httpMetadata: { contentType: 'image/png' }, body: new Response(data).body!, arrayBuffer: async () => data.buffer } as never;
		}
	};
}

/** Reads a picture's words out of its `data:` address, and points each thing at tea or boats by its words. */
function standIn(reads: string[] = []) {
	const said = (data: string) => atob(data.replace(/^data:[^,]+,/, ''));
	const vector = (words: string) => { const v = new Array(EMBED_DIMENSIONS).fill(0); v[0] = /tea|kettle/i.test(words) ? 1 : 0.05; v[1] = /boat|sail/i.test(words) ? 1 : 0.05; return v; };
	return {
		run: async (model: string, input: { input?: string[]; messages?: { content: { image_url: { url: string } }[] }[][]; image?: string; task?: string }) => {
			if (model === READ_MODEL && input.task === 'caption') return { answer: null, caption: '' };
			if (model === READ_MODEL) { reads.push(input.image!); return { answer: said(input.image!) }; }
			return { data: (input.input ?? input.messages!.map((message) => said(message[0].content[0].image_url.url))).map((words, index) => ({ index, embedding: vector(words) })) };
		}
	};
}

describe('pictures set down on a table, kept among the saves', () => {
	test('a file’s name is its title, unless it is only what a camera or a screenshot calls it', () => {
		expect(uploadTitle('Moss garden plan.JPG')).toBe('Moss garden plan');
		expect(uploadTitle('IMG_2041.HEIC')).toBe('');
		expect(uploadTitle('Screenshot 2026-12-03 at 10.15.32 AM.png')).toBe('');
		expect(uploadTitle('image.png')).toBe('');
		expect(uploadTitle('20261203_101532.jpg')).toBe('');
		expect(uploadTitle(42)).toBe('');
	});

	test('only a kept file’s name is taken, and the save remembers every table it was on', () => {
		expect(cleanUpload({ name: '../etc/passwd' })).toBeNull();
		expect(cleanUpload({ name: NAME, title: 'Kettle sketch.png', place: '  Tea   table ' })).toEqual({ name: NAME, title: 'Kettle sketch', place: 'Tea table' });
		const first = uploadDocument({ name: NAME, title: 'Kettle sketch', place: 'Tea table' }, null, '2026-12-01T10:00:00.000Z');
		expect(first).toMatchObject({ source: UPLOADS, id: NAME, kind: 'image', title: 'Kettle sketch', url: assetSrc(NAME), image: assetSrc(NAME), places: ['Tea table'], private: true, created: '2026-12-01T10:00:00.000Z' });
		const again = uploadDocument({ name: NAME, place: 'Boat table' }, { created: first.created, places: first.places, title: first.title }, '2026-12-03T10:00:00.000Z');
		expect(again).toMatchObject({ title: 'Kettle sketch', places: ['Boat table', 'Tea table'], created: '2026-12-01T10:00:00.000Z' });
		expect(uploadDocument({ name: OTHER }, null).title).toBe('Picture');
	});

	test('the file is read from where the table keeps it, never fetched from the site’s own address', async () => {
		const gets: string[] = [];
		const own = ownPicture(bucket({ [assetKey(NAME)]: 'a kettle drawing' }, gets));
		expect(await own(`https://sandtable.place${assetSrc(NAME)}`)).toMatchObject({ type: 'image/png' });
		expect(await own('https://example.com/elsewhere.png')).toBeNull();
		expect(await own(assetSrc(OTHER))).toBeNull();
		expect(gets).toEqual([assetKey(NAME), assetKey(OTHER)]);
		expect(ownAddress(`https://preview.workers.dev${assetSrc(NAME)}?w=640`)).toBe(assetSrc(NAME));
		expect(ownAddress('https://example.com/x.png')).toBe('https://example.com/x.png');
	});

	test('its words are read, it is found by them, it has likeness, and asking about it on a table leaves it out', async () => {
		const index = memoryIndex(), reads: string[] = [];
		index.upsert([
			document({ id: 'tea', title: 'On kettles', text: 'How a kettle makes tea.' }),
			document({ id: 'boat', title: 'Sailing', text: 'A boat with a sail.' })
		], '2026-11-27T12:00:00.000Z');
		const upload = uploadDocument({ name: NAME, title: 'Sketch', place: 'Tea table' }, null, '2026-12-03T10:00:00.000Z');
		index.upsert([upload]);
		const env = { AI: standIn(reads) as never, ownPicture: ownPicture(bucket({ [assetKey(NAME)]: 'Recipe: kettle tea' })) };
		expect(await imageWords(index, env, upload.image!)).toBe('Recipe: kettle tea');
		expect(reads).toHaveLength(1);
		expect(index.search({ owner: true, query: 'recipe' }).hits.map((hit) => hit.key)).toEqual([`${UPLOADS}:${NAME}`]);
		// Private: no one else is ever shown it.
		expect(index.search({ owner: false, query: 'recipe' }).total).toBe(0);
		expect(await embedPending(index, env)).toMatchObject({ text: 3, images: 1 });
		// Selected on a table by its whole address, it finds the kettle and not itself.
		const found = await alike(index, env, { owner: true, seeds: [{ picture: `https://sandtable.place${assetSrc(NAME)}` }], limit: 2 });
		expect(found[0]?.key).toBe('readwise:tea');
		expect(found.map((hit) => hit.key)).not.toContain(`${UPLOADS}:${NAME}`);
		// And something else about tea finds the picture.
		const tea = await alike(index, env, { owner: true, seeds: [{ words: 'a pot of tea' }], limit: 3 });
		expect(tea.map((hit) => hit.key)).toContain(`${UPLOADS}:${NAME}`);
		expect(reads).toHaveLength(1);
	});

	test('in the drawer it is a picture, named for the table it was set down on', () => {
		const block = sourceBlock({ key: `${UPLOADS}:${NAME}`, source: UPLOADS, id: NAME, kind: 'image', title: 'Sketch', url: assetSrc(NAME), image: assetSrc(NAME), date: '2026-12-03', tags: [], places: ['Tea table'], private: true, highlights: 0, length: 0 });
		expect(block).toEqual({ kind: 'image', url: assetSrc(NAME), title: 'Sketch', meta: 'Uploaded · Tea table · 2026-12-03', image: assetSrc(NAME), icon: '🖼️' });
	});

	test('the page says what it kept, and the pictures already on a table are said once each', async () => {
		const sent: { url: string; body: unknown }[] = [];
		const send = (async (url: string, init: RequestInit) => { sent.push({ url, body: JSON.parse(String(init.body)) }); return new Response(null, { status: url.includes(OTHER) ? 404 : 202 }); }) as unknown as typeof fetch;
		expect(await noteUpload({ csrf: 't' }, assetSrc(NAME), 'x.png', send)).toBe(false);
		expect(await noteUpload({ csrf: 't', table: 'tbl' }, 'data:image/png;base64,AA', 'x.png', send)).toBe(false);
		expect(await noteUpload({ csrf: 't', table: 'tbl' }, assetSrc(NAME), 'x.png', send)).toBe(true);
		expect(sent).toEqual([{ url: assetSrc(NAME), body: { table: 'tbl', title: 'x.png' } }]);
		const kept = new Map<string, string>();
		const storage = { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) };
		const image = (name: string) => ({ type: 'image', props: { src: assetSrc(name), name: `${name.slice(0, 1)}.png` } });
		const editor = { getAssets: () => [image(NAME), image(OTHER), { type: 'image', props: { src: 'data:image/png;base64,AA', name: 'inline.png' } }, { type: 'bookmark', props: { src: 'https://example.com' } }] } as never;
		const noted: string[] = [];
		const note = (async (_keeper: unknown, src: string) => { noted.push(src); return !src.includes(OTHER); }) as typeof noteUpload;
		expect(await noteKeptFiles(editor, { csrf: 't', table: 'tbl' }, note, storage)).toBe(1);
		expect(noted).toEqual([assetSrc(NAME), assetSrc(OTHER)]);
		// The one that was kept isn't said again; the one that wasn't is tried next time.
		expect(await noteKeptFiles(editor, { csrf: 't', table: 'tbl' }, note, storage)).toBe(0);
		expect(noted.slice(2)).toEqual([assetSrc(OTHER)]);
	});
});
