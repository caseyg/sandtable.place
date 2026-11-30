/**
 * A second look for pictures that couldn't be fetched (`pictures.ts`), once each and unasked, since it
 * costs a fetch or two and nothing else.
 *
 * A host that refused the request is asked again as the saved page would ask it: with that page
 * named as where the request comes from, which many picture hosts insist on. A picture that is gone
 * (or still refused) is looked for on the page it was saved with: sites move their pictures, and the
 * page names the one it shares now. One found there is kept, and the saves that showed the old
 * address show the new.
 *
 * Nothing here asks anyone but the picture's own host and the saved page's.
 */
import { safePublicFetch, type PublicFetcher } from '../publishing/public-fetch';
import type { SourceIndex } from './index';
import { PictureGone, inTurn, keepPicture, type PictureEnv } from './pictures';

/** As much of a page as is read for the picture it names: that is in its head. */
const HEAD_BYTES = 800_000;
const PAGE_MS = 12_000;
/** Pictures looked for at a time. */
const RECOVER_BATCH = 16;
/** A host that refused, where asking as the page would may be answered. */
const REFUSED = /answered (400|401|403|406|429)\b/;

export interface RecoverEnv extends PictureEnv {
	/** How a saved page is fetched; tests give their own. */
	fetchPage?: PublicFetcher;
}

export interface RecoverReport { sought: number; back: number; moved: number; left: boolean; error?: string }

const decoded = (value: string) => value.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');

/** The picture a page names for sharing (`og:image`, else `twitter:image`), as an https address. Read from the markup as text: no page is parsed whole. */
export function sharedPicture(html: string, base: string): string | undefined {
	for (const name of ['og:image:secure_url', 'og:image', 'twitter:image', 'twitter:image:src']) {
		for (const [tag] of html.matchAll(/<meta\b[^>]*>/gi)) {
			if (!new RegExp(`\\b(?:property|name)\\s*=\\s*["']?${name}["'\\s>]`, 'i').test(tag)) continue;
			const content = /\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(tag);
			const value = decoded((content?.[1] ?? content?.[2] ?? content?.[3] ?? '').trim());
			if (!value) continue;
			try {
				const url = new URL(value, base);
				if (url.protocol === 'http:' && !url.port) url.protocol = 'https:';
				if (url.protocol === 'https:') return url.href;
			} catch { /* Not an address: the next one. */ }
		}
	}
	return undefined;
}

/** The picture the page at an address shares now, if the page still answers. */
export async function pagePicture(address: string, fetcher?: PublicFetcher): Promise<string | undefined> {
	let page: URL;
	try { page = new URL(address); } catch { return undefined; }
	if (!/^https?:$/.test(page.protocol)) return undefined;
	if (page.protocol === 'http:' && !page.port) page.protocol = 'https:';
	const headers = { accept: 'text/html,application/xhtml+xml', 'user-agent': 'Mozilla/5.0 (compatible; caseyagollan.com; +https://caseyagollan.com/)' };
	const response = await (fetcher ?? ((target, init) => safePublicFetch(target, init, fetch, HEAD_BYTES)))(page.href, { headers, redirect: 'follow', signal: AbortSignal.timeout(PAGE_MS) });
	if (!response.ok || !/html|xml/i.test(response.headers.get('content-type') ?? '')) { await response.body?.cancel(); return undefined; }
	// A page that is gone often sends its visitors to the front page, whose picture is the site's and not the save's.
	let landed = page;
	try { landed = new URL(response.url || page.href); } catch { /* As asked. */ }
	if (landed.pathname.length <= 1 && page.pathname.length > 1) { await response.body?.cancel(); return undefined; }
	return sharedPicture(await response.text(), landed.href);
}

/**
 * Looks again for pictures that couldn't be fetched, newest saves first, for about `ms`. Each is
 * looked for once, whatever comes of it. `back` are those their own host gave after all, `moved`
 * those found at another address on the saved page. `left` says there are more.
 */
export async function recoverPending(index: SourceIndex, env: RecoverEnv, { ms }: { ms: number }): Promise<RecoverReport> {
	const report: RecoverReport = { sought: 0, back: 0, moved: 0, left: false };
	if (!env.PUBLISHING_STATE) return report;
	const began = Date.now();
	let stopped = false;
	const kept = async (address: string, referer: string | undefined, now: string): Promise<boolean> => {
		try { await keepPicture(index, env, address, now, { referer }); return true; } catch (error) {
			if (error instanceof PictureGone) return false;
			// The bucket's trouble, not the picture's: nothing is settled about it, and the round stops here.
			throw error;
		}
	};
	while (!stopped && Date.now() - began < ms) {
		const lost = index.lostPictures(RECOVER_BATCH);
		if (!lost.length) break;
		await Promise.all(lost.map((picture) => inTurn(async () => {
			if (stopped || Date.now() - began >= ms) return;
			const now = new Date().toISOString();
			const referer = /^https?:\/\//i.test(picture.page) ? picture.page : undefined;
			try {
				if (referer && REFUSED.test(picture.why) && await kept(picture.url, referer, now)) {
					index.backPicture(picture.url);
					report.back++;
				} else if (referer) {
					const found = await pagePicture(referer, env.fetchPage).catch(() => undefined);
					// The page naming the address that failed tells nothing new; one it names that is already known to be gone doesn't either.
					if (found && found !== picture.url && found.replace(/^https:/, 'http:') !== picture.url && (index.keptPicture(found) || (!index.lostPicture(found) && await kept(found, referer, now)) )) {
						index.movePicture(picture.url, found, now);
						report.moved++;
					}
				}
				index.soughtPicture(picture.url, now);
				report.sought++;
			} catch (error) {
				report.error ??= `${(error as Error)?.name ?? 'Error'}: ${String((error as Error)?.message ?? error).replace(/https?:\/\/\S+/g, '(address)').slice(0, 160)}`;
				stopped = true;
			}
		})));
	}
	report.left = !stopped && index.lostPictures(1).length > 0;
	return report;
}
