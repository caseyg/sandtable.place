/**
 * One sign-in for sandtable.place and its branch previews.
 *
 * Previews run on their own addresses (`<branch>-sandtable.caseygollan.workers.dev`) with their own
 * database, so the live site's cookie and passkeys can't reach them. Instead the live site vouches
 * for the person, the way "Sign in with …" buttons do:
 *
 * 1. On a preview (one with `SIGNIN_HOME` set), `/auth/preview/start` keeps a random `state` in a
 *    cookie and sends the browser to `<home>/auth/preview?to=<preview origin>&state=…`.
 * 2. The live site checks `to` is one of its previews (`PREVIEW_HOSTS`), signs the person in there
 *    if they aren't yet, and sends the browser back to `<preview>/auth/preview/return` with a
 *    one-time code, good for two minutes and only for that preview.
 * 3. The preview checks `state`, trades the code with the live site server to server
 *    (`/api/auth/preview/redeem`), finds or makes the same person in its own database by email, and
 *    starts its own session.
 *
 * The live site only ever hands codes to addresses that match `PREVIEW_HOSTS`, which only this
 * account's Workers can serve. The live site never trusts a preview: nothing flows back.
 */
import { randomToken, sha256 } from '../social/dpop';
import { normalEmail, userByEmail, userByHandle, userById, validHandle, type User } from './store';

export const PASS_SECONDS = 120;
export const STATE_COOKIE = '__Host-sandtable-preview-state';
/** Previews of this site, when `PREVIEW_HOSTS` says nothing else. */
export const DEFAULT_PREVIEW_HOSTS = '*-sandtable.caseygollan.workers.dev';

export interface PreviewSigninEnv {
	/** Set on previews only: the live site that vouches for people, e.g. `https://sandtable.place`. */
	SIGNIN_HOME?: string;
	/** On the live site: which addresses are its previews, comma-separated, `*` for one label. */
	PREVIEW_HOSTS?: string;
	/**
	 * Previews only: a service binding to the live Worker. Reaches it directly, where a plain
	 * `fetch` from a workers.dev address to this account's own custom domain may not get through.
	 */
	HOME?: Pick<Fetcher, 'fetch'>;
}

const LOCAL = new Set(['localhost', '127.0.0.1']);

/** The home site's origin, if this deploy is a preview that signs in through it. */
export function signinHome(env: PreviewSigninEnv | undefined): string | null {
	const value = env?.SIGNIN_HOME?.trim();
	if (!value) return null;
	try {
		const url = new URL(value);
		return url.protocol === 'https:' || LOCAL.has(url.hostname) ? url.origin : null;
	} catch { return null; }
}

const globToRegExp = (glob: string) => new RegExp(`^${glob.trim().toLowerCase().split('*').map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('[a-z0-9-]+')}$`);

/** `value` as a bare origin, if it is one of this site's previews. */
export function previewOrigin(value: string | null | undefined, env: PreviewSigninEnv | undefined): string | null {
	if (!value || value.length > 200) return null;
	let url: URL;
	try { url = new URL(value); } catch { return null; }
	if (url.origin !== value.replace(/\/$/, '')) return null; // an origin only: no path, query or userinfo
	if (url.protocol !== 'https:' && !(url.protocol === 'http:' && LOCAL.has(url.hostname))) return null;
	const patterns = (env?.PREVIEW_HOSTS ?? DEFAULT_PREVIEW_HOSTS).split(',').filter((glob) => glob.trim());
	return patterns.some((glob) => globToRegExp(glob).test(url.host)) ? url.origin : null;
}

/** On the live site: a one-time code that tells `audience` who this is. */
export async function issuePass(db: D1Database, userId: string, audience: string): Promise<string> {
	const code = randomToken(32);
	await db.prepare('DELETE FROM preview_passes WHERE expires < ?').bind(new Date().toISOString()).run();
	await db.prepare('INSERT INTO preview_passes (code_hash, user_id, audience, expires) VALUES (?, ?, ?, ?)')
		.bind(await sha256(code), userId, audience, new Date(Date.now() + PASS_SECONDS * 1000).toISOString()).run();
	return code;
}

export interface Vouched { email: string; name: string; handle: string | null; admin: boolean }

/** On the live site: uses a code, once, for the preview it was made for. */
export async function redeemPass(db: D1Database, code: string, audience: string): Promise<Vouched | null> {
	if (!code || code.length > 100) return null;
	const row = await db.prepare('DELETE FROM preview_passes WHERE code_hash = ? AND expires > ? RETURNING user_id, audience')
		.bind(await sha256(code), new Date().toISOString()).first<{ user_id: string; audience: string }>();
	if (!row || row.audience !== audience) return null;
	const user = await userById(db, row.user_id);
	return user ? { email: user.email, name: user.name, handle: user.handle, admin: user.admin } : null;
}

/** On a preview: asks the live site who a code is for. */
export async function askHome(home: string, code: string, origin: string, fetcher: (input: URL, init: RequestInit) => Promise<Response> = fetch): Promise<Vouched | null> {
	try {
		const response = await fetcher(new URL('/api/auth/preview/redeem', home), {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ code, origin }),
			redirect: 'manual'
		});
		if (!response.ok) {
			console.error(JSON.stringify({ event: 'preview_signin_refused', status: response.status, body: (await response.text().catch(() => '')).slice(0, 200) }));
			return null;
		}
		const body = (await response.json()) as Partial<Vouched>;
		const email = normalEmail(body.email);
		if (!email) return null;
		return { email, name: typeof body.name === 'string' ? body.name.slice(0, 80) : '', handle: validHandle(body.handle) ? body.handle : null, admin: body.admin === true };
	} catch (e) {
		console.error(JSON.stringify({ event: 'preview_signin_home_failed', message: e instanceof Error ? e.message : String(e) }));
		return null;
	}
}

/**
 * On a preview: the same person in this database, made now if new. The live site already let them
 * in, so no invite is needed. A new copy takes their name, handle (if free here) and admin role;
 * an existing one is left as the preview has it, except it becomes admin if they are one live.
 */
export async function adoptPerson(db: D1Database, person: Vouched): Promise<User> {
	const existing = await userByEmail(db, person.email);
	if (existing) {
		if (person.admin && !existing.admin) await db.prepare('UPDATE users SET admin = 1 WHERE id = ?').bind(existing.id).run();
		return (await userById(db, existing.id))!;
	}
	const handle = person.handle && !(await userByHandle(db, person.handle)) ? person.handle : null;
	const id = randomToken(12);
	await db.prepare('INSERT INTO users (id, email, name, handle, admin, created) VALUES (?, ?, ?, ?, ?, ?)')
		.bind(id, person.email, person.name || person.email.split('@')[0].slice(0, 60), handle, person.admin ? 1 : 0, new Date().toISOString()).run();
	return (await userById(db, id))!;
}
