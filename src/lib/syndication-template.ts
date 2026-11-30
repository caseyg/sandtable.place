import { characterCount, type SocialService } from './social-text';

/**
 * How a post becomes its social copy when no draft was reviewed for it. A template is the
 * copy's text with four places filled in:
 *   {title}  the post's title, if it has one
 *   {text}   the post's text, cut short with … when the network's limit needs it
 *   {link}   the post's address, always
 *   {more}   the post's address, only when {text} had to be cut short
 * A place with nothing to say leaves no blank lines behind.
 */
export const TEMPLATE_PLACES = ['title', 'text', 'link', 'more'] as const;
/** A short note goes out as itself; a post too long to fit ends with the way to the rest. */
export const DEFAULT_TEMPLATE = '{title}\n\n{text}\n\n{more}';
export const TEMPLATE_MAX = 500;
export type SyndicationTemplates = Record<SocialService, string>;
export const DEFAULT_TEMPLATES: SyndicationTemplates = { bluesky: DEFAULT_TEMPLATE, mastodon: DEFAULT_TEMPLATE };
export const NETWORK_LIMITS: Record<SocialService, { characters: number; bytes: number }> = {
	bluesky: { characters: 300, bytes: 3000 },
	mastodon: { characters: 500, bytes: Infinity }
};

/** Why a template can't be saved, or nothing when it can. */
export function templateProblem(template: string): string {
	if (template.length > TEMPLATE_MAX) return `Keep the template under ${TEMPLATE_MAX} characters.`;
	if (!/\{(title|text|link|more)\}/.test(template)) return 'Use at least one of {title}, {text}, {link} or {more}.';
	return '';
}

/** Stored templates as they are used: a missing, empty or unusable one falls back to the default. */
export function usableTemplates(stored: unknown): SyndicationTemplates {
	const value = (stored && typeof stored === 'object' ? stored : {}) as Partial<Record<SocialService, unknown>>;
	const pick = (service: SocialService) => (typeof value[service] === 'string' && value[service].trim() && !templateProblem(value[service]) ? value[service] : DEFAULT_TEMPLATE);
	return { bluesky: pick('bluesky'), mastodon: pick('mastodon') };
}

const segmenter = new Intl.Segmenter('en', { granularity: 'grapheme' });
const graphemes = (text: string) => Array.from(segmenter.segment(text), (part) => part.segment);
const encoder = new TextEncoder();

function fill(template: string, places: Record<(typeof TEMPLATE_PLACES)[number], string>): string {
	return template
		.replace(/\{(title|text|link|more)\}/g, (_, place: (typeof TEMPLATE_PLACES)[number]) => places[place])
		// An empty place leaves its line empty: close the gap, and keep the copy free of stray edges.
		.replace(/^[ \t]+|[ \t]+$/gm, '').replace(/[ \t]{2,}/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * The social copy of a post under a template, within the network's limits. Returns null when
 * even the copy without any of the post's text is too long (a template or address that can't fit).
 */
export function renderTemplate(template: string, post: { title?: string; text: string; link: string }, service: SocialService, limits = NETWORK_LIMITS[service]): string | null {
	const fits = (copy: string) => characterCount(copy, service) <= limits.characters && encoder.encode(copy).length <= limits.bytes;
	const title = post.title?.trim() ?? '';
	const whole = fill(template, { title, text: post.text.trim(), link: post.link, more: '' });
	// A copy has to say something: a post with nothing for the template to show goes out as its address.
	if (!whole) return fits(post.link) ? post.link : null;
	if (fits(whole)) return whole;
	const cut = (text: string) => fill(template, { title, text, link: post.link, more: post.link });
	if (!template.includes('{text}')) { const copy = cut(''); return copy && fits(copy) ? copy : null; }
	const characters = graphemes(post.text.trim());
	// The longest beginning of the text that fits, found by halving rather than a character at a time.
	let low = 0, high = characters.length;
	const shortened = (count: number) => cut(count ? `${characters.slice(0, count).join('').trimEnd()}…` : '');
	if (!fits(shortened(0))) return null;
	while (low < high) {
		const middle = Math.ceil((low + high) / 2);
		if (fits(shortened(middle))) low = middle; else high = middle - 1;
	}
	return shortened(low);
}
