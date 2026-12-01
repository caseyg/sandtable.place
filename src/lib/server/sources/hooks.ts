/**
 * Webhook addresses: a service (Readwise) pushes what is new to `/api/sources/<source>/hook/<token>`,
 * an address only its owner was shown. D1 keeps a hash of the token beside the person's id, which is how a
 * delivery, which carries no session, finds whose copy it is for; the token itself is kept in that person's
 * own copy (`SourceStore.setHook`), which checks it again before anything is taken in.
 *
 * Making a new address forgets the old one, so an address that got out can be replaced in one press.
 */
import { randomToken, sha256 } from '../social/dpop';

interface Db { prepare(query: string): { bind(...values: unknown[]): { run(): Promise<unknown>; first<T = unknown>(): Promise<T | null> } } }

/** The sources that can push to a webhook. */
export const HOOK_SOURCES = ['readwise'] as const;
export type HookSource = (typeof HOOK_SOURCES)[number];
export const isHookSource = (value: unknown): value is HookSource => (HOOK_SOURCES as readonly unknown[]).includes(value);

/** A token as an address carries it: 43 URL-safe characters (32 random bytes). */
export const isHookToken = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value);

/** Makes a new address for a person's source, forgetting any they had. Answers its token. */
export async function makeHook(db: Db, userId: string, source: HookSource): Promise<string> {
	const token = randomToken(32);
	await dropHook(db, userId, source);
	await db.prepare('INSERT INTO source_hooks (token_hash, user_id, source, created) VALUES (?, ?, ?, ?)').bind(await sha256(token), userId, source, new Date().toISOString()).run();
	return token;
}

/** Forgets a person's address for a source: deliveries to it are turned away from now on. */
export async function dropHook(db: Db, userId: string, source: HookSource): Promise<void> {
	await db.prepare('DELETE FROM source_hooks WHERE user_id = ? AND source = ?').bind(userId, source).run();
}

/** Whose address this is, for this source, or null. */
export async function hookOwner(db: Db, source: HookSource, token: string): Promise<string | null> {
	if (!isHookToken(token)) return null;
	const row = await db.prepare('SELECT user_id FROM source_hooks WHERE token_hash = ? AND source = ?').bind(await sha256(token), source).first<{ user_id: string }>();
	return row?.user_id ?? null;
}

/** Whether two secrets are the same, compared by hash so the time taken says nothing about where they differ. */
export async function sameSecret(kept: string, given: string): Promise<boolean> {
	const [a, b] = await Promise.all([sha256(kept), sha256(given)]);
	let differ = a.length ^ b.length;
	for (let i = 0; i < Math.min(a.length, b.length); i++) differ |= a.charCodeAt(i) ^ b.charCodeAt(i);
	return differ === 0;
}
