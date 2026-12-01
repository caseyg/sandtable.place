/**
 * Which pages on a table a page links to, and which link to it, from the links kept with each page's
 * text in the person's copy: what live mode joins a new save to. One look in the index for the new
 * page and one for the rest; the new page's own page is read first only when it is a thin link
 * whose page hasn't been read yet (a Raindrop bookmark just saved), as the next round would have.
 */
import { linkedWith, LINKED_OTHERS_MAX } from '../../page-links';
import { addressForms } from './send';
import type { SourceIndex } from './index';
import type { PageText } from './sync';

export async function linkedOnTable(
	index: SourceIndex,
	url: string,
	others: string[],
	read?: (url: string, isPublic: boolean) => Promise<PageText | null>
): Promise<{ to: string[]; from: string[] }> {
	const asked = others.filter((other) => typeof other === 'string' && other.length <= 2000 && other !== url).slice(0, LINKED_OTHERS_MAX);
	if (!asked.length || url.length > 2000) return { to: [], from: [] };
	let mine = index.pagesAt(addressForms(url));
	// Only just saved: its page is read now, once (marked as tried first, as `fillThin` does), instead of at the next round.
	const unread = read && !mine.some((page) => page.links.length) ? mine.find((page) => page.unread) : undefined;
	if (unread && read) {
		index.fill(unread.key, null);
		const page = await read(unread.url, !unread.private).catch(() => null);
		if (page?.text) {
			index.fill(unread.key, page);
			mine = index.pagesAt(addressForms(url));
		}
	}
	const formsOf = new Map(asked.map((other) => [other, addressForms(other)]));
	const kept = index.pagesAt([...formsOf.values()].flat());
	const linksAt = new Map<string, string[]>();
	for (const page of kept) for (const address of [page.url, page.openUrl]) if (address) linksAt.set(address, [...(linksAt.get(address) ?? []), ...page.links]);
	return linkedWith(
		{ url, links: mine.flatMap((page) => page.links) },
		asked.map((other) => ({ url: other, links: [...new Set(formsOf.get(other)!.flatMap((form) => linksAt.get(form) ?? []))] }))
	);
}
