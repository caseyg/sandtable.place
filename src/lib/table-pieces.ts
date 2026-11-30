import { blockKey, linkBlock, linkKey, type Block } from './tables';

/*
 * Pieces of a page to set out on a table on their own: its pictures, the social posts it shows
 * (and the links, link cards and quoted posts in them), and its paragraphs. This site's pages are read in the browser as the site renders them; other
 * sites' pages are read on the server, through defuddle, which keeps an article's main text.
 */

const MAX_PIECES = 80;
const MIN_PARAGRAPH = 40;
const MAX_EXCERPT = 600;

/** The site page a block's pieces come from, or null for books (drawn in the browser), links and other sites. */
export function piecesPath(block: Pick<Block, 'kind' | 'url'>, wikiHref: (url: string) => string | null = () => null): string | null {
	if (block.kind === 'wiki') return wikiHref(block.url);
	// A piece's pieces are its page's.
	if ((block.kind === 'post' || block.kind === 'image' || block.kind === 'quote') && block.url.startsWith('/') && !block.url.startsWith('/library')) return block.url.split('#')[0];
	return null;
}

/** The channel an are.na address is of (`are.na/<owner>/<channel>`), by its slug; null for a block or any other page there. */
export function arenaChannelSlug(address: string): string | null {
	try {
		const url = new URL(address);
		if (!/^(www\.)?are\.na$/i.test(url.hostname)) return null;
		const [owner, channel, ...rest] = url.pathname.split('/').filter(Boolean);
		return owner && channel && !rest.length && owner !== 'block' ? decodeURIComponent(channel) : null;
	} catch {
		return null;
	}
}

/** The block an are.na address is of (`are.na/block/<id>`), by its id; null for any other page there. */
export function arenaBlockId(address: string): string | null {
	try {
		const url = new URL(address);
		return /^(www\.)?are\.na$/i.test(url.hostname) ? /^\/block\/(\d+)\/?$/.exec(url.pathname)?.[1] ?? null : null;
	} catch {
		return null;
	}
}

/** The web page a link's pieces come from: links, Raindrop and Are.na blocks, and pieces taken from them. */
export function remotePiecesUrl(block: Pick<Block, 'kind' | 'url'>): string | null {
	// A Bluesky or Mastodon post taken out of a page is read where it was posted.
	if (!['link', 'raindrop', 'arena', 'image', 'quote', 'post'].includes(block.kind)) return null;
	try {
		const url = new URL(block.url);
		if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
		if (url.hostname === 'caseyagollan.com' || url.hostname === 'www.caseyagollan.com') return null;
		url.hash = '';
		// An are.na page is an app's shell, placeholder words until its script runs: nothing to take from it.
		// A channel's pieces are its blocks, and a block's are those of the page it saved (or its own words), asked of Are.na itself.
		if (/^(www\.)?are\.na$/i.test(url.hostname)) return arenaChannelSlug(url.href) || arenaBlockId(url.href) ? url.href : null;
		return url.href;
	} catch {
		return null;
	}
}

const squash = (text: string | null | undefined) => (text ?? '').replace(/\u00ad/g, '').replace(/\s+/g, ' ').trim();

/** A link to a page that scrolls to and highlights a passage, by its first few words. */
export function passageUrl(path: string, text: string): string {
	const start = squash(text).split(' ').slice(0, 8).join(' ');
	return `${path}#:~:text=${encodeURIComponent(start).replace(/-/g, '%2D')}`;
}

/** A height that fits a quote's words at the width it is set out at, in whole steps of the table's 20px grid. */
export function quoteSize(excerpt: string): { w: number; h: number } {
	const lines = Math.ceil(excerpt.length / 34);
	return { w: 300, h: Math.min(460, Math.max(140, Math.ceil((64 + lines * 25) / 20) * 20)) };
}

/** A picture's address as a block keeps it: this site's own pictures as site paths, others' whole. */
function pictureUrl(src: string, origin: string, local = true): string | undefined {
	try {
		const url = new URL(src, origin);
		if (local && url.origin === origin) return url.pathname + url.search;
		return url.protocol === 'https:' ? url.href : undefined;
	} catch {
		return undefined;
	}
}

const SOURCE_ICON: [RegExp, string][] = [
	[/bsky\.app|bsky\.social/, '🦋'],
	[/mastodon|social\.|\/@/, '🐘']
];

const socialIcon = (url: string) => SOURCE_ICON.find(([pattern]) => pattern.test(url))?.[1] ?? '💬';

/** A link's own words, unless they are its address again, cut short as Bluesky shows it. */
const linkWords = (text: string) => (/^(https?:\/\/|www\.)|^[^\s/]+\.[a-z]{2,}(\/\S*)?(…|\.\.\.)?$/i.test(text) ? '' : text);

/**
 * What a social post leads to, in the post's order: the links in its words, its link card, and the
 * posts it quotes (with theirs). `body` is the post's content as the site draws it (`SocialPost`'s
 * body, or `renderSocialSnapshotBody`). People it mentions, its hashtags and its pictures are no links.
 */
export function socialLinks(body: Element, origin: string, local = true): Block[] {
	const address = (element: Element) => {
		try {
			const url = new URL(element.getAttribute('href') ?? '', origin);
			return url.protocol === 'https:' || url.protocol === 'http:' ? url : null;
		} catch {
			return null;
		}
	};
	// A link card says more about its page than the link in the words does: both read as the card.
	const cards = new Map<string, Pick<Block, 'title' | 'excerpt' | 'image'>>();
	for (const card of Array.from(body.querySelectorAll('a.social-link-preview'))) {
		const url = address(card);
		if (!url) continue;
		const picture = card.querySelector('img')?.getAttribute('src');
		cards.set(linkKey(url.href), {
			title: squash(card.querySelector('strong')?.textContent),
			excerpt: squash(card.querySelector('.social-link-preview-description')?.textContent).slice(0, MAX_EXCERPT) || undefined,
			image: picture ? pictureUrl(picture, origin, local) : undefined
		});
	}
	const quoted = (quote: Element) => quote.querySelector('footer a[href]');
	const quotes = new Set(Array.from(body.querySelectorAll('blockquote.social-snapshot'), (quote) => { const url = quoted(quote) && address(quoted(quote)!); return url ? linkKey(url.href) : ''; }));

	const found: Block[] = [];
	const seen = new Set<string>();
	const add = (block: Block) => {
		const key = linkKey(block.url);
		if (seen.has(key)) return;
		seen.add(key);
		found.push(block);
	};
	for (const element of Array.from(body.querySelectorAll('a[href], blockquote.social-snapshot'))) {
		if (element.matches('blockquote')) {
			const url = quoted(element) && address(quoted(element)!);
			const author = squash(element.querySelector('.social-author-name')?.textContent);
			const words = squash(element.querySelector('.social-post-content')?.textContent);
			if (!url || !author) continue;
			add({ kind: 'post', url: url.href, title: author, meta: squash(element.querySelector('.social-author-handle')?.textContent) || undefined, excerpt: words.slice(0, MAX_EXCERPT) || undefined, icon: socialIcon(url.href) });
			continue;
		}
		// Who a quoted post is by, when it was posted and where: its own details, not what it links to.
		const quote = element.closest('blockquote.social-snapshot');
		if (quote && element.closest('header, footer')?.parentElement === quote) continue;
		if (element.matches('.social-image-link, .social-video-link, .social-platform, .mention, .hashtag')) continue;
		const text = squash(element.textContent);
		if (/^[@#]/.test(text)) continue;
		const url = address(element);
		const link = url && linkBlock(url.href, local ? origin : undefined);
		// A quoted post is listed as the post it is, not also as a link to it.
		if (!url || !link || quotes.has(linkKey(url.href))) continue;
		const card = cards.get(linkKey(url.href));
		const title = card?.title || (element.matches('.social-link-preview') ? '' : linkWords(text)) || link.title;
		add({ ...link, title, ...(card?.excerpt ? { excerpt: card.excerpt } : {}), ...(card?.image ? { image: card.image } : {}) });
	}
	return found;
}

/** A passage of a page (by the address its quote has) and the links in its words, each with the words that carry it. */
export interface Passage {
	url: string;
	text: string;
	links: { words: string; block: Block }[];
}

/** The links in a passage's words: other pages, not places in this one, footnote marks or mail. */
function passageLinks(element: Element, path: string, origin: string, local: boolean): Passage['links'] {
	const here = linkKey(path.split('#')[0]);
	const links: Passage['links'] = [];
	const seen = new Set<string>();
	for (const anchor of Array.from(element.querySelectorAll('a[href]'))) {
		const words = squash(anchor.textContent);
		let url: URL;
		try {
			url = new URL(anchor.getAttribute('href') ?? '', new URL(path, origin));
		} catch {
			continue;
		}
		if ((url.protocol !== 'https:' && url.protocol !== 'http:') || !words || anchor.closest('sup')) continue;
		const link = linkBlock(url.href, local ? origin : undefined);
		const key = linkKey(link?.url ?? '');
		if (!link || key === here || seen.has(key)) continue;
		seen.add(key);
		links.push({ words, block: { ...link, title: linkWords(words) || link.title } });
	}
	return links;
}

/**
 * The links in the words of a quote taken from a page, given the page's `passages`: those of the
 * passage it was cut from, and of them the ones its own words still hold when it keeps only part.
 */
export function quoteLinks(quote: Pick<Block, 'url' | 'excerpt'>, passages: Passage[]): Block[] {
	const words = squash(quote.excerpt).replace(/(…|\.\.\.)$/, '');
	const passage = passages.find((one) => one.url === quote.url) ?? (words ? passages.find((one) => one.text.includes(words.slice(0, 80))) : undefined);
	if (!passage) return [];
	// A quote cut short at the list's length keeps its whole passage's links; one cut down by hand keeps what it shows.
	const whole = !words || words.length >= MAX_EXCERPT - 1 || words.length >= passage.text.length;
	return passage.links.filter((link) => whole || words.includes(link.words)).map((link) => link.block);
}

/** Reads the pieces out of a rendered page of this site. With `passages`, also lists each passage's links into it. */
export function piecesFrom(document: Document, path: string, origin: string, passages?: Passage[]): Block[] {
	const title = squash(document.querySelector('h1')?.textContent) || squash(document.title.split(' - ')[0]) || path;
	const root = document.querySelector('.e-content, .wiki-body') ?? document.querySelector('article');
	const scope = root?.closest('article.h-entry') ?? root?.closest('article') ?? root;
	if (!root || !scope) return [];
	return piecesIn(root, scope, { path, origin, title, passages });
}

/**
 * The pieces inside `root` (and social posts anywhere in `scope`). `path` is where a piece opens;
 * another site's pieces keep whole addresses (`local` false).
 */
export function piecesIn(root: Element, scope: Element, { path, origin, title, local = true, passages }: { path: string; origin: string; title: string; local?: boolean; passages?: Passage[] }): Block[] {
	const from = `From ${title}`;
	const pieces: Block[] = [];
	const seen = new Set<string>();
	const add = (block: Block) => {
		const key = blockKey(block);
		if (seen.has(key) || pieces.length >= MAX_PIECES) return;
		seen.add(key);
		pieces.push(block);
	};

	// What the post itself leads to, when the page draws it as a social card: listed after the posts above it in its thread.
	const own = root.closest('article.social-post') ?? (scope.matches('article.social-post') ? scope : null);
	const ownBody = own?.querySelector('.body');

	for (const element of Array.from(scope.querySelectorAll<HTMLElement>('article.social-post, img, p, blockquote, li'))) {
		// A post page may draw its own post as a social card around its content: that card is the page, not a post it shows.
		const outer = element.closest('article.social-post');
		const card = outer && !outer.contains(root) ? outer : null;
		if (card && card !== element) continue;
		if (!card && element.matches('article.social-post')) continue;
		if (card) {
			const author = squash(element.querySelector('.name')?.textContent);
			const words = squash(element.querySelector('.body')?.textContent);
			const link = element.querySelector<HTMLAnchorElement>('a.time')?.getAttribute('href');
			if (!author || !words) continue;
			const url = link ? new URL(link, origin) : null;
			const href = url ? (url.origin === origin ? url.pathname + url.hash : url.href) : path;
			const handle = squash(element.querySelector('.handle')?.textContent);
			const icon = socialIcon(url?.href ?? '');
			const picture = element.querySelector<HTMLImageElement>('.body img');
			add({ kind: 'post', url: href, title: author, meta: handle || undefined, excerpt: words.slice(0, MAX_EXCERPT), image: picture ? pictureUrl(picture.getAttribute('src') ?? '', origin) : undefined, icon });
			const body = element.querySelector('.body');
			if (body) for (const link of socialLinks(body, origin, local)) add(link);
			continue;
		}
		// A photo post's pictures sit beside its words, not in them; the author's avatar is no piece.
		const photo = element.matches('img.u-photo') && !element.closest('.h-card, .p-author, .avatar');
		if (!root.contains(element) && !photo) continue;
		if (element.matches('img')) {
			const image = pictureUrl(element.getAttribute('src') ?? '', origin, local);
			const size = Number(element.getAttribute('width')) || Infinity;
			if (!image || size < 48 || element.closest('.avatar')) continue;
			const caption = squash(element.closest('figure')?.querySelector('figcaption')?.textContent) || squash(element.getAttribute('alt'));
			add({ kind: 'image', url: caption ? passageUrl(path, caption) : path, title: caption || title, meta: caption ? from : undefined, image });
			continue;
		}
		// A list item holding a paragraph is read by that paragraph; a quotation's paragraphs stay together.
		if (element.matches('li') && element.querySelector('p')) continue;
		if (element.matches('p') && element.parentElement?.closest('blockquote')) continue;
		if (element.closest('figcaption')) continue;
		const words = squash(element.textContent);
		if (words.length < MIN_PARAGRAPH) continue;
		const quote: Block = { kind: 'quote', url: passageUrl(path, words), title, excerpt: words.slice(0, MAX_EXCERPT) };
		add(quote);
		const links = passages ? passageLinks(element, path, origin, local) : [];
		if (links.length) passages!.push({ url: quote.url, text: words, links });
	}
	if (ownBody) for (const link of socialLinks(ownBody, origin, local)) add(link);
	return pieces;
}

/** A page as it was read: its pieces, and the links in each of its passages. */
interface PageRead {
	pieces: Block[];
	passages: Passage[];
	/** The page couldn't be read: nothing was found because nothing was looked through. */
	failed?: boolean;
}

const cache = new Map<string, Promise<PageRead>>();
const NOTHING: PageRead = { pieces: [], passages: [] };
const UNREAD: PageRead = { ...NOTHING, failed: true };

/** A page that couldn't be read, as `blockPieces` tells it: not the same as a page with nothing to take. */
export class PiecesUnread extends Error {}

function readPage(block: Pick<Block, 'kind' | 'url'>, wikiHref: (url: string) => string | null): Promise<PageRead> {
	const path = piecesPath(block, wikiHref);
	if (!path) return readRemote(block);
	let found = cache.get(path);
	if (!found) {
		found = fetch(path, { credentials: 'same-origin', headers: { accept: 'text/html' } })
			.then((response) => (response.ok ? response.text() : ''))
			.then((html) => {
				const passages: Passage[] = [];
				return html ? { pieces: piecesFrom(new DOMParser().parseFromString(html, 'text/html'), path, location.origin, passages), passages } : NOTHING;
			})
			.catch(() => NOTHING);
		found.then((page) => page.pieces.length || cache.delete(path));
		cache.set(path, found);
	}
	return found;
}

/** Another site's page, read on the server; empty when it can't be read. */
function readRemote(block: Pick<Block, 'kind' | 'url'>): Promise<PageRead> {
	const url = remotePiecesUrl(block);
	if (!url) return Promise.resolve(NOTHING);
	let found = cache.get(url);
	if (!found) {
		found = fetch(`/api/tables/pieces?url=${encodeURIComponent(url)}`, { credentials: 'same-origin' })
			.then((response): Promise<Partial<PageRead>> | Partial<PageRead> => (response.ok ? response.json() : UNREAD))
			.then((data: Partial<PageRead>) => ({ pieces: Array.isArray(data.pieces) ? data.pieces : [], passages: Array.isArray(data.passages) ? data.passages : [], ...(data.failed ? { failed: true } : {}) }))
			.catch(() => UNREAD);
		found.then((page) => page.pieces.length || cache.delete(url));
		cache.set(url, found);
	}
	return found;
}

/**
 * The pieces of the page a block shows, or an empty list when it has none to take apart. `wikiHref`
 * finds a cag.wiki page's place in the wiki browser (from `$lib/wiki/links`).
 */
export function pagePieces(block: Pick<Block, 'kind' | 'url'>, wikiHref: (url: string) => string | null): Promise<Block[]> {
	return readPage(block, wikiHref).then((page) => page.pieces);
}

/**
 * What the Add menu offers of a selected block: its page's pieces, each passage followed by the links
 * in it, and for a quote the links in its own words first, as further pieces of it. Another site's
 * page that couldn't be read is a `PiecesUnread`, so the menu can say so and offer to try again.
 */
export function blockPieces(block: Pick<Block, 'kind' | 'url' | 'excerpt'>, wikiHref: (url: string) => string | null): Promise<Block[]> {
	return readPage(block, wikiHref).then((page) => {
		if (page.failed) throw new PiecesUnread();
		const all = withLinks(page.pieces, page.passages);
		return block.kind === 'quote' ? [...quoteLinks(block, page.passages), ...all] : all;
	});
}

/** A page's pieces with each passage's links listed under it, as blocks of their own. */
export function withLinks(pieces: Block[], passages: Passage[]): Block[] {
	const links = new Map(passages.map((passage) => [passage.url, passage.links.map((link) => link.block)]));
	return pieces.flatMap((piece) => (piece.kind === 'quote' ? [piece, ...(links.get(piece.url) ?? [])] : [piece]));
}

/** The pieces whose words hold every word typed, for the Add menu's filter. */
export function siftPieces<T extends { block: Block }>(rows: T[], typed: string): T[] {
	const words = typed.toLowerCase().split(/\s+/).filter(Boolean);
	if (!words.length) return rows;
	return rows.filter(({ block }) => {
		const text = `${block.title} ${block.excerpt ?? ''} ${block.meta ?? ''} ${block.url}`.toLowerCase();
		return words.every((word) => text.includes(word));
	});
}

/** What the chat asks to pull out of a block's page. */
export interface PieceChoice {
	/** Its pictures; true if left out. */
	images?: boolean;
	/** Its passages (paragraphs, quotations, the social posts it shows); true if left out. */
	quotes?: boolean;
	/** The most of each kind to take; 4 pictures and 3 quotes if left out. */
	limit?: number;
	/** Words a piece's text must hold (any one of them), to take particular passages or pictures. */
	match?: string[];
}

const isQuote = (piece: Block) => piece.kind === 'quote' || piece.kind === 'post';
const pieceText = (piece: Block) => squash(`${piece.excerpt ?? ''} ${piece.kind === 'image' ? piece.title : ''}`);

/**
 * How quotable a passage is: a few sentences that stand on their own read best on a table. Short
 * scraps, walls of text, lists of links and lines that lean on what came before count less.
 */
export function quoteScore(text: string): number {
	const words = squash(text);
	const length = words.length;
	let score = length < 60 ? length / 60 : length <= 360 ? 1.5 : Math.max(0.3, 1.5 - (length - 360) / 400);
	if (/[.!?…”"’)]$/.test(words)) score += 0.4;
	if (/[“”"]/.test(words)) score += 0.3;
	if (/https?:\/\/|www\./.test(words)) score -= 0.6;
	if (/^(and|but|so|or|this|that|these|it|also|then)\b/i.test(words)) score -= 0.3;
	if (/^(posted|published|updated|share|subscribe|read more|tags?:|filed under|get new posts|follow along)/i.test(words)) score -= 1;
	return score;
}

/**
 * The pieces worth pulling out of a page, in the page's order: its first pictures, and its most
 * quotable passages (or those holding `match`). Also how many of each it left out.
 */
export function pickPieces(pieces: Block[], choice: PieceChoice = {}): { picked: Block[]; more: { images: number; quotes: number } } {
	const limit = Math.max(1, Math.min(12, Math.round(choice.limit ?? 0) || 0));
	const match = (choice.match ?? []).map((words) => squash(words).toLowerCase()).filter(Boolean);
	const matches = (piece: Block) => !match.length || match.some((words) => pieceText(piece).toLowerCase().includes(words));
	const images = choice.images === false ? [] : pieces.filter((piece) => piece.kind === 'image' && matches(piece));
	const quotes = choice.quotes === false ? [] : pieces.filter((piece) => isQuote(piece) && matches(piece));
	const imageCount = choice.limit ? limit : 4;
	const quoteCount = choice.limit ? limit : 3;
	const best = new Set(
		quotes
			.map((piece, index) => ({ piece, index, score: quoteScore(piece.excerpt ?? '') }))
			.sort((a, b) => b.score - a.score || a.index - b.index)
			.slice(0, quoteCount)
			.map(({ piece }) => piece)
	);
	const kept = new Set([...images.slice(0, imageCount), ...best]);
	return {
		picked: pieces.filter((piece) => kept.has(piece)),
		more: { images: Math.max(0, images.length - imageCount), quotes: Math.max(0, quotes.length - quoteCount) }
	};
}
