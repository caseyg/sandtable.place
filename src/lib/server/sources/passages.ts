/**
 * The passages of a saved page that are found on their own by likeness: its paragraphs, put
 * together until each says enough and cut where one runs long, and the passages the person
 * highlighted. A page short enough to be one passage has none: its own vector already is that.
 */

/** A page shorter than this is found whole, by its own vector. */
export const PASSAGES_FROM = 1600;
/** A passage this short is put together with the next. */
const PASSAGE_LEAST = 280;
/** Paragraphs are put together up to this many characters; a longer one is cut at its sentences. */
const PASSAGE_MOST = 1100;
/** A highlight shorter than this says too little to be found by. */
const HIGHLIGHT_LEAST = 40;
/** At most this many passages a page, from its beginning: the cost of a very long book stays that of a long article. */
export const PASSAGES_MOST = 40;
/** Characters of a page that are looked through for passages. */
export const PASSAGE_CHARS = 60_000;

/** A paragraph's words without the marks Markdown sets around them. */
function plain(paragraph: string): string {
	return paragraph
		.replace(/!\[[^\]]*\]\([^)]*\)/g, '')
		.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
		.replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+[.)])\s+/gm, '')
		.replace(/[*_`]{1,3}([^*_`]+)[*_`]{1,3}/g, '$1')
		.replace(/\s+/g, ' ')
		.trim();
}

/** A paragraph too long for one passage, cut between its sentences. */
function cut(paragraph: string): string[] {
	const sentences = paragraph.match(/[^.!?…]+(?:[.!?…]+["'”’)\]]*\s*|$)/g) ?? [paragraph];
	const parts: string[] = [];
	let part = '';
	for (const sentence of sentences) {
		if (part && part.length + sentence.length > PASSAGE_MOST) { parts.push(part.trim()); part = ''; }
		part += sentence;
	}
	if (part.trim()) parts.push(part.trim());
	// A sentence longer than a passage on its own is cut where it must be.
	return parts.flatMap((one) => (one.length <= PASSAGE_MOST * 1.5 ? [one] : one.match(new RegExp(`[\\s\\S]{1,${PASSAGE_MOST}}`, 'g'))!.map((piece) => piece.trim())));
}

/** The passages of a page's text (Markdown or plain), and of its highlights, in the order they come. */
export function passagesOf(text: string, highlights: string[] = []): string[] {
	const found: string[] = [];
	const seen = new Set<string>();
	const add = (passage: string) => {
		const key = passage.toLowerCase();
		if (!passage || seen.has(key) || found.length >= PASSAGES_MOST) return;
		seen.add(key);
		found.push(passage);
	};
	// What the person marked first: it is what they meant to come back to.
	for (const highlight of highlights) {
		const words = plain(highlight);
		if (words.length >= HIGHLIGHT_LEAST) for (const part of words.length > PASSAGE_MOST * 1.5 ? cut(words) : [words]) add(part);
	}
	const body = text.slice(0, PASSAGE_CHARS);
	if (body.length < PASSAGES_FROM) return found;
	let held = '';
	for (const paragraph of body.split(/\n\s*\n/).map(plain).filter(Boolean)) {
		const parts = paragraph.length > PASSAGE_MOST ? cut(paragraph) : [paragraph];
		for (const part of parts) {
			// What is held is short (a heading, a line): it goes with the next paragraph unless that makes too long a passage.
			if (held && held.length + part.length + 1 > PASSAGE_MOST * 1.5) held = '';
			held = held ? `${held} ${part}` : part;
			if (held.length >= PASSAGE_LEAST) { add(held); held = ''; }
		}
	}
	if (held.length >= PASSAGE_LEAST / 2) add(held);
	return found;
}
