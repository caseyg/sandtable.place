/**
 * The sandbox: sample saves from every kind of source, for anyone to explore Sandpile with before
 * linking their own, like Stripe's test mode. One shared, published key reads them
 * (`SANDBOX_KEY`); it reads nothing else, and can't process links or write anything.
 *
 * The saves live in their own store (`SANDBOX_OWNER`), put there the first time the key is used
 * after `SANDBOX_VERSION` changes, with their likeness worked out so search by meaning and
 * "similar" work too. The words are short descriptions written for the sandbox, not copies.
 */
import type { SourceDocument } from '../sources/types';

export { SANDBOX_KEY } from '../../pile-sandbox';
export const SANDBOX_OWNER = 'sandbox:v1';
export const SANDBOX_VERSION = '2026-12-15.1';
/** Its private samples show too, so what a token with consent sees can be tried. */
export const SANDBOX_SOURCES = ['arena', 'bluesky', 'mastodon', 'raindrop', 'readwise', 'websites', 'bookmarks', 'uploads'];

const at = (day: string) => `${day}T15:00:00.000Z`;
type Sample = Omit<SourceDocument, 'tags' | 'places'> & { tags?: string[]; places?: string[] };
const sample = (one: Sample): SourceDocument => ({ tags: [], places: [], ...one });

export const SANDBOX_DOCS: SourceDocument[] = [
	// Are.na: channels of found things
	sample({ source: 'arena', id: 's-ar-1', kind: 'link', title: 'Calm Technology', url: 'https://calmtech.com/', site: 'calmtech.com', author: 'Amber Case', places: ['Quiet interfaces'], created: at('2026-12-12'), private: false, text: 'Principles for technology that informs without demanding attention: use the periphery, amplify the best of people and machines, and work even when it fails.' }),
	sample({ source: 'arena', id: 's-ar-2', kind: 'link', title: 'The Coming Age of Calm Technology', url: 'https://calmtech.com/papers/coming-age-calm-technology.html', site: 'calmtech.com', author: 'Mark Weiser and John Seely Brown', places: ['Quiet interfaces'], created: at('2026-12-02'), private: false, text: 'An essay from Xerox PARC arguing that as computers multiply, the scarce thing becomes attention, and good design moves information between the center and the edge of awareness.' }),
	sample({ source: 'arena', id: 's-ar-3', kind: 'image', title: 'Ryōan-ji rock garden', url: 'https://en.wikipedia.org/wiki/Ry%C5%8Dan-ji', site: 'wikipedia.org', places: ['Gardens', 'Sand'], created: at('2026-11-28'), private: false, text: 'Fifteen stones in raked white gravel, arranged so that from any seat on the veranda one of them is always hidden.' }),
	sample({ source: 'arena', id: 's-ar-4', kind: 'link', title: 'Sand table (military)', url: 'https://en.wikipedia.org/wiki/Sand_table', site: 'wikipedia.org', places: ['Sand', 'Maps'], created: at('2026-11-20'), private: false, text: 'A tray of sand shaped into terrain, used for planning and teaching: everyone stands around the same model and moves pieces on it together.' }),
	sample({ source: 'arena', id: 's-ar-5', kind: 'link', title: 'Memex', url: 'https://en.wikipedia.org/wiki/Memex', site: 'wikipedia.org', places: ['Tools for thought'], created: at('2026-11-14'), private: false, text: 'Vannevar Bush’s imagined desk that stores a person’s books, records and notes, and lets them tie any two together into trails to follow later.' }),
	sample({ source: 'arena', id: 's-ar-6', kind: 'link', title: 'Zettelkasten', url: 'https://en.wikipedia.org/wiki/Zettelkasten', site: 'wikipedia.org', places: ['Tools for thought'], created: at('2026-10-30'), private: false, text: 'A slip box of small notes, each with an address, linked to one another so that ideas meet in unexpected ways.' }),

	// Bluesky: posts with links
	sample({ source: 'bluesky', id: 's-bs-1', kind: 'post', title: 'Your bookmarks are a search engine you haven’t built yet', url: 'https://bsky.app/profile/sandbox.example/post/1', site: 'bsky.app', author: '@sandbox.example', created: at('2026-12-14'), private: false, text: 'Every link I ever saved was one I thought was good. Search over only those would beat any search engine for the things I care about.' }),
	sample({ source: 'bluesky', id: 's-bs-2', kind: 'post', title: 'The AT Protocol, explained', url: 'https://atproto.com/guides/overview', site: 'atproto.com', author: '@sandbox.example', created: at('2026-12-09'), private: false, text: 'An overview of the protocol behind Bluesky: your posts live in a repository you can move between hosts, and anyone can build an app that reads them.' }),
	sample({ source: 'bluesky', id: 's-bs-3', kind: 'post', title: 'Gardens, not streams', url: 'https://bsky.app/profile/sandbox.example/post/3', site: 'bsky.app', author: '@sandbox.example', created: at('2026-11-30'), private: false, text: 'A timeline forgets everything after a day. A garden keeps what grew and lets you walk back through it.' }),
	sample({ source: 'bluesky', id: 's-bs-4', kind: 'post', title: 'Local-first software', url: 'https://www.inkandswitch.com/local-first/', site: 'inkandswitch.com', author: '@sandbox.example', created: at('2026-11-18'), private: false, text: 'Ink & Switch on software where your data lives on your own devices first, syncs when it can, and outlives the company that made the app.' }),

	// Mastodon: the Fediverse
	sample({ source: 'mastodon', id: 's-ma-1', kind: 'post', title: 'What is the Fediverse?', url: 'https://jointhefediverse.net/', site: 'jointhefediverse.net', author: '@sandbox@mastodon.example', created: at('2026-12-13'), private: false, text: 'Many independent servers that speak one protocol, so people on any of them can follow and reply to each other.' }),
	sample({ source: 'mastodon', id: 's-ma-2', kind: 'post', title: 'Thread: keeping a commonplace book online', url: 'https://mastodon.example/@sandbox/2', site: 'mastodon.example', author: '@sandbox@mastodon.example', created: at('2026-12-05'), private: false, text: 'I copy one good passage a day into a plain text file. Ten years in, it is the most useful thing I own.' }),
	sample({ source: 'mastodon', id: 's-ma-3', kind: 'post', title: 'ActivityPub', url: 'https://www.w3.org/TR/activitypub/', site: 'w3.org', author: '@sandbox@mastodon.example', created: at('2026-11-22'), private: false, text: 'The W3C standard for social networking between servers: inboxes, outboxes, and activities like Follow, Like and Create.' }),

	// Raindrop: bookmarks in collections
	sample({ source: 'raindrop', id: 's-rd-1', kind: 'link', title: 'As We May Think', url: 'https://www.theatlantic.com/magazine/archive/1945/07/as-we-may-think/303881/', site: 'theatlantic.com', author: 'Vannevar Bush', tags: ['hypertext', 'history'], places: ['Reading'], created: at('2026-12-11'), private: false, text: 'The 1945 essay that imagined the memex and associative trails through a personal library.' }),
	sample({ source: 'raindrop', id: 's-rd-2', kind: 'link', title: 'Cloudflare Workers', url: 'https://developers.cloudflare.com/workers/', site: 'cloudflare.com', tags: ['hosting', 'serverless'], places: ['Tools'], created: at('2026-12-08'), private: false, text: 'Run code close to every visitor, with storage, queues and AI models beside it.' }),
	sample({ source: 'raindrop', id: 's-rd-3', kind: 'link', title: 'Obsidian', url: 'https://obsidian.md/', site: 'obsidian.md', tags: ['notes', 'markdown'], places: ['Tools'], created: at('2026-12-01'), private: false, text: 'A note app over a folder of Markdown files that stay yours, with links between notes and a graph of them.' }),
	sample({ source: 'raindrop', id: 's-rd-4', kind: 'link', title: 'IndieWeb: own your data', url: 'https://indieweb.org/own_your_data', site: 'indieweb.org', tags: ['indieweb', 'data ownership'], places: ['Reading'], created: at('2026-11-25'), private: false, text: 'Publish on your own site first, then share copies elsewhere, so what you make is never held by a silo.' }),
	sample({ source: 'raindrop', id: 's-rd-5', kind: 'link', title: 'Birthday gift ideas', url: 'https://example.com/gift-list', site: 'example.com', tags: ['personal'], places: ['Unsorted'], created: at('2026-11-12'), private: true, text: 'A private bookmark: shown only to tokens that were given Raindrop’s private saves.' }),

	// Readwise and Reader: articles with highlights
	sample({ source: 'readwise', id: 's-rw-1', kind: 'article', title: 'The Garden and the Stream: A Technopastoral', url: 'https://hapgood.us/2015/10/17/the-garden-and-the-stream-a-technopastoral/', site: 'hapgood.us', author: 'Mike Caulfield', places: ['Archive'], created: at('2026-12-10'), private: true, text: 'An essay contrasting the stream, where things are posted and pass by, with the garden, where ideas are connected and tended over time.', highlights: [{ id: 'h1', text: 'The Garden is the web as topology. The web as space.', note: 'Why saved links should be a place, not a feed.' }] }),
	sample({ source: 'readwise', id: 's-rw-2', kind: 'article', title: 'Augmenting Human Intellect', url: 'https://www.dougengelbart.org/content/view/138', site: 'dougengelbart.org', author: 'Douglas Engelbart', places: ['Shortlist'], created: at('2026-12-03'), private: false, text: 'Engelbart’s 1962 framework for tools that raise a person’s capability to approach complex problems.', highlights: [{ id: 'h2', text: 'increasing the capability of a man to approach a complex problem situation' }] }),
	sample({ source: 'readwise', id: 's-rw-3', kind: 'book', title: 'How to Do Nothing', url: 'https://www.penguinrandomhouse.com/books/600671/how-to-do-nothing-by-jenny-odell/', site: 'penguinrandomhouse.com', author: 'Jenny Odell', places: ['Books'], created: at('2026-11-16'), private: true, text: 'A book about resisting the attention economy by paying attention to place, birds and each other.', highlights: [{ id: 'h3', text: 'attention is our most precious resource', note: 'Pairs with Calm Technology.' }] }),

	// Websites: a person's own site
	sample({ source: 'websites', id: 's-ws-1', kind: 'article', title: 'Notes on a personal search engine', url: 'https://example.org/notes/personal-search', site: 'example.org', author: 'Sandbox Person', places: ['example.org'], created: at('2026-12-07'), private: false, text: 'Searching only the links I trusted enough to save gives better answers than searching the whole web: no spam, no ads, and my own words beside them.' }),
	sample({ source: 'websites', id: 's-ws-2', kind: 'article', title: 'Leaving the silos, slowly', url: 'https://example.org/notes/leaving-silos', site: 'example.org', author: 'Sandbox Person', places: ['example.org'], created: at('2026-11-19'), private: false, text: 'Exporting ten years of saves from five services and putting them in one place I can search, remix and keep.' }),

	// Browser bookmarks
	sample({ source: 'bookmarks', id: 's-bm-1', kind: 'link', title: 'MDN Web Docs', url: 'https://developer.mozilla.org/', site: 'developer.mozilla.org', places: ['Bookmarks bar / Reference'], created: at('2026-10-02'), private: true, text: 'Documentation for the web platform: HTML, CSS, JavaScript and the browser’s APIs.' }),
	sample({ source: 'bookmarks', id: 's-bm-2', kind: 'link', title: 'Are.na', url: 'https://www.are.na/', site: 'are.na', places: ['Bookmarks bar / Tools'], created: at('2026-09-14'), private: true, text: 'A place to collect and connect ideas in channels, made by a small independent team.' }),

	// A picture someone uploaded
	sample({ source: 'uploads', id: 's-up-1', kind: 'image', title: 'Whiteboard: what should a pile hold?', url: 'https://example.org/uploads/whiteboard.jpg', site: 'Uploads', places: ['Planning'], created: at('2026-12-06'), private: true, text: 'A photographed whiteboard listing links, posts, books, highlights and pictures, with arrows to search, similar and export.' })
];
