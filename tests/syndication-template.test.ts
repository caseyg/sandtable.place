import { describe, expect, test } from 'bun:test';
import { DEFAULT_TEMPLATE, renderTemplate, templateProblem, usableTemplates } from '../src/lib/syndication-template';
import { readTemplates, writeTemplates } from '../src/lib/server/publishing/syndication-templates';
import { syndicationText } from '../src/lib/server/publishing/syndication';
import { characterCount } from '../src/lib/social-text';

const link = 'https://example.com/2026/11/29/note/';
const long = 'word '.repeat(200).trim();

describe('a template', () => {
	test('by default sends a short note as itself, with no link', () => {
		expect(renderTemplate(DEFAULT_TEMPLATE, { text: 'Which cinnamon is festive?', link }, 'bluesky')).toBe('Which cinnamon is festive?');
		expect(renderTemplate(DEFAULT_TEMPLATE, { text: 'Which cinnamon is festive?', link }, 'mastodon')).toBe('Which cinnamon is festive?');
		expect(renderTemplate(DEFAULT_TEMPLATE, { title: 'Writing again', text: 'It has been a while.', link }, 'bluesky')).toBe('Writing again\n\nIt has been a while.');
	});
	test('by default ends a post too long to fit with the way to the rest', () => {
		for (const service of ['bluesky', 'mastodon'] as const) {
			const copy = renderTemplate(DEFAULT_TEMPLATE, { text: long, link }, service)!;
			expect(copy.endsWith(`…\n\n${link}`)).toBe(true);
			expect(characterCount(copy, service)).toBeLessThanOrEqual(service === 'bluesky' ? 300 : 500);
			// As much of the text as fits: one more word would not.
			expect(characterCount(copy, service)).toBeGreaterThan((service === 'bluesky' ? 300 : 500) - 6);
		}
	});
	test('{link} is always there and {more} only when the text is cut', () => {
		expect(renderTemplate('{text}\n\n{link}', { text: 'Hello', link }, 'mastodon')).toBe(`Hello\n\n${link}`);
		expect(renderTemplate('{text} {more}', { text: 'Hello', link }, 'mastodon')).toBe('Hello');
		expect(renderTemplate('{title} {text}\n\n{more} {link}', { text: 'Hello', link }, 'mastodon')).toBe(`Hello\n\n${link}`);
		expect(renderTemplate('New post: {title} {link}', { title: 'Writing again', text: long, link }, 'bluesky')).toBe(`New post: Writing again ${link}`);
	});
	test('a post with nothing for the template to show goes out as its address', () => {
		expect(renderTemplate(DEFAULT_TEMPLATE, { text: '', link }, 'bluesky')).toBe(link);
	});
	test('that cannot fit even without the text is refused', () => {
		expect(renderTemplate(`${'x'.repeat(400)} {text}`, { text: 'Hello', link }, 'bluesky')).toBeNull();
	});
	test('needs a place to fill and a sensible length', () => {
		expect(templateProblem('{text}')).toBe('');
		expect(templateProblem('Hello')).not.toBe('');
		expect(templateProblem(`{text}${'x'.repeat(500)}`)).not.toBe('');
		expect(usableTemplates({ bluesky: 'Hello', mastodon: '{text} {link}' })).toEqual({ bluesky: DEFAULT_TEMPLATE, mastodon: '{text} {link}' });
		expect(usableTemplates(null)).toEqual({ bluesky: DEFAULT_TEMPLATE, mastodon: DEFAULT_TEMPLATE });
	});
});

describe('saved templates', () => {
	function bucket() {
		const files = new Map<string, string>();
		return { files, bucket: { async get(key: string) { const data = files.get(key); return data === undefined ? null : { json: async () => JSON.parse(data) }; }, async put(key: string, data: string) { files.set(key, data); } } as unknown as R2Bucket };
	}
	test('are the defaults until saved, and an emptied one goes back to the default', async () => {
		const { bucket: state } = bucket();
		expect(await readTemplates(state)).toEqual({ bluesky: DEFAULT_TEMPLATE, mastodon: DEFAULT_TEMPLATE });
		expect(await readTemplates(undefined)).toEqual({ bluesky: DEFAULT_TEMPLATE, mastodon: DEFAULT_TEMPLATE });
		expect(await writeTemplates(state, { bluesky: '{text}\r\n\r\n{link}', mastodon: '  ' })).toEqual({ templates: { bluesky: '{text}\n\n{link}', mastodon: DEFAULT_TEMPLATE } });
		expect(await readTemplates(state)).toEqual({ bluesky: '{text}\n\n{link}', mastodon: DEFAULT_TEMPLATE });
	});
	test('are refused when one has no place to fill, leaving what was saved', async () => {
		const { bucket: state, files } = bucket();
		expect(await writeTemplates(state, { bluesky: 'Hello', mastodon: '{text}' })).toHaveProperty('error');
		expect(files.size).toBe(0);
	});
});

describe('the copy that is sent', () => {
	const post = { url: link, text: 'Which cinnamon is festive?', published: '2026-11-29T13:39:13-05:00', idempotencyKey: 'a' };
	test('has no link unless the template asks for one', () => {
		expect(syndicationText(post, 300, 3000, 'bluesky')).toBe('Which cinnamon is festive?');
		expect(syndicationText({ ...post, template: '{text}\n\n{link}' }, 500, Infinity, 'mastodon')).toBe(`Which cinnamon is festive?\n\n${link}`);
	});
	test('is the reviewed draft when there is one, whatever the template', () => {
		expect(syndicationText({ ...post, draft: 'As reviewed', template: '{text}\n\n{link}' }, 300, 3000, 'bluesky')).toBe('As reviewed');
	});
});
