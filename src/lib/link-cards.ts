/**
 * Pasted links, drawn as what they are. A page's link block shows the title, the line about it and
 * the site its page gives (`/api/unfurl`) in place of its address; a link straight to a picture is
 * set down as the picture.
 */
import type { Block } from './tables';

/** What `/api/unfurl` answers of a page (`$lib/server/net/unfurl`). */
export interface LinkCard {
	url: string;
	title?: string;
	description?: string;
	site?: string;
	image?: string;
}

/** A link to a picture file, by its address. */
export function pictureLink(url: string): boolean {
	try {
		const address = new URL(url);
		return /^https?:$/.test(address.protocol) && /\.(png|jpe?g|gif|webp|avif|svg)$/i.test(address.pathname);
	} catch {
		return false;
	}
}

/**
 * Links among pasted words: the text is nothing but links, one or more, a line or a space apart.
 * Null when there are other words too (they are pasted as words).
 */
export function pastedLinks(text: string): string[] | null {
	const parts = text.trim().split(/\s+/).filter(Boolean);
	if (!parts.length) return null;
	const links: string[] = [];
	for (const part of parts) {
		try {
			const url = new URL(part);
			if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
			if (!links.includes(url.href)) links.push(url.href);
		} catch {
			return null;
		}
	}
	return links;
}

/** A screenshot the site takes of a page, as a plain link block starts out showing (`linkBlock`). */
export const isScreenshotSrc = (image: string | undefined) => !image || image.startsWith('/api/screenshot?');

/** A link block that is only an address yet: a plain link, not a card, a clipping or a saved thing, showing at most a screenshot. */
export const plainLink = (block: Pick<Block, 'kind' | 'url' | 'image' | 'form' | 'ref'>) => block.kind === 'link' && !block.form && !block.ref && /^https?:\/\//i.test(block.url) && isScreenshotSrc(block.image);

/**
 * A plain link block with what its page says of itself: its title, the line about it, its site, and
 * the picture it shares in place of a screenshot, as a saved page's card shows. Null when the page
 * said nothing new.
 */
export function cardBlock(block: Block, card: LinkCard): Block | null {
	if (block.kind !== 'link' || (!card.title && !card.image)) return null;
	const picture = card.image && isScreenshotSrc(block.image) ? card.image : undefined;
	return {
		...block,
		...(card.title ? { title: card.title } : {}),
		...(card.site ? { meta: card.site } : {}),
		...(card.description ? { excerpt: card.description } : {}),
		...(picture ? { image: picture } : {})
	};
}

/** What a page says of itself, asked of the site. Null when it couldn't be read, or nobody is signed in to ask. */
export async function linkCard(url: string, send: typeof fetch = fetch): Promise<LinkCard | null> {
	if (!/^https?:\/\//i.test(url)) return null;
	try {
		const response = await send(`/api/unfurl?url=${encodeURIComponent(url)}`, { credentials: 'same-origin' });
		if (!response.ok) return null;
		return (await response.json()) as LinkCard;
	} catch {
		return null;
	}
}
