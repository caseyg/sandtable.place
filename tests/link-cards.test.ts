import { describe, expect, test } from 'bun:test';
import { pageCard, unfurl } from '../src/lib/server/net/unfurl';
import { cardBlock, pastedLinks, pictureLink, plainLink } from '../src/lib/link-cards';
import { linkBlock } from '../src/lib/tables';

describe('pageCard', () => {
	test('Open Graph first, then the page’s own title and description', () => {
		const html = `<html><head><title>Plain title</title><meta name="description" content="About it"><meta property="og:title" content="The &amp; Title"><meta property="og:site_name" content="Site"><meta property="og:image" content="/pic.png"></head><body><meta property="og:title" content="Not this"></body></html>`;
		expect(pageCard(html, 'https://example.com/a')).toEqual({ url: 'https://example.com/a', title: 'The & Title', description: 'About it', site: 'Site', image: 'https://example.com/pic.png' });
	});

	test('a page with only a <title> still has one; long words are cut at a word', () => {
		const card = pageCard(`<title>\n  Just   this &#8212; here\n</title><meta name="twitter:description" content="${'word '.repeat(100)}">`, 'https://e.com/');
		expect(card.title).toBe('Just this — here');
		expect(card.description!.length).toBeLessThanOrEqual(301);
		expect(card.description!.endsWith('word…')).toBe(true);
	});

	test('nothing named, nothing said', () => {
		expect(pageCard('<html><body>hi</body></html>', 'https://e.com/')).toEqual({ url: 'https://e.com/' });
	});

	test('only HTML is read, and only over https', async () => {
		const seen: string[] = [];
		const fetcher = async (url: string) => { seen.push(url); return new Response('<title>T</title>', { headers: { 'content-type': 'text/html' } }); };
		expect((await unfurl('http://example.com/x', fetcher))?.title).toBe('T');
		expect(seen).toEqual(['https://example.com/x']);
		expect(await unfurl('https://example.com/f.pdf', async () => new Response('%PDF', { headers: { 'content-type': 'application/pdf' } }))).toBeNull();
		expect(await unfurl('ftp://example.com/', fetcher)).toBeNull();
	});
});

describe('link cards', () => {
	test('a link block takes its page’s title, site and description', () => {
		const block = linkBlock('https://example.com/post/1')!;
		expect(block.title).toBe('example.com/post/1');
		expect(cardBlock(block, { url: block.url, title: 'A post', site: 'Example', description: 'Words' })).toMatchObject({ title: 'A post', meta: 'Example', excerpt: 'Words', url: block.url, image: block.image });
		expect(cardBlock(block, { url: block.url })).toBeNull();
	});

	test('a link from a page’s pieces shows the picture its page shares, as a saved page’s card does', () => {
		const block = { ...linkBlock('https://agentskills.io/')!, title: 'Agent Skills' };
		expect(plainLink(block)).toBe(true);
		const card = cardBlock(block, { url: block.url, title: 'Agent Skills: a format for agents', site: 'Agent Skills', image: 'https://agentskills.io/og.png' });
		expect(card).toMatchObject({ title: 'Agent Skills: a format for agents', meta: 'Agent Skills', image: 'https://agentskills.io/og.png' });
		// A page with a picture but no title still gives its picture.
		expect(cardBlock(block, { url: block.url, image: 'https://agentskills.io/og.png' })).toMatchObject({ title: 'Agent Skills', image: 'https://agentskills.io/og.png' });
		// A picture chosen already (a card, a saved thing, a picture of its own) is left alone.
		expect(cardBlock({ ...block, image: 'https://cdn.example.com/mine.jpg' }, { url: block.url, title: 'T', image: 'https://agentskills.io/og.png' })?.image).toBe('https://cdn.example.com/mine.jpg');
		expect(plainLink({ ...block, form: 'card' })).toBe(false);
		expect(plainLink({ ...block, ref: 'raindrop:1' })).toBe(false);
		expect(plainLink({ ...block, kind: 'raindrop' })).toBe(false);
	});

	test('picture links, by their address', () => {
		expect(pictureLink('https://e.com/a/b.PNG?x=1')).toBe(true);
		expect(pictureLink('https://e.com/a/page')).toBe(false);
		expect(pictureLink('data:image/png;base64,xx')).toBe(false);
	});

	test('pasted text that is only links', () => {
		expect(pastedLinks('https://a.com\nhttps://b.com  https://a.com')).toEqual(['https://a.com/', 'https://b.com/']);
		expect(pastedLinks('see https://a.com')).toBeNull();
	});
});
