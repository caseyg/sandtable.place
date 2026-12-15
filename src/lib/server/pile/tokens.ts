/**
 * Personal access tokens for Sandpile's API and MCP server. A token is shown to its maker once, as
 * `pile_<random>`, and only its SHA-256 is kept (`api_tokens`, migration 0005).
 *
 * Privacy: a token reads public saves only. Private saves (Readwise, browser bookmarks, uploads,
 * private Raindrop collections) are read only when the person consented for that token, and only
 * from the sources named when they did (`privateSources`). A source that gains private saves later
 * isn't covered until the person makes a new token.
 */
import { randomToken, sha256 } from '../social/dpop';

export const TOKEN_PREFIX = 'pile_';
/** Tokens one person can hold at once. */
export const MAX_TOKENS = 25;
/** `read` reads saves; `save` (apps signed in with Sandpile only) adds to the app's own private collection. */
export const SCOPES = ['read', 'save'] as const;
export type Scope = (typeof SCOPES)[number];

/** What a token may read, once it's known whose it is. */
export interface TokenGrant {
	tokenId: string;
	userId: string;
	scopes: Scope[];
	/** Sources whose private saves this token may read; empty for public only. */
	privateSources: string[];
	/** Sources whose public saves this token may read; absent or null for every source. */
	publicSources?: string[] | null;
	/** An app's token: its client id, and the name its collection goes by. */
	clientId?: string | null;
	appName?: string;
	/** An app's own collection, as the start of its saves' ids (`appTag`): set for apps, so they can read back what they saved. */
	appTag?: string | null;
}

/** Which sources a grant opens, as kept in the `private_sources` column. */
export interface GrantSources { public: string[] | null; private: string[]; /** The app may save into its own collection. */ save?: boolean }

const SOURCE_ID = /^[a-z]{2,20}$/;
const cleanSources = (list: unknown): string[] => (Array.isArray(list) ? [...new Set(list.filter((source): source is string => typeof source === 'string' && SOURCE_ID.test(source)))].sort() : []);

/**
 * Kept as a plain list of private sources (every public source allowed: personal tokens, older
 * grants), or as `{"public":[…],"private":[…]}` when the person picked sites one by one.
 */
export function encodeSources(given: string[] | GrantSources): string | null {
	if (Array.isArray(given)) { const list = cleanSources(given); return list.length ? JSON.stringify(list) : null; }
	if (given.public === null && !given.save) return encodeSources(given.private);
	return JSON.stringify({ public: given.public === null ? null : cleanSources(given.public), private: cleanSources(given.private), ...(given.save ? { save: true } : {}) });
}

export function decodeSources(text: string | null): GrantSources {
	let value: unknown = null;
	try { value = text ? JSON.parse(text) : null; } catch { /* nothing granted beyond public */ }
	if (Array.isArray(value)) return { public: null, private: cleanSources(value) };
	if (value && typeof value === 'object') {
		const object = value as Record<string, unknown>;
		return { public: object.public === null ? null : cleanSources(object.public), private: cleanSources(object.private), ...(object.save === true ? { save: true } : {}) };
	}
	return { public: null, private: [] };
}

/** A token as its owner sees it in the list: never the token itself. */
export interface TokenView {
	id: string;
	name: string;
	/** The token's last four characters, to tell tokens apart. */
	hint: string;
	scopes: Scope[];
	privateSources: string[];
	/** Null when every source's public saves are open. */
	publicSources: string[] | null;
	created: string;
	lastUsed: string | null;
	uses: number;
}

interface Row { id: string; user_id: string; name: string; hint: string; scopes: string; private_sources: string | null; created: string; last_used: string | null; uses: number; revoked: string | null }

const parse = <T>(text: string | null, fallback: T): T => { try { return text ? (JSON.parse(text) as T) : fallback; } catch { return fallback; } };
const view = (row: Row): TokenView => ({
	id: row.id, name: row.name, hint: row.hint, scopes: parse<Scope[]>(row.scopes, ['read']), privateSources: decodeSources(row.private_sources).private, publicSources: decodeSources(row.private_sources).public,
	created: row.created, lastUsed: row.last_used, uses: row.uses
});

export const isTokenShape = (value: unknown): value is string => typeof value === 'string' && /^pile_[A-Za-z0-9_-]{40,60}$/.test(value);

/** A cleaned-up name for a token, or null when nothing usable was given. */
export function tokenName(value: unknown): string | null {
	if (typeof value !== 'string') return null;
	const name = value.replace(/\s+/g, ' ').trim().slice(0, 60);
	return name || null;
}

/** Makes a token. Answers the token itself, which is never shown again, and how it is listed. */
export async function createToken(db: D1Database, userId: string, given: { name: string; privateSources?: string[] }): Promise<{ token: string; view: TokenView } | { refused: 'too_many' }> {
	const count = await db.prepare('SELECT count(*) AS n FROM api_tokens WHERE user_id = ? AND client_id IS NULL AND revoked IS NULL').bind(userId).first<{ n: number }>();
	if ((count?.n ?? 0) >= MAX_TOKENS) return { refused: 'too_many' };
	const token = `${TOKEN_PREFIX}${randomToken(32)}`;
	const id = `tok_${randomToken(9)}`;
	const privateSources = [...new Set(given.privateSources ?? [])].filter((source) => /^[a-z]{2,20}$/.test(source)).sort();
	const row: Row = {
		id, user_id: userId, name: given.name, hint: token.slice(-4), scopes: JSON.stringify(['read']),
		private_sources: privateSources.length ? JSON.stringify(privateSources) : null, created: new Date().toISOString(), last_used: null, uses: 0, revoked: null
	};
	await db.prepare('INSERT INTO api_tokens (id, user_id, token_hash, name, hint, scopes, private_sources, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
		.bind(row.id, userId, await sha256(token), row.name, row.hint, row.scopes, row.private_sources, row.created).run();
	return { token, view: view(row) };
}

export async function listTokens(db: D1Database, userId: string): Promise<TokenView[]> {
	const { results } = await db.prepare('SELECT * FROM api_tokens WHERE user_id = ? AND client_id IS NULL AND revoked IS NULL ORDER BY created DESC').bind(userId).all<Row>();
	return results.map(view);
}

/** Revokes one of the person's own tokens. Answers whether there was one to revoke. */
export async function revokeToken(db: D1Database, userId: string, id: string): Promise<boolean> {
	const result = await db.prepare('UPDATE api_tokens SET revoked = ? WHERE id = ? AND user_id = ? AND client_id IS NULL AND revoked IS NULL').bind(new Date().toISOString(), id, userId).run();
	return (result.meta?.changes ?? 0) > 0;
}

/** Whose a token is and what it may read, or null for an unknown, malformed, revoked or expired one. Counts the use. */
export async function tokenGrant(db: D1Database, token: string | null | undefined): Promise<TokenGrant | null> {
	if (!isTokenShape(token)) return null;
	const row = await db.prepare('SELECT * FROM api_tokens WHERE token_hash = ? AND revoked IS NULL').bind(await sha256(token)).first<Row & { expires?: string | null; client_id?: string | null }>();
	// App tokens ("Sign in with Sandpile") expire within the hour; personal ones don't.
	if (!row || (row.expires && row.expires < new Date().toISOString())) return null;
	await db.prepare('UPDATE api_tokens SET last_used = ?, uses = uses + 1 WHERE id = ?').bind(new Date().toISOString(), row.id).run();
	const shown = view(row);
	const app = row.client_id ? { clientId: row.client_id, appName: row.name, appTag: await appTag(row.client_id) } : {};
	return { tokenId: row.id, userId: row.user_id, scopes: shown.scopes, privateSources: shown.privateSources, publicSources: shown.publicSources, ...app };
}

/** The token in an `Authorization: Bearer …` header. */
export function bearer(request: Request): string | null {
	const header = request.headers.get('authorization') ?? '';
	const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
	return match ? match[1] : null;
}

/** The start of every save an app makes: a short hash of its client id, so long client ids (URLs) stay out of keys. */
export async function appTag(clientId: string): Promise<string> {
	return `a${(await sha256(`app:${clientId}`)).replace(/[^A-Za-z0-9]/g, '').slice(0, 12)}`;
}
