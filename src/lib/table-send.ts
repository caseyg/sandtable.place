/**
 * Sending what is on a table to the person's own places (Are.na channels, Raindrop collections,
 * Reader, Readwise highlights), and marking what on the table isn't in any of their places yet.
 * The server side is `server/sources/send.ts`, reached by `/api/sources/send` and `/api/sources/where`.
 */
import type { TableMenuItem } from './table-menus';
import type { LikeThing } from './table-feed';
import type { Block } from './tables';

export interface SendPlace { id: string; name: string }
export interface SendDestination { source: 'arena' | 'raindrop' | 'readwise'; name: string; places: SendPlace[] }
export interface SendItem { url?: string; title?: string; text?: string }
export interface SendResult { sent: number; skipped: number; failed: number; urls: string[]; reconnect?: boolean; error?: string }

const ICONS: Record<SendDestination['source'], string> = { arena: '◼︎', raindrop: '💧', readwise: '📚' };
const OWN_HOSTS = new Set(['sandtable.place', 'www.sandtable.place']);

/** A block's address, when it is a page on the web that isn't one of Sandtable's own. */
export function webAddress(url: string | undefined, origin = globalThis.location?.origin): string | undefined {
	if (!url) return undefined;
	try {
		const address = new URL(url);
		if (address.protocol !== 'https:' && address.protocol !== 'http:') return undefined;
		if (OWN_HOSTS.has(address.hostname) || (origin && address.origin === origin)) return undefined;
		return address.href;
	} catch {
		return undefined;
	}
}

/** A block's words worth sending: a quote's, a clipping's or a card's quote. A link's blurb isn't. */
const blockWords = (block: Block) => (block.quote || (block.kind === 'quote' ? block.excerpt : '') || '').trim();

/** What is selected, as things to send: blocks by their address and words, stickies and text by their words. */
export function sendItems(things: LikeThing[], origin = globalThis.location?.origin): SendItem[] {
	const seen = new Set<string>();
	return things.flatMap((thing): SendItem[] => {
		const block = thing.block;
		const item: SendItem = block
			? { url: webAddress(block.url, origin), title: block.title?.trim() || undefined, text: blockWords(block) || undefined }
			: { text: thing.words?.trim() || undefined };
		if (!item.url && !item.text) return [];
		const key = `${item.url ?? ''}\n${item.text ?? ''}`;
		if (seen.has(key)) return [];
		seen.add(key);
		return [Object.fromEntries(Object.entries(item).filter(([, value]) => value)) as SendItem];
	});
}

/** Whether a place can keep an item: Raindrop and Reader keep pages, Readwise highlights keep words, Are.na either. */
export function canKeep(source: SendDestination['source'], place: string, item: SendItem): boolean {
	if (source === 'arena') return !!(item.url || item.text);
	if (source === 'readwise' && place === 'highlights') return !!item.text;
	return !!item.url;
}

/** Where one selected address is kept already: a source, the places there it is in, and where to open it. */
export interface WhereKept { source: string; places: string[]; open?: string }

/** A Send to value that opens the thing where it is kept, instead of sending it again. */
export const OPEN = 'open:';

/**
 * The Send to menu. Are.na opens onto its channels, with a new one first. Raindrop and Readwise are
 * one row each: Raindrop saves to Unsorted, Readwise saves pages to Reader and words as highlights.
 * Values are `<source>:<place>`, or `open:<address>` to open something where it is kept.
 *
 * `here`, for one selected thing, says where it is kept already: those sources and the channels it is
 * in are checked, Raindrop names the collections it is in, and Raindrop and Readwise open it rather than
 * save it again.
 */
export function sendMenu(destinations: SendDestination[], items: SendItem[], here: WhereKept[] = []): TableMenuItem[] {
	const kept = (source: string) => here.find((one) => one.source === source);
	return destinations.flatMap((destination): TableMenuItem[] => {
		const { source } = destination;
		const label = `${ICONS[source]} ${destination.name}`;
		const there = kept(source);
		const checked = there ? { checked: true } : {};
		if (source === 'arena') {
			const places = destination.places.filter((place) => items.some((item) => canKeep(source, place.id, item)));
			const making = items.some((item) => canKeep('arena', NEW_CHANNEL, item));
			if (!places.length && !making) return [];
			const inside = new Set(there?.places ?? []);
			return [{
				value: source, label, ...checked, ...(there?.places.length ? { detail: there.places.join(', ') } : {}),
				items: [
					...(there?.open ? [{ value: `${OPEN}${there.open}`, label: 'Open on Are.na', icon: 'link' as const }] : []),
					...(making ? [{ value: `arena:${NEW_CHANNEL}`, label: 'New channel…', icon: 'plus' as const }] : []),
					...places.map((place) => ({ value: `arena:${place.id}`, label: place.name, group: 'Channels', ...(inside.has(place.name) ? { checked: true } : {}) }))
				]
			}];
		}
		const place = source === 'raindrop' ? RAINDROP_UNSORTED : items.some((item) => item.url) ? 'reader' : 'highlights';
		if (!items.some((item) => canKeep(source, place, item))) return [];
		if (there) {
			const detail = source === 'raindrop' ? there.places.join(', ') || 'Saved' : 'Saved';
			return [{ value: there.open ? `${OPEN}${there.open}` : `${source}:${place}`, label, detail: there.open ? `${detail} · Open` : detail, checked: true }];
		}
		return [{ value: `${source}:${place}`, label, detail: source === 'raindrop' ? 'Unsorted' : place === 'reader' ? 'Reader' : 'Highlights' }];
	});
}

/** Raindrop's Unsorted: a plain click on Raindrop saves there. */
export const RAINDROP_UNSORTED = '-1';

/** The Are.na place that is a channel yet to be made: picking it asks for a name. */
export const NEW_CHANNEL = '+new';

/** A Send to menu value as its source and place. */
export function sendChoice(value: string): { source: SendDestination['source']; place: string } | null {
	const at = value.indexOf(':');
	const source = value.slice(0, at);
	if (at < 1 || (source !== 'arena' && source !== 'raindrop' && source !== 'readwise')) return null;
	return { source, place: value.slice(at + 1) };
}

/** What the person was told once a send is done. */
export function sendSummary(result: SendResult, where: string): string {
	if (result.error && !result.sent) return result.error;
	const parts = [`Sent ${result.sent} to ${where}.`];
	if (result.skipped) parts.push(`${result.skipped} couldn’t go there.`);
	if (result.error) parts.push(result.error);
	else if (result.failed) parts.push(`${result.failed} didn’t go through.`);
	return parts.join(' ');
}

/** The addresses on a table worth asking about: pages on the web that didn't come from one of the person's places. */
export function addressesToCheck(blocks: Block[], origin = globalThis.location?.origin): string[] {
	return [...new Set(blocks.filter((block) => !block.ref).flatMap((block) => webAddress(block.url, origin) ?? []))];
}

const json = { 'content-type': 'application/json' };

/** Where things can be sent. `fresh` looks at Are.na's channels again, for one made a moment ago: as the menu opens. */
export async function loadDestinations(fetcher: typeof fetch = fetch, fresh = false): Promise<SendDestination[]> {
	const response = await fetcher(fresh ? '/api/sources/send?fresh' : '/api/sources/send', { credentials: 'same-origin' });
	if (!response.ok) return [];
	return ((await response.json()) as { destinations?: SendDestination[] }).destinations ?? [];
}

export async function sendTo(csrf: string, source: string, place: string, items: SendItem[], fetcher: typeof fetch = fetch): Promise<SendResult> {
	const response = await fetcher('/api/sources/send', { method: 'POST', credentials: 'same-origin', headers: { ...json, 'x-csrf-token': csrf }, body: JSON.stringify({ source, place, items }) });
	const result = (await response.json().catch(() => ({}))) as Partial<SendResult>;
	return { sent: result.sent ?? 0, skipped: result.skipped ?? 0, failed: result.failed ?? 0, urls: result.urls ?? [], ...(result.reconnect ? { reconnect: true } : {}), ...(result.error ? { error: result.error } : !response.ok ? { error: 'That didn’t go through. Try again in a moment.' } : {}) };
}

/** Makes an Are.na channel to send to; answers the place, or why not. */
export async function newChannel(csrf: string, title: string, fetcher: typeof fetch = fetch): Promise<{ place?: SendPlace; error?: string }> {
	const response = await fetcher('/api/sources/send', { method: 'POST', credentials: 'same-origin', headers: { ...json, 'x-csrf-token': csrf }, body: JSON.stringify({ action: 'channel', title }) });
	const answer = (await response.json().catch(() => ({}))) as { place?: SendPlace; error?: string };
	return answer.place ? { place: answer.place } : { error: answer.error ?? 'Are.na didn’t make the channel. Try again in a moment.' };
}

/** Where one address is kept already, for a single selection; empty when nowhere, or when there is no copy to ask. */
export async function whereIs(url: string, fetcher: typeof fetch = fetch): Promise<WhereKept[]> {
	const response = await fetcher('/api/sources/where', { method: 'POST', credentials: 'same-origin', headers: json, body: JSON.stringify({ url }) }).catch(() => null);
	if (!response?.ok) return [];
	const answer = (await response.json().catch(() => ({}))) as { here?: WhereKept[] };
	return Array.isArray(answer.here) ? answer.here : [];
}

/** The addresses among these that aren't in any of the person's places; null when they have no copy to ask. */
export async function notInPlaces(urls: string[], fetcher: typeof fetch = fetch): Promise<Set<string> | null> {
	if (!urls.length) return new Set();
	const missing = new Set<string>();
	for (let at = 0; at < urls.length; at += 500) {
		const part = urls.slice(at, at + 500);
		const response = await fetcher('/api/sources/where', { method: 'POST', credentials: 'same-origin', headers: json, body: JSON.stringify({ urls: part }) });
		if (!response.ok) return null;
		const answer = (await response.json()) as { available?: boolean; found?: Record<string, string[]> };
		if (!answer.available) return null;
		for (const url of part) if (!answer.found?.[url]?.length) missing.add(url);
	}
	return missing;
}
