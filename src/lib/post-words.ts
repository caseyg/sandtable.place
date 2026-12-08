/**
 * The words of a saved post, for lists that would otherwise name it only by its author. A bookmark
 * of a tweet is usually titled with who wrote it ("Gary Chou (garychou)"), so a search for that
 * person lists the same name over and over; what tells them apart is what each one says.
 *
 * The words are found in whatever was kept of it: the page's own text, as X gives it to a reader
 * ("Gary Chou on X: "words" / X"), or the words read out of a screenshot of it.
 */

/** A link to one post on X (Twitter): `twitter.com/<who>/status/<id>`, or x.com, mobile or not. */
export const isTweetUrl = (url: string | null | undefined): boolean => !!url && /^https?:\/\/(?:www\.|mobile\.)?(?:twitter|x)\.com\/[^/?#]+\/status(?:es)?\/\d+/i.test(url.trim());

const tidy = (text: string) => text.replace(/\s+/g, ' ').trim();
const quoted = (text: string) => tidy(text).replace(/^["“]+|["”]+$/g, '').trim();

/** Titles that say nothing of a post but where it is. */
export const isBareTweetTitle = (title: string | null | undefined): boolean => !title?.trim() || /^(?:twitter|x|x \(formerly twitter\)|post|tweet)$/i.test(title.trim()) || isJunkTitle(title);

/**
 * A title that is only a failed fetch or an address: what a bookmarking service keeps when it couldn't
 * read the page, such as Raindrop's "(400) https://twitter.com/…".
 */
export const isJunkTitle = (title: string | null | undefined): boolean => !!title && /^(?:\(\d{3}\)\s*)?(?:https?:\/\/\S+|\(\d{3}\))$/i.test(title.trim());

/** Who wrote a post, as its page names them ("Gary Chou (@garychou)"), from the text kept for it. */
export function tweetAuthor(...texts: (string | null | undefined)[]): string | null {
	for (const text of texts) {
		const match = text && /(?:^|[\s.])([^\s"“][^"“\n]{0,80}?) on (?:Twitter|X): ["“]/.exec(text);
		const who = match?.[1].trim();
		if (who && !/^someone$/i.test(who)) return who;
	}
	return null;
}

/**
 * A post's words as its page names them: `Name on X: "words" / X` (or `on Twitter:`), as the page's
 * title gives them and as Sandtable keeps them for a tweet's page (`tweetPageText`).
 */
function fromPageTitle(text: string): string | null {
	const match = /\bon (?:Twitter|X): ["“]([\s\S]+?)["”]\s*\/\s*(?:Twitter|X)\b/.exec(text);
	const words = match && quoted(match[1]);
	return words && words.length > 1 ? words : null;
}

// Lines of a screenshot of a post that are its frame, not its words.
const CHROME = /^(?:follow|following|·|…|\.\.\.|read more.*|read \d+ repl(?:y|ies).*|copy link.*|reply|repost|retweet|like|share|show this thread|show more|translate post|see new posts|post|tweet|conversation|\d[\d.,]*\s*[kKmM]?(?:\s+(?:views?|likes?|reposts?|retweets?|replies|quotes|bookmarks))?)$/i;
// The line under a post that says when it was written: "4:25 PM · Apr 16, 2023".
const WHEN = /\b\d{1,2}:\d{2}\s?(?:AM|PM)\b|\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]* \d{1,2}, \d{4}\b/i;

/**
 * A post's words as read out of a screenshot of it: what comes after the line with its author's
 * handle, up to the line saying when it was written. Null when the picture doesn't look like a post.
 */
function fromScreenshot(text: string): string | null {
	const lines = text.split(/\r?\n/).map(tidy).filter(Boolean);
	const handle = lines.findIndex((line) => /(^|\s)@\w{1,15}\b/.test(line));
	if (handle < 0) return null;
	const words: string[] = [];
	for (const line of lines.slice(handle + 1)) {
		if (WHEN.test(line)) break;
		if (CHROME.test(line) || /^@\w{1,15}$/.test(line)) continue;
		words.push(line);
	}
	const said = tidy(words.join(' '));
	return said.length > 2 ? said : null;
}

/** A post's words in the text kept for it, or in the words read from its picture. Null when neither says. */
export function tweetWords(...texts: (string | null | undefined)[]): string | null {
	for (const text of texts) if (text) { const words = fromPageTitle(text); if (words) return words; }
	for (const text of texts) if (text) { const words = fromScreenshot(text); if (words) return words; }
	return null;
}

/**
 * The text kept for a tweet's page, from what X gives a reader without scripts: the post's words
 * (`og:description`) and who wrote it (`og:title`, "Gary Chou (@garychou) on X"). Kept in the same
 * form X titles its pages with, so `tweetWords` finds the words again. Null when the page has none.
 */
export function tweetPageText(meta: { title?: string; description?: string }): string | null {
	const words = meta.description && tidy(meta.description);
	if (!words) return null;
	const who = tidy(meta.title ?? '').replace(/\s+on (?:X|Twitter)$/i, '') || 'Someone';
	return `${who} on X: "${words}" / X`;
}
