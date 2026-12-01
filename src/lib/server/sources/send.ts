/**
 * Sending things from a table to a person's own places: an Are.na channel, a Raindrop collection,
 * Reader, or their Readwise highlights. It is the one way Sandtable ever writes to a linked
 * service, and it only happens when the person picks a place from a table's Send to menu.
 *
 * It runs inside the person's own `SourceStore` (which holds their sign-ins, never sent to a
 * browser), with the sign-in each source was linked with:
 * - Are.na: the OAuth token. Tokens from before sending existed were read-only; Are.na refuses them
 *   with 403, and the person is asked to connect Are.na again (`reconnect`).
 * - Raindrop: the OAuth token, renewed when it is close to running out.
 * - Readwise: the access token the person pasted.
 */
import { refreshRaindrop, type ConnectEnv } from './connect';
import { USER_AGENT } from './plugins/http';
import type { SourceAuth, SourceId, SourceLink } from '../../source-links';
import type { SourceSurvey } from './types';

/** One thing to send, as the browser gives it: an address, words, or both. */
export interface SendItem {
	url?: string;
	title?: string;
	/** A quote taken from the page, or a note's words. */
	text?: string;
}

export type SendSource = Extract<SourceId, 'arena' | 'raindrop' | 'readwise'>;
export const SEND_SOURCES: readonly SendSource[] = ['arena', 'raindrop', 'readwise'];
export const isSendSource = (value: unknown): value is SendSource => SEND_SOURCES.includes(value as SendSource);

/** Somewhere things can be sent: a source the person linked, and its places. */
export interface SendDestination {
	source: SendSource;
	name: string;
	places: { id: string; name: string }[];
}

export interface SendResult {
	sent: number;
	/** Things that had nothing this place can keep (a note with no address, for Raindrop). */
	skipped: number;
	failed: number;
	/** Addresses that went, so the table can stop marking them. */
	urls: string[];
	/** The sign-in can't write: connect the source again. */
	reconnect?: boolean;
	error?: string;
}

/** As many things as one send takes: Reader allows about 50 saves a minute. */
export const SEND_MAX = 40;
/** Raindrop's Unsorted, which every account has. */
export const RAINDROP_UNSORTED = '-1';
export const READWISE_PLACES = [
	{ id: 'reader', name: 'Reader (Later)' },
	{ id: 'highlights', name: 'Readwise highlights' }
];

const NAMES: Record<SendSource, string> = { arena: 'Are.na', raindrop: 'Raindrop', readwise: 'Readwise' };

/** Where the person can send things, from what they linked and the places their last surveys found. */
export function destinations(links: Partial<Record<SourceId, SourceLink>>, surveys: Partial<Record<SourceId, SourceSurvey>>): SendDestination[] {
	const out: SendDestination[] = [];
	const surveyed = (source: SourceId) => (surveys[source]?.places ?? []).map((place) => ({ id: place.id, name: place.name }));
	if (links.arena?.auth?.token) out.push({ source: 'arena', name: NAMES.arena, places: surveyed('arena') });
	if (links.raindrop?.auth?.token) out.push({ source: 'raindrop', name: NAMES.raindrop, places: [{ id: RAINDROP_UNSORTED, name: 'Unsorted' }, ...surveyed('raindrop')] });
	if (links.readwise?.token) out.push({ source: 'readwise', name: NAMES.readwise, places: READWISE_PLACES });
	return out;
}

const webAddress = (value: unknown): string | undefined => {
	if (typeof value !== 'string' || value.length > 2000) return undefined;
	try {
		const url = new URL(value.trim());
		return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : undefined;
	} catch {
		return undefined;
	}
};
const words = (value: unknown, max: number) => (typeof value === 'string' ? value.trim().slice(0, max) : '');

/** Things as sent from a browser, made safe to send on. */
export function cleanItems(value: unknown): SendItem[] {
	if (!Array.isArray(value)) return [];
	return value.slice(0, SEND_MAX).flatMap((raw): SendItem[] => {
		const item = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
		const url = webAddress(item.url), title = words(item.title, 300), text = words(item.text, 8000);
		return url || text ? [{ ...(url ? { url } : {}), ...(title ? { title } : {}), ...(text ? { text } : {}) }] : [];
	});
}

type Fetcher = typeof fetch;

interface SendContext {
	env: ConnectEnv;
	link: SourceLink;
	fetcher: Fetcher;
	now: () => number;
	/** Keeps a renewed Raindrop sign-in. */
	saveAuth: (auth: SourceAuth) => void;
}

class Refused extends Error {
	constructor(public readonly status: number) { super(`refused ${status}`); }
}

async function post(fetcher: Fetcher, url: string, headers: Record<string, string>, body: unknown): Promise<Record<string, unknown>> {
	const response = await fetcher(url, {
		method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(30_000),
		headers: { 'content-type': 'application/json', accept: 'application/json', 'user-agent': USER_AGENT, ...headers }, body: JSON.stringify(body)
	});
	if (!response.ok) throw new Refused(response.status);
	try { return (await response.json()) as Record<string, unknown>; } catch { return {}; }
}

async function raindropToken(context: SendContext): Promise<string> {
	const had = context.link.auth;
	if (!had?.token) throw new Refused(401);
	if (!had.expires || had.expires - context.now() > 86_400_000) return had.token;
	const renewed = await refreshRaindrop(context.env, had, context.fetcher);
	context.saveAuth(renewed);
	return renewed.token!;
}

/** Sends one thing; false when this place can't keep it. */
async function sendOne(context: SendContext, source: SendSource, place: string, item: SendItem): Promise<boolean> {
	const { fetcher, link } = context;
	if (source === 'arena') {
		const value = item.url ?? item.text;
		if (!value) return false;
		await post(fetcher, 'https://api.are.na/v3/blocks', { authorization: `Bearer ${link.auth?.token ?? ''}` }, {
			value, channel_ids: [place], ...(item.title ? { title: item.title } : {}), ...(item.url && item.text ? { description: item.text } : {})
		});
		return true;
	}
	if (source === 'raindrop') {
		if (!item.url) return false;
		const token = await raindropToken(context);
		await post(fetcher, 'https://api.raindrop.io/rest/v1/raindrop', { authorization: `Bearer ${token}` }, {
			link: item.url, collection: { $id: Number(place) }, pleaseParse: {}, ...(item.title ? { title: item.title } : {}), ...(item.text ? { note: item.text.slice(0, 1000) } : {})
		});
		return true;
	}
	const auth = { authorization: `Token ${link.token ?? ''}` };
	if (place === 'reader') {
		if (!item.url) return false;
		await post(fetcher, 'https://readwise.io/api/v3/save/', auth, {
			url: item.url, location: 'later', saved_using: 'Sandtable', ...(item.title ? { title: item.title } : {}), ...(item.text ? { summary: item.text.slice(0, 1000) } : {})
		});
		return true;
	}
	if (!item.text) return false;
	await post(fetcher, 'https://readwise.io/api/v2/highlights/', auth, {
		highlights: [{ text: item.text, title: item.title || 'From Sandtable', source_type: 'sandtable', category: 'articles', ...(item.url ? { source_url: item.url } : {}) }]
	});
	return true;
}

/**
 * Sends each thing to one place, one at a time, stopping at the first refusal that would refuse the
 * rest too (a sign-in that can't write, or being asked to slow down).
 */
export async function sendItems(context: SendContext, source: SendSource, place: string, items: SendItem[]): Promise<SendResult> {
	const result: SendResult = { sent: 0, skipped: 0, failed: 0, urls: [] };
	if (source === 'raindrop' && !/^-?\d{1,12}$/.test(place)) return { ...result, error: 'No such collection.' };
	if (source === 'readwise' && !READWISE_PLACES.some((one) => one.id === place)) return { ...result, error: 'No such place in Readwise.' };
	if (source === 'arena' && !/^[\w-]{1,120}$/.test(place)) return { ...result, error: 'No such channel.' };
	for (const [at, item] of items.entries()) {
		try {
			if (await sendOne(context, source, place, item)) {
				result.sent++;
				if (item.url) result.urls.push(item.url);
			} else result.skipped++;
		} catch (error) {
			const status = error instanceof Refused ? error.status : 0;
			if (status === 401 || status === 403) return { ...result, failed: result.failed + items.length - at, reconnect: true, error: `${NAMES[source]} didn’t allow it. Connect ${NAMES[source]} again from your account page to allow sending.` };
			if (status === 429) return { ...result, failed: result.failed + items.length - at, error: `${NAMES[source]} asked to slow down. Try the rest in a minute.` };
			// Only the status: nothing of a token or of what was sent belongs in a log.
			console.error(JSON.stringify({ event: 'source_send_failed', source, status }));
			result.failed++;
		}
	}
	if (result.failed && !result.sent) result.error = `${NAMES[source]} didn’t take ${result.failed === 1 ? 'it' : 'them'}. Try again in a moment.`;
	return result;
}

/** An address as compared with what is kept: no fragment, no trailing slash, no `www.`. */
export function sameAddress(value: string): string {
	try {
		const url = new URL(value);
		url.hash = '';
		const host = url.hostname.toLowerCase().replace(/^www\./, '');
		return `${host}${url.pathname.replace(/\/+$/, '')}${url.search}`;
	} catch {
		return value.trim();
	}
}

/** The forms an address may be kept under elsewhere: with or without `www.`, `https`, a trailing slash or a fragment. */
export function addressForms(value: string): string[] {
	let url: URL;
	try {
		url = new URL(value);
	} catch {
		return [value];
	}
	if (url.protocol !== 'https:' && url.protocol !== 'http:') return [value];
	const bare = url.hostname.toLowerCase().replace(/^www\./, '');
	const port = url.port ? `:${url.port}` : '';
	const path = url.pathname.replace(/\/+$/, '');
	const forms = new Set([value]);
	for (const scheme of ['https:', 'http:']) for (const host of [bare, `www.${bare}`]) for (const tail of [path, `${path}/`]) forms.add(`${scheme}//${host}${port}${tail}${url.search}`);
	return [...forms];
}

/** Where one address is kept in a source: the places there it is in, and where to open it there. */
export interface WhereKept { source: string; places: string[]; open?: string }

/** What a new channel is: anyone can see it, only its owner adds to it, so it is one the copy keeps too. */
export const NEW_CHANNEL_VISIBILITY = 'closed';

export interface NewChannel { place?: { id: string; name: string }; reconnect?: boolean; error?: string }

/** Makes an Are.na channel with the person's own sign-in, to send to. */
export async function createArenaChannel(fetcher: Fetcher, token: string, given: unknown): Promise<NewChannel> {
	const title = typeof given === 'string' ? given.replace(/\s+/g, ' ').trim().slice(0, 120) : '';
	if (!title) return { error: 'Give the channel a name.' };
	try {
		const made = await post(fetcher, 'https://api.are.na/v3/channels', { authorization: `Bearer ${token}` }, { title, visibility: NEW_CHANNEL_VISIBILITY });
		const slug = typeof made.slug === 'string' ? made.slug : made.id !== undefined ? String(made.id) : '';
		if (!/^[\w-]{1,120}$/.test(slug)) return { error: 'Are.na made the channel but didn’t say where. Refresh and look for it.' };
		return { place: { id: slug, name: typeof made.title === 'string' && made.title.trim() ? made.title.trim() : title } };
	} catch (error) {
		const status = error instanceof Refused ? error.status : 0;
		if (status === 401 || status === 403) return { reconnect: true, error: 'Are.na didn’t allow it. Connect Are.na again from your account page to allow making channels.' };
		console.error(JSON.stringify({ event: 'arena_channel_failed', status }));
		return { error: status === 429 ? 'Are.na asked to slow down. Try again in a minute.' : 'Are.na didn’t make the channel. Try again in a moment.' };
	}
}
