/**
 * Where a block came from, to open it there: the Are.na block, the Bluesky or Mastodon post, the
 * Reader document or Readwise book, or for anything else the page it links to, named by its site.
 * The site's own pages have none.
 */
import type { Block } from './tables';

export interface BlockOrigin { url: string; name: string }

/** Services named as people know them, by host. */
const NAMES: Record<string, string> = {
	'are.na': 'Are.na',
	'bsky.app': 'Bluesky',
	'raindrop.io': 'Raindrop',
	'app.raindrop.io': 'Raindrop',
	'read.readwise.io': 'Reader',
	'readwise.io': 'Readwise',
	'youtube.com': 'YouTube',
	'youtu.be': 'YouTube',
	'vimeo.com': 'Vimeo',
	'github.com': 'GitHub',
	'wikipedia.org': 'Wikipedia'
};

const OWN_HOSTS = new Set(['sandtable.place']);

/** A Readwise ref as the page for it there. */
function readwiseOrigin(ref: string | undefined): BlockOrigin | null {
	const match = /^readwise:(document|book|highlight):([0-9a-z]{1,40})$/.exec(ref ?? '');
	if (!match) return null;
	const [, kind, id] = match;
	if (kind === 'document') return { url: `https://read.readwise.io/read/${id}`, name: 'Reader' };
	if (kind === 'book') return { url: `https://readwise.io/bookreview/${id}`, name: 'Readwise' };
	return { url: `https://readwise.io/open/${id}`, name: 'Readwise' };
}

export function siteName(hostname: string): string {
	const host = hostname.toLowerCase().replace(/^www\./, '');
	return NAMES[host] ?? NAMES[host.split('.').slice(-2).join('.')] ?? host;
}

export function blockOrigin(block: Pick<Block, 'url' | 'ref'> | undefined | null): BlockOrigin | null {
	if (!block) return null;
	const saved = readwiseOrigin(block.ref);
	if (saved) return saved;
	let url: URL;
	try {
		url = new URL(block.url);
	} catch {
		return null;
	}
	if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
	const host = url.hostname.toLowerCase().replace(/^www\./, '');
	if (OWN_HOSTS.has(host)) return null;
	// A passage's link to the words in it opens the page itself.
	url.hash = url.hash.startsWith('#:~:') ? '' : url.hash;
	return { url: url.href, name: siteName(host) };
}
