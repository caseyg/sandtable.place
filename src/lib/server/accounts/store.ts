/**
 * People and how they sign in, kept in D1 (binding `DB`, schema in `migrations/`). Everything here
 * takes the database as its first argument so tests can hand it an in-memory one.
 *
 * Sign-in is an emailed link; a signed-in person can then add passkeys. Joining needs an invite
 * unless an admin has opened sign-up (`settings.open_signup`). The very first person to sign in on
 * a fresh site becomes its admin, and only the address in the ADMIN_EMAIL secret may be that person.
 */
import { randomToken, sha256 } from '../social/dpop';

export interface User {
	id: string;
	email: string;
	name: string;
	handle: string | null;
	admin: boolean;
	created: string;
}

/** A signed-in person, as every request sees them. */
export interface Viewer extends User {
	/** Sent back in `x-csrf-token` by every change, so another site can't make one. */
	csrf: string;
}

interface UserRow { id: string; email: string; name: string; handle: string | null; admin: number; created: string }

export const SESSION_COOKIE = '__Host-sandtable-session';
export const SESSION_DAYS = 60;
export const LINK_MINUTES = 15;

const toUser = (row: UserRow): User => ({ id: row.id, email: row.email, name: row.name, handle: row.handle, admin: !!row.admin, created: row.created });
const later = (ms: number, now = Date.now()) => new Date(now + ms).toISOString();
const nowIso = () => new Date().toISOString();

export const normalEmail = (value: unknown): string | null => {
	if (typeof value !== 'string') return null;
	const email = value.trim().toLowerCase();
	return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null;
};

export const validHandle = (value: unknown): value is string => typeof value === 'string' && /^[a-z0-9][a-z0-9-]{1,29}$/.test(value);

/* Settings */

export async function setting(db: D1Database, key: string): Promise<string | null> {
	return (await db.prepare('SELECT value FROM settings WHERE key = ?').bind(key).first<{ value: string }>())?.value ?? null;
}

export async function setSetting(db: D1Database, key: string, value: string): Promise<void> {
	await db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').bind(key, value).run();
}

export async function siteSettings(db: D1Database): Promise<{ openSignup: boolean }> {
	return { openSignup: (await setting(db, 'open_signup')) === 'true' };
}

/* People */

export async function userById(db: D1Database, id: string): Promise<User | null> {
	const row = await db.prepare('SELECT * FROM users WHERE id = ?').bind(id).first<UserRow>();
	return row ? toUser(row) : null;
}

export async function userByEmail(db: D1Database, email: string): Promise<User | null> {
	const row = await db.prepare('SELECT * FROM users WHERE email = ?').bind(email).first<UserRow>();
	return row ? toUser(row) : null;
}

export async function userByHandle(db: D1Database, handle: string): Promise<User | null> {
	const row = await db.prepare('SELECT * FROM users WHERE handle = ?').bind(handle).first<UserRow>();
	return row ? toUser(row) : null;
}

export async function listUsers(db: D1Database): Promise<User[]> {
	const { results } = await db.prepare('SELECT * FROM users ORDER BY created').all<UserRow>();
	return results.map(toUser);
}

async function createUser(db: D1Database, email: string): Promise<User> {
	const first = !(await db.prepare('SELECT 1 FROM users LIMIT 1').first());
	const id = randomToken(12);
	const name = email.split('@')[0].slice(0, 60);
	await db.prepare('INSERT INTO users (id, email, name, admin, created) VALUES (?, ?, ?, ?, ?)').bind(id, email, name, first ? 1 : 0, nowIso()).run();
	return (await userById(db, id))!;
}

export async function updateProfile(db: D1Database, id: string, changes: { name?: string; handle?: string | null }): Promise<User | null> {
	if (changes.name !== undefined) await db.prepare('UPDATE users SET name = ? WHERE id = ?').bind(changes.name.trim().slice(0, 80), id).run();
	if (changes.handle !== undefined) await db.prepare('UPDATE users SET handle = ? WHERE id = ?').bind(changes.handle, id).run();
	return userById(db, id);
}

/** Removes the person and, by cascade, their sessions, passkeys and table summaries. */
export async function deleteUser(db: D1Database, id: string): Promise<void> {
	await db.batch([
		db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(id),
		db.prepare('DELETE FROM passkeys WHERE user_id = ?').bind(id),
		db.prepare('DELETE FROM tables WHERE owner = ?').bind(id),
		db.prepare('UPDATE invites SET created_by = NULL WHERE created_by = ?').bind(id),
		db.prepare('DELETE FROM users WHERE id = ?').bind(id)
	]);
}

/* Invites */

export interface Invite { code: string; note: string; uses: number | null; created: string; expires: string | null; createdBy: string | null }

export async function createInvite(db: D1Database, by: string, options: { note?: string; uses?: number | null; days?: number | null } = {}): Promise<Invite> {
	const code = randomToken(9);
	const uses = options.uses === undefined ? 1 : options.uses;
	const expires = options.days ? later(options.days * 86400_000) : null;
	await db.prepare('INSERT INTO invites (code, created_by, note, uses, created, expires) VALUES (?, ?, ?, ?, ?, ?)').bind(code, by, (options.note ?? '').slice(0, 120), uses, nowIso(), expires).run();
	return { code, note: options.note ?? '', uses, created: nowIso(), expires, createdBy: by };
}

export async function listInvites(db: D1Database): Promise<Invite[]> {
	const { results } = await db.prepare('SELECT * FROM invites ORDER BY created DESC').all<{ code: string; note: string; uses: number | null; created: string; expires: string | null; created_by: string | null }>();
	return results.map((row) => ({ code: row.code, note: row.note, uses: row.uses, created: row.created, expires: row.expires, createdBy: row.created_by }));
}

export async function deleteInvite(db: D1Database, code: string): Promise<void> {
	await db.prepare('DELETE FROM invites WHERE code = ?').bind(code).run();
}

/** Whether an invite can still be used; doesn't use it. */
export async function inviteValid(db: D1Database, code: string | null | undefined): Promise<boolean> {
	if (!code) return false;
	const row = await db.prepare('SELECT uses, expires FROM invites WHERE code = ?').bind(code).first<{ uses: number | null; expires: string | null }>();
	return !!row && (row.uses === null || row.uses > 0) && (!row.expires || row.expires > nowIso());
}

async function useInvite(db: D1Database, code: string): Promise<boolean> {
	const result = await db.prepare('UPDATE invites SET uses = uses - 1 WHERE code = ? AND uses > 0 AND (expires IS NULL OR expires > ?)').bind(code, nowIso()).run();
	if (result.meta.changes) return true;
	return !!(await db.prepare('SELECT 1 FROM invites WHERE code = ? AND uses IS NULL AND (expires IS NULL OR expires > ?)').bind(code, nowIso()).first());
}

/* Email links */

export type LinkRefusal = 'invite_needed';

/**
 * Makes a one-time sign-in link for this address, or says why not. Someone who already has an
 * account always gets one; someone new needs a valid invite, unless sign-up is open or the site
 * has nobody yet.
 */
export async function createEmailLink(db: D1Database, email: string, options: { invite?: string | null; returnTo?: string | null; admin?: string | null } = {}): Promise<{ token: string } | { refused: LinkRefusal }> {
	const existing = await userByEmail(db, email);
	if (!existing) {
		// The first account is the admin's: only the address in the ADMIN_EMAIL secret may make it.
		const empty = !(await db.prepare('SELECT 1 FROM users LIMIT 1').first());
		if (empty) {
			if (!options.admin || normalEmail(options.admin) !== email) return { refused: 'invite_needed' };
		} else {
			const { openSignup } = await siteSettings(db);
			if (!openSignup && !(await inviteValid(db, options.invite))) return { refused: 'invite_needed' };
		}
	}
	const token = randomToken(32);
	await db.prepare('DELETE FROM email_links WHERE expires < ?').bind(nowIso()).run();
	await db.prepare('INSERT INTO email_links (token_hash, email, invite, return_to, expires) VALUES (?, ?, ?, ?, ?)').bind(await sha256(token), email, options.invite ?? null, options.returnTo ?? null, later(LINK_MINUTES * 60_000)).run();
	return { token };
}

/** Uses an emailed link: the person it signs in (made now if new) and where to send them. */
export async function redeemEmailLink(db: D1Database, token: string): Promise<{ user: User; returnTo: string | null } | null> {
	if (!token || token.length > 100) return null;
	const hash = await sha256(token);
	const row = await db.prepare('DELETE FROM email_links WHERE token_hash = ? AND expires > ? RETURNING email, invite, return_to').bind(hash, nowIso()).first<{ email: string; invite: string | null; return_to: string | null }>();
	if (!row) return null;
	let user = await userByEmail(db, row.email);
	if (!user) {
		const empty = !(await db.prepare('SELECT 1 FROM users LIMIT 1').first());
		const { openSignup } = await siteSettings(db);
		if (!empty && !openSignup && !(row.invite && (await useInvite(db, row.invite)))) return null;
		user = await createUser(db, row.email);
	}
	return { user, returnTo: row.return_to };
}

/* Sessions */

export async function startSession(db: D1Database, userId: string): Promise<{ cookie: string; csrf: string; token: string }> {
	const token = randomToken(32);
	const csrf = randomToken(24);
	await db.prepare('INSERT INTO sessions (token_hash, user_id, csrf, created, expires) VALUES (?, ?, ?, ?, ?)').bind(await sha256(token), userId, csrf, nowIso(), later(SESSION_DAYS * 86400_000)).run();
	return { cookie: `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}`, csrf, token };
}

export const CLEAR_SESSION = `${SESSION_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;

export function readCookie(request: Request, name: string): string | undefined {
	const value = request.headers.get('cookie')?.split(';').map((part) => part.trim()).find((part) => part.startsWith(`${name}=`))?.slice(name.length + 1);
	return value && value.length <= 200 ? value : undefined;
}

export async function sessionViewer(db: D1Database, token: string | undefined): Promise<Viewer | null> {
	if (!token) return null;
	const row = await db
		.prepare('SELECT users.*, sessions.csrf AS csrf FROM sessions JOIN users ON users.id = sessions.user_id WHERE sessions.token_hash = ? AND sessions.expires > ?')
		.bind(await sha256(token), nowIso())
		.first<UserRow & { csrf: string }>();
	return row ? { ...toUser(row), csrf: row.csrf } : null;
}

export async function endSession(db: D1Database, token: string | undefined): Promise<void> {
	if (token) await db.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha256(token)).run();
}

/* Passkeys */

export interface Passkey { id: string; userId: string; publicKey: string; counter: number; transports: string[]; name: string; created: string }

interface PasskeyRow { id: string; user_id: string; public_key: string; counter: number; transports: string | null; name: string; created: string }
const toPasskey = (row: PasskeyRow): Passkey => ({ id: row.id, userId: row.user_id, publicKey: row.public_key, counter: row.counter, transports: row.transports ? (JSON.parse(row.transports) as string[]) : [], name: row.name, created: row.created });

export async function passkeysFor(db: D1Database, userId: string): Promise<Passkey[]> {
	const { results } = await db.prepare('SELECT * FROM passkeys WHERE user_id = ? ORDER BY created').bind(userId).all<PasskeyRow>();
	return results.map(toPasskey);
}

export async function passkeyById(db: D1Database, id: string): Promise<Passkey | null> {
	const row = await db.prepare('SELECT * FROM passkeys WHERE id = ?').bind(id).first<PasskeyRow>();
	return row ? toPasskey(row) : null;
}

export async function addPasskey(db: D1Database, key: Omit<Passkey, 'created'>): Promise<void> {
	await db.prepare('INSERT INTO passkeys (id, user_id, public_key, counter, transports, name, created) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(key.id, key.userId, key.publicKey, key.counter, JSON.stringify(key.transports), key.name.slice(0, 60), nowIso()).run();
}

export async function bumpPasskey(db: D1Database, id: string, counter: number): Promise<void> {
	await db.prepare('UPDATE passkeys SET counter = ? WHERE id = ?').bind(counter, id).run();
}

export async function removePasskey(db: D1Database, userId: string, id: string): Promise<void> {
	await db.prepare('DELETE FROM passkeys WHERE id = ? AND user_id = ?').bind(id, userId).run();
}

export async function keepChallenge(db: D1Database, challenge: string, userId: string | null): Promise<string> {
	const id = randomToken(16);
	await db.prepare('DELETE FROM challenges WHERE expires < ?').bind(nowIso()).run();
	await db.prepare('INSERT INTO challenges (id, challenge, user_id, expires) VALUES (?, ?, ?, ?)').bind(id, challenge, userId, later(5 * 60_000)).run();
	return id;
}

export async function takeChallenge(db: D1Database, id: string): Promise<{ challenge: string; userId: string | null } | null> {
	const row = await db.prepare('DELETE FROM challenges WHERE id = ? AND expires > ? RETURNING challenge, user_id').bind(id, nowIso()).first<{ challenge: string; user_id: string | null }>();
	return row ? { challenge: row.challenge, userId: row.user_id } : null;
}
