/**
 * What copying and indexing a person's sources should cost and how long it should take, worked
 * out from the surveys before anything is copied. It is shown to them before they press Start.
 *
 * It is always worked out as if nothing were shared: the shared cache of public work
 * (`server/commons.ts`) can make a real run cheaper and quicker, but an estimate that knew about it
 * would tell people what others had already indexed.
 */
import type { SourceCount, SourceId, SourceLink, SourceScope } from './source-links';

/** Workers AI prices, dollars per million tokens (embeddinggemma; moondream reading pictures). */
export const PRICES = { embed: 0.0017, readInput: 0.3, readOutput: 1 };
/** Usual sizes, in tokens: a document's words, a picture embedded, a picture read (words, then a caption; both calls). */
export const USUAL = { textTokens: 1500, imageTokens: 260, readInput: 1600, readOutput: 300 };
/** Kept picture files average about this size; R2 keeps a gigabyte for $0.015 a month. */
export const PICTURE_BYTES = 150_000;
export const STORAGE_PER_GB_MONTH = 0.015;

/** How fast each part goes, in items a second, as measured on caseyagollan.com's copy. */
const RATE = { fetch: { arena: 40, bluesky: 30, mastodon: 15, raindrop: 50, websites: 3, readwise: 8, bookmarks: 500 } as Record<SourceId, number>, embed: 20, read: 6, keep: 4 };

export interface SourceEstimatePart {
	source: SourceId;
	items: number;
	pictures: number;
	dollars: number;
	seconds: number;
	approximate: boolean;
}

export interface SourceEstimate {
	parts: SourceEstimatePart[];
	items: number;
	pictures: number;
	/** The one-time cost of copying and indexing, in dollars. */
	dollars: number;
	/** Keeping it, a month. */
	monthly: number;
	/** How long the first copy should take. */
	seconds: number;
	approximate: boolean;
}

interface Survey { items: number; pictures: number; approximate?: boolean; places?: { id: string; count?: number }[] }

/** A survey narrowed to the places chosen, where it says how many each holds. */
export function surveyCount(scope: SourceScope, survey: Survey): { items: number; pictures: number; approximate: boolean } {
	const places = scope.places;
	let items = survey.items, pictures = survey.pictures;
	if (places?.length && survey.places?.some((place) => typeof place.count === 'number')) {
		const share = survey.places.filter((place) => places.includes(place.id)).reduce((sum, place) => sum + (place.count ?? 0), 0);
		pictures = survey.items ? Math.round((survey.pictures * share) / survey.items) : 0;
		items = share;
	}
	// A date span or tags narrow it by an amount the survey can't know: still counted whole, and said to be at most.
	const narrowed = !!(scope.from || scope.to || scope.tags?.length);
	if (scope.pictures === false) pictures = 0;
	return { items, pictures, approximate: !!survey.approximate || narrowed };
}

export function estimateFor(links: Partial<Record<SourceId, SourceLink>>, surveys: Partial<Record<SourceId, Survey>>, _stats?: unknown): SourceEstimate {
	const parts: SourceEstimatePart[] = [];
	for (const link of Object.values(links)) {
		if (!link) continue;
		const survey = surveys[link.source];
		if (!survey) continue;
		const counted = link.count ? { items: link.count.items, pictures: link.scope.pictures === false ? 0 : link.count.pictures, approximate: !!link.count.approximate } : null;
		const { items, pictures, approximate } = counted ?? surveyCount(link.scope, survey);
		const dollars =
			(items * USUAL.textTokens * PRICES.embed) / 1e6 +
			(pictures * USUAL.imageTokens * PRICES.embed) / 1e6 +
			(pictures * (USUAL.readInput * PRICES.readInput + USUAL.readOutput * PRICES.readOutput)) / 1e6;
		const seconds = items / (RATE.fetch[link.source] ?? 10) + items / RATE.embed + pictures / RATE.read;
		parts.push({ source: link.source, items, pictures, dollars, seconds, approximate });
	}
	const items = parts.reduce((sum, part) => sum + part.items, 0);
	const pictures = parts.reduce((sum, part) => sum + part.pictures, 0);
	return {
		parts, items, pictures,
		dollars: parts.reduce((sum, part) => sum + part.dollars, 0),
		monthly: ((pictures * PICTURE_BYTES + items * 20_000) / 1e9) * STORAGE_PER_GB_MONTH,
		// Sources are copied side by side, so the slowest one sets the pace; pictures are kept after.
		seconds: Math.max(0, ...parts.map((part) => part.seconds)) + pictures / RATE.keep / Math.max(parts.length, 1),
		approximate: parts.some((part) => part.approximate)
	};
}

/** What copying and indexing this much from one source should cost and take, on its own. */
export function costOf(source: SourceId, count: SourceCount): { dollars: number; seconds: number } {
	return estimateFor({ [source]: { source, scope: {}, linked: '', count } }, { [source]: { items: count.items, pictures: count.pictures } });
}

/** Money, as a person reads it: under a cent says so. */
export function formatDollars(value: number): string {
	if (value < 0.01) return 'less than a cent';
	return value < 1 ? `${Math.round(value * 100)}¢` : `$${value.toFixed(2)}`;
}

export function formatDuration(seconds: number): string {
	if (seconds < 90) return 'about a minute';
	const minutes = Math.round(seconds / 60);
	if (minutes < 90) return `about ${minutes} minutes`;
	const hours = Math.round(minutes / 6) / 10;
	return hours < 36 ? `about ${hours} hours` : `about ${Math.round(hours / 24)} days`;
}
