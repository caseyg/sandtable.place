/**
 * Sandpile with no account: the first taste, like Jina Reader's. Anyone can
 *
 * 1. pick a site and type their username, and see their recent public saves there
 *    (`recentPublic`: Bluesky, Mastodon, Are.na, and Raindrop where its public page answers);
 * 2. have one of them (or any link) processed for free: clean text, a screenshot, tags and a
 *    vector (`processLink`), and get a starter key, `pile_…`, good for one more;
 * 3. sign in to claim the key (`claimKey`). The key doesn't change: claiming makes it one of the
 *    account's API tokens (public saves only), and it keeps processing links on the account's
 *    allowance, later its credits. Unclaimed keys stop working a day after they're made.
 *
 * Costs are capped twice: one free request per visitor a day (by a hash of their address, never
 * the address), and `DAILY_CAP` free requests a day for everyone together.
 */
import { randomToken, sha256 } from '../social/dpop';
import { isTokenShape, TOKEN_PREFIX } from './tokens';
import { balanceOf } from './billing';
import { safePublicFetch, type PublicFetcher } from '../net/public-fetch';
import { readPageText, renderedPage } from '../sources/page';
import { unfurl } from '../net/unfurl';
import { warmScreenshot, screenshotTarget, type ScreenshotEnvironment } from '../screenshot';
import { EMBED_DIMENSIONS, EMBED_MODEL } from '../sources/embed';
import { textModel, type TextModelEnv } from '../text-model';
import { PRICES, USUAL } from '../../source-estimate';

/** Free requests a day, everyone together. A spike costs cents. */
export const DAILY_CAP = 300;
/** Requests a starter key makes in all: the free one it came with, and one more. */
export const KEY_USES = 2;
/** How long an unclaimed key lasts. */
export const KEY_HOURS = 24;
/** Links a claimed key may process beyond its first two, until the account has credits. */
export const CLAIMED_ALLOWANCE = 25;
const TEXT_MAX = 20_000;
const USER_AGENT = 'Mozilla/5.0 (compatible; Sandpile/1.0; +https://pile.sandtable.place/docs)';
/** For APIs: Are.na's turns away anything calling itself Mozilla. */
const API_AGENT = 'Sandpile/1.0 (+https://pile.sandtable.place/docs)';

export const SITES = ['bluesky', 'mastodon', 'arena', 'raindrop'] as const;
export type Site = (typeof SITES)[number];
export const SITE_NAMES: Record<Site, string> = { bluesky: 'Bluesky', mastodon: 'Mastodon', arena: 'Are.na', raindrop: 'Raindrop' };

export class TryError extends Error {
	constructor(public code: string, message: string, public status = 400) { super(message); }
	body() { return { error: { type: this.code === 'rate_limited' || this.code === 'daily_cap' ? 'rate_limit_error' : 'invalid_request_error', code: this.code, message: this.message } }; }
}

/** One of someone's recent public saves, to pick from. */
export interface RecentItem { url: string; title: string; when: string | null; kind: string; image: string | null }

/** Who they are there, and how much they have, for "sign in to process all N". */
export interface RecentAnswer { site: Site; user: string; name: string | null; total: number | null; items: RecentItem[] }

const clip = (text: string, max: number) => { const flat = text.replace(/\s+/g, ' ').trim(); return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat; };
const stripHtml = (html: string) => html.replace(/<br\s*\/?>/gi, ' ').replace(/<\/p>/gi, ' ').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&#x27;/g, "'");

async function json<T>(fetcher: PublicFetcher, url: string): Promise<T> {
	const response = await fetcher(url, { headers: { accept: 'application/json', 'user-agent': API_AGENT }, signal: AbortSignal.timeout(10_000) });
	if (response.status === 404 || response.status === 400) throw new TryError('user_not_found', 'No public account by that name there.', 404);
	if (!response.ok) throw new TryError('site_unavailable', 'That site didn’t answer just now. Try again, or paste a link instead.', 502);
	return (await response.json()) as T;
}

/** A username as typed, cleaned: no @, no profile URL around it. */
export function cleanUser(site: Site, typed: string): string {
	let user = typed.trim();
	try {
		if (/^https?:\/\//i.test(user)) {
			const url = new URL(user);
			const parts = url.pathname.split('/').filter(Boolean);
			if (site === 'bluesky') user = parts[0] === 'profile' ? parts[1] ?? '' : '';
			else if (site === 'mastodon') user = parts[0]?.startsWith('@') ? `${parts[0]}@${url.host}` : '';
			else if (site === 'arena') user = parts[0] ?? '';
			else if (site === 'raindrop') user = url.host.endsWith('.raindrop.page') ? url.host.split('.')[0] : '';
		}
	} catch { /* as typed */ }
	user = user.replace(/^@/, '');
	const shapes: Record<Site, RegExp> = {
		bluesky: /^[a-z0-9.-]{3,253}$|^did:plc:[a-z0-9]{24}$/i,
		mastodon: /^[a-z0-9_]{1,30}@[a-z0-9.-]{3,253}$/i,
		arena: /^[a-z0-9-]{1,80}$/i,
		raindrop: /^[a-z0-9_-]{1,60}$/i
	};
	if (!shapes[site].test(user)) {
		throw new TryError('user_invalid', site === 'mastodon' ? 'Type your full Mastodon address, like name@mastodon.social.' : `That doesn’t look like a ${SITE_NAMES[site]} username.`);
	}
	return site === 'bluesky' && !user.includes('.') && !user.startsWith('did:') ? `${user}.bsky.social` : user;
}

/** Someone's newest public saves on a site, newest first, at most `limit`. Reads only what anyone can see. */
export async function recentPublic(site: Site, typed: string, fetcher: PublicFetcher = safePublicFetch, limit = 8): Promise<RecentAnswer> {
	const user = cleanUser(site, typed);
	if (site === 'bluesky') {
		const api = 'https://public.api.bsky.app/xrpc';
		const [profile, feed] = await Promise.all([
			json<{ handle: string; displayName?: string; postsCount?: number }>(fetcher, `${api}/app.bsky.actor.getProfile?actor=${encodeURIComponent(user)}`),
			json<{ feed: { post: { uri: string; author: { handle: string }; record?: { text?: string; createdAt?: string }; embed?: { external?: { uri?: string; title?: string; thumb?: string }; images?: { thumb?: string }[] } }; reason?: unknown }[] }>(fetcher, `${api}/app.bsky.feed.getAuthorFeed?actor=${encodeURIComponent(user)}&limit=30&filter=posts_no_replies`)
		]);
		const items = feed.feed.filter((entry) => !entry.reason && entry.post.author.handle === profile.handle).slice(0, limit).map(({ post }) => {
			const link = post.embed?.external;
			const own = `https://bsky.app/profile/${post.author.handle}/post/${post.uri.split('/').pop()}`;
			return {
				url: link?.uri?.startsWith('https://') ? link.uri : own,
				title: clip(link?.title || post.record?.text || 'A post', 140),
				when: post.record?.createdAt ?? null,
				kind: link?.uri ? 'link' : 'post',
				image: link?.thumb ?? post.embed?.images?.[0]?.thumb ?? null
			};
		});
		return { site, user: profile.handle, name: profile.displayName || null, total: profile.postsCount ?? null, items };
	}
	if (site === 'mastodon') {
		const [name, server] = user.split('@');
		const account = await json<{ id: string; acct: string; display_name?: string; statuses_count?: number }>(fetcher, `https://${server}/api/v1/accounts/lookup?acct=${encodeURIComponent(name)}`);
		const statuses = await json<{ url?: string; uri: string; content: string; created_at: string; card?: { url?: string; title?: string; image?: string } | null; media_attachments?: { preview_url?: string }[]; visibility?: string }[]>(fetcher, `https://${server}/api/v1/accounts/${encodeURIComponent(account.id)}/statuses?limit=30&exclude_reblogs=true&exclude_replies=true`);
		const items = statuses.filter((status) => status.visibility === undefined || status.visibility === 'public').slice(0, limit).map((status) => ({
			url: status.card?.url?.startsWith('https://') ? status.card.url : (status.url ?? status.uri),
			title: clip(status.card?.title || stripHtml(status.content) || 'A post', 140),
			when: status.created_at,
			kind: status.card?.url ? 'link' : 'post',
			image: status.card?.image ?? status.media_attachments?.[0]?.preview_url ?? null
		}));
		return { site, user: `${name}@${server}`, name: account.display_name || null, total: account.statuses_count ?? null, items };
	}
	if (site === 'arena') {
		const api = 'https://api.are.na/v3';
		const [profile, blocks] = await Promise.all([
			json<{ slug: string; name?: string; counts?: { blocks?: number } }>(fetcher, `${api}/users/${encodeURIComponent(user)}`),
			json<{ meta?: { total_count?: number }; data: { id: number; type: string; title?: string | null; created_at: string; source?: { url?: string; title?: string } | null; image?: { src?: string; thumb?: { src?: string } } | null; visibility?: string }[] }>(fetcher, `${api}/users/${encodeURIComponent(user)}/contents?type=Block&per=${limit * 2}&sort=created_at_desc`)
		]);
		const items = blocks.data.filter((block) => !block.visibility || block.visibility === 'public').slice(0, limit).map((block) => ({
			url: block.source?.url?.startsWith('https://') ? block.source.url : `https://www.are.na/block/${block.id}`,
			title: clip(block.title || block.source?.title || `${block.type} block`, 140),
			when: block.created_at,
			kind: block.type.toLowerCase(),
			image: block.image?.thumb?.src ?? block.image?.src ?? null
		}));
		return { site, user: profile.slug, name: profile.name || null, total: blocks.meta?.total_count ?? profile.counts?.blocks ?? null, items };
	}
	// Raindrop has no public API by username; its public page lists public collections, when it lets us read it.
	const page = await fetcher(`https://${user}.raindrop.page/`, { headers: { accept: 'text/html', 'user-agent': USER_AGENT }, signal: AbortSignal.timeout(10_000) }).catch(() => null);
	if (!page?.ok) throw new TryError('site_unavailable', 'Raindrop didn’t show that public page to us. Paste a link from one of your public collections instead.', 502);
	const html = await page.text();
	const items: RecentItem[] = [];
	for (const match of html.matchAll(/<a[^>]+href="(https:\/\/[^"]+)"[^>]*>([^<]{3,200})<\/a>/g)) {
		const url = match[1];
		if (/raindrop\.(io|page)/.test(new URL(url).host) || items.some((item) => item.url === url)) continue;
		items.push({ url, title: clip(stripHtml(match[2]), 140), when: null, kind: 'link', image: null });
		if (items.length >= limit) break;
	}
	if (!items.length) throw new TryError('nothing_public', 'No public Raindrop links found there. Paste a link instead.', 404);
	return { site, user, name: null, total: null, items };
}

export interface TryEnv extends ScreenshotEnvironment, TextModelEnv {
	DB?: D1Database;
	AI?: TextModelEnv['AI'];
}

/** What the free request answers: the item, as Sandpile keeps it. */
export interface ProcessedItem {
	object: 'item';
	url: string;
	title: string;
	site: string | null;
	description: string | null;
	image: string | null;
	text: string;
	words: number;
	screenshot_url: string | null;
	tags: string[];
	embedding: { model: string; dimensions: number; vector: number[] } | null;
}

export async function tagsFor(env: TryEnv, title: string, text: string): Promise<string[]> {
	const model = textModel(env);
	if (!model || !text.trim()) return [];
	try {
		const answer = await model.complete(
			'You tag saved web pages. Answer with a JSON array of 3 to 6 short lowercase topic tags, nothing else.',
			`Title: ${title}\n\n${text.slice(0, 4000)}`,
			{ maxTokens: 60, signal: AbortSignal.timeout(12_000) }
		);
		const found = answer.text.match(/\[[\s\S]*?\]/);
		const tags = found ? (JSON.parse(found[0]) as unknown[]) : [];
		return [...new Set(tags.filter((tag): tag is string => typeof tag === 'string').map((tag) => tag.toLowerCase().replace(/[^a-z0-9 -]/g, '').trim()).filter((tag) => tag.length > 1 && tag.length < 30))].slice(0, 6);
	} catch {
		return [];
	}
}

export async function vectorFor(env: TryEnv, title: string, text: string): Promise<ProcessedItem['embedding']> {
	if (!env.AI || !text.trim()) return null;
	try {
		const answer = (await env.AI.run(EMBED_MODEL, { input: [`title: ${title || 'none'} | text: ${text.slice(0, 6000)}`], dimensions: EMBED_DIMENSIONS })) as { data?: { embedding?: number[] }[] };
		const vector = answer.data?.[0]?.embedding;
		return vector?.length ? { model: EMBED_MODEL, dimensions: vector.length, vector: vector.map((value) => Math.round(value * 1e5) / 1e5) } : null;
	} catch {
		return null;
	}
}

/** One link, processed the way Sandpile processes every save: text, screenshot, tags, vector. */
export async function processLink(env: TryEnv, address: string, origin: string, fetcher?: PublicFetcher): Promise<ProcessedItem> {
	const target = screenshotTarget(address);
	if (!target || !target.startsWith('https://')) throw new TryError('url_invalid', 'Give a public https link.', 400);
	const [page, card, shot] = await Promise.all([
		readPageText(target, fetcher, renderedPage(env)),
		unfurl(target, fetcher).catch(() => null),
		warmScreenshot(env, target)
	]);
	if (!page && !card) throw new TryError('unreadable', 'That page couldn’t be read. It may need a sign-in, or block readers like ours.', 422);
	const text = (page?.text ?? '').slice(0, TEXT_MAX);
	const title = card?.title || text.split('\n').find((line) => line.trim())?.replace(/^#+\s*/, '').slice(0, 200) || new URL(target).host;
	const [tags, embedding] = await Promise.all([tagsFor(env, title, text), vectorFor(env, title, text)]);
	return {
		object: 'item',
		url: target,
		title,
		site: card?.site ?? new URL(target).host,
		description: card?.description ?? null,
		image: page?.image ?? card?.image ?? null,
		text,
		words: text ? text.split(/\s+/).filter(Boolean).length : 0,
		screenshot_url: shot ? `${origin}/api/screenshot?url=${encodeURIComponent(target)}` : null,
		tags,
		embedding
	};
}

/** What processing all of someone's saves on a site would cost, in dollars, worked out as the account page does. */
export function estimateAll(total: number | null): { items: number; dollars: number } | null {
	if (!total || total < 1) return null;
	const pictures = Math.round(total * 0.25);
	const dollars = (total * USUAL.textTokens * PRICES.embed) / 1e6 + (pictures * USUAL.imageTokens * PRICES.embed) / 1e6 + (pictures * (USUAL.readInput * PRICES.readInput + USUAL.readOutput * PRICES.readOutput)) / 1e6;
	return { items: total, dollars: Math.round(dollars * 100) / 100 };
}

const today = () => new Date().toISOString().slice(0, 10);

/** A hash of who is asking, per day, so a visitor's free request can be counted without keeping their address. */
export async function visitorOf(request: Request, day = today()): Promise<string> {
	return sha256(`${day}:${request.headers.get('cf-connecting-ip') ?? 'unknown'}`);
}

interface KeyRow { id: string; uses: number; claimed_by: string | null; created: string }

/** When an unclaimed key made at `created` stops working. */
export const expiresAt = (created: string) => new Date(Date.parse(created) + KEY_HOURS * 3_600_000).toISOString();

export interface Admitted {
	/** The new key, the first time only. */
	key: string | null;
	keyId: string;
	remaining: number;
	claimed: boolean;
	/** When an unclaimed key stops working. */
	expires_at: string | null;
}

/**
 * Whether this request may run, and the key it runs under. Without a key: one per visitor a day,
 * under the cap, and a new key comes back. With an unclaimed key: its second use, within a day.
 * With a claimed key: the account's allowance (`CLAIMED_ALLOWANCE`), then its credits, and no
 * daily cap. Counts the use before the work, so a failed page still spends it: retries can't be free.
 */
export async function admit(db: D1Database, request: Request, key: string | null, now = new Date()): Promise<Admitted> {
	const day = now.toISOString().slice(0, 10);
	if (key) {
		if (!isTokenShape(key)) throw new TryError('key_invalid', 'That isn’t a Sandpile key.', 401);
		const hash = await sha256(key);
		const row = await db.prepare('SELECT id, uses, claimed_by, created FROM try_keys WHERE key_hash = ?').bind(hash).first<KeyRow>();
		if (!row) throw new TryError('key_invalid', 'That key isn’t a starter key. Personal tokens read your saves at /v1.', 401);
		if (row.claimed_by) {
			const live = await db.prepare('SELECT id FROM api_tokens WHERE token_hash = ? AND revoked IS NULL').bind(hash).first();
			if (!live) throw new TryError('key_revoked', 'This key was revoked.', 401);
			// The free allowance, then the account's credits: the same key either way.
			const most = KEY_USES + CLAIMED_ALLOWANCE + (await balanceOf(db, row.claimed_by));
			if (row.uses >= most) throw new TryError('credits_needed', 'This key has used its free allowance and credits. Add credits at /account/credits to keep processing links with it.', 402);
			await db.prepare('UPDATE try_keys SET uses = uses + 1 WHERE id = ?').bind(row.id).run();
			return { key: null, keyId: row.id, remaining: most - row.uses - 1, claimed: true, expires_at: null };
		}
		if (expiresAt(row.created) <= now.toISOString()) throw new TryError('key_expired', 'This starter key ran out a day after it was made. Try again for a new one, or sign in.', 410);
		if (row.uses >= KEY_USES) throw new TryError('key_used', 'This starter key is used up. Claim it to keep using it: the key stays the same.', 402);
		await capped(db, day);
		await db.prepare('UPDATE try_keys SET uses = uses + 1 WHERE id = ?').bind(row.id).run();
		await counted(db, day);
		return { key: null, keyId: row.id, remaining: KEY_USES - row.uses - 1, claimed: false, expires_at: expiresAt(row.created) };
	}
	await capped(db, day);
	const visitor = await visitorOf(request, day);
	const seen = await db.prepare('SELECT id FROM try_keys WHERE visitor = ? AND created >= ?').bind(visitor, `${day}T00:00:00.000Z`).first<{ id: string }>();
	if (seen) throw new TryError('rate_limited', 'You’ve had today’s free request. Use your starter key for one more, or sign in.', 429);
	const made = `${TOKEN_PREFIX}${randomToken(32)}`;
	const id = `try_${randomToken(9)}`;
	const created = now.toISOString();
	await db.prepare('INSERT INTO try_keys (id, key_hash, uses, visitor, created) VALUES (?, ?, 1, ?, ?)').bind(id, await sha256(made), visitor, created).run();
	await counted(db, day);
	return { key: made, keyId: id, remaining: KEY_USES - 1, claimed: false, expires_at: expiresAt(created) };
}

async function capped(db: D1Database, day: string) {
	const used = await db.prepare('SELECT count FROM try_days WHERE day = ?').bind(day).first<{ count: number }>();
	if ((used?.count ?? 0) >= DAILY_CAP) throw new TryError('daily_cap', 'Today’s free requests are used up. Sign in to keep going, or come back tomorrow.', 429);
}
const counted = (db: D1Database, day: string) => db.prepare('INSERT INTO try_days (day, count) VALUES (?, 1) ON CONFLICT(day) DO UPDATE SET count = count + 1').bind(day).run();

/** Remembers which links a key processed, so claiming it brings them along. */
export async function noteProcessed(db: D1Database, keyId: string, item: ProcessedItem, from: { site?: string; user?: string } = {}): Promise<void> {
	await db.prepare('INSERT INTO try_items (key_id, url, title, site, username, created) VALUES (?, ?, ?, ?, ?, ?)')
		.bind(keyId, item.url, item.title.slice(0, 200), from.site ?? null, from.user ?? null, new Date().toISOString()).run();
}

export interface Claimed { items: { url: string; title: string }[]; site: string | null; username: string | null; hint: string; remaining: number }

/**
 * Claims a starter key for an account. The key itself doesn't change: it becomes one of the
 * account's API tokens (public saves only), and keeps processing links on the account's allowance.
 * Answers what it processed and the site and username it was used with; null when the key isn't
 * known, ran out unclaimed, or is someone else's.
 */
export async function claimKey(db: D1Database, userId: string, key: string, now = new Date()): Promise<Claimed | null> {
	if (!isTokenShape(key)) return null;
	const hash = await sha256(key);
	const row = await db.prepare('SELECT id, uses, claimed_by, created FROM try_keys WHERE key_hash = ?').bind(hash).first<KeyRow>();
	if (!row || (row.claimed_by && row.claimed_by !== userId)) return null;
	if (!row.claimed_by) {
		if (expiresAt(row.created) <= now.toISOString()) return null;
		const at = now.toISOString();
		await db.batch([
			db.prepare('UPDATE try_keys SET claimed_by = ?, claimed_at = ? WHERE id = ? AND claimed_by IS NULL').bind(userId, at, row.id),
			db.prepare('INSERT OR IGNORE INTO api_tokens (id, user_id, token_hash, name, hint, scopes, created) VALUES (?, ?, ?, ?, ?, ?, ?)')
				.bind(`tok_${randomToken(9)}`, userId, hash, 'Starter key', key.slice(-4), JSON.stringify(['read']), at)
		]);
	}
	const { results } = await db.prepare('SELECT url, title, site, username FROM try_items WHERE key_id = ? ORDER BY created').bind(row.id).all<{ url: string; title: string; site: string | null; username: string | null }>();
	const from = results.find((one) => one.site);
	return { items: results.map(({ url, title }) => ({ url, title })), site: from?.site ?? null, username: from?.username ?? null, hint: key.slice(-4), remaining: Math.max(0, KEY_USES + CLAIMED_ALLOWANCE + (await balanceOf(db, userId)) - row.uses) };
}
