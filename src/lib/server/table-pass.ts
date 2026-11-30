/**
 * Passes: how a table Casey reached through the Claude connector opens on the site without the
 * passkey, which Claude's built-in browser can't use. The connector, already approved by Casey,
 * hands out a link to one table (`/tables/<id>?pass=…`, good for half an hour). The browser that
 * opens it swaps the link for a cookie that lets it see that one table for a week, and change it
 * if the connection itself may (`update`). A pass never reaches anything else: not other tables,
 * not publishing, not the chat, not the owner's private sources.
 *
 * An invitation to a table's call is a pass too (`inviteLink`, made by the owner on the table's
 * page): it shows the table, changes nothing, lets its holder join the call there (`call`), and its
 * link can be opened for a day.
 *
 * Only a hash of each pass is kept, under `private/tables/passes/` in `PUBLISHING_STATE`.
 */
export const PASS_PARAM = 'pass';
export const PASS_COOKIE = '__Host-table-pass';
/** How long a link works, and how long the browser that opened it keeps its pass. */
export const LINK_TTL = 30 * 60_000;
export const KEPT_TTL = 7 * 24 * 60 * 60_000;
/** How long an invitation to a call can be opened: long enough to be sent and read. */
export const INVITE_TTL = 24 * 60 * 60_000;
/** A browser keeps passes to this many tables; opening another lets the oldest go. */
const KEPT_MAX = 6;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

export interface TablePass {
	table: string;
	/** Whether the holder may change the table, not only see it. */
	edit: boolean;
	/** Whether the holder may join the table's call (`$lib/call`). */
	call?: boolean;
	/** With `call`: whether the holder may change the table by hand while on a call with its owner. Nothing through the site's API either way. */
	callEdit?: boolean;
	expires: number;
	kind: 'link' | 'kept';
	/** A kept pass: the name its link is stored under, so taking the pass back takes the link too. */
	from?: string;
}

type Bucket = Pick<R2Bucket, 'get' | 'put' | 'delete'>;

async function digest(value: string): Promise<string> {
	const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)));
	return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}
const named = (name: string) => `private/tables/passes/${name}.json`;
const keyOf = async (token: string) => named(await digest(token));

function newToken(): string {
	const bytes = crypto.getRandomValues(new Uint8Array(32));
	return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

async function issue(bucket: Bucket, pass: TablePass): Promise<string> {
	const token = newToken();
	await bucket.put(await keyOf(token), JSON.stringify(pass), { httpMetadata: { contentType: 'application/json' } });
	return token;
}

/** A pass by its token, while it lasts. */
export async function readPass(bucket: Bucket | undefined, token: string | null | undefined, now = Date.now()): Promise<TablePass | null> {
	if (!bucket || !token || !TOKEN.test(token)) return null;
	const object = await bucket.get(await keyOf(token)).catch(() => null);
	const pass = object ? ((await object.json().catch(() => null)) as TablePass | null) : null;
	if (!pass || typeof pass.table !== 'string' || typeof pass.expires !== 'number') return null;
	if (pass.expires <= now) {
		await bucket.delete(await keyOf(token)).catch(() => {});
		return null;
	}
	return pass;
}

/** The address that opens a table without signing in, for whoever the connector gives it to. */
export async function passLink(bucket: Bucket, origin: string, table: string, edit: boolean, now = Date.now()): Promise<string> {
	return `${origin}/tables/${table}?${PASS_PARAM}=${await issue(bucket, { table, edit, expires: now + LINK_TTL, kind: 'link' })}`;
}

const cookieTokens = (request: Request) =>
	(request.headers.get('cookie') ?? '').split(/;\s*/).find((part) => part.startsWith(`${PASS_COOKIE}=`))?.slice(PASS_COOKIE.length + 1).split('.').filter((token) => TOKEN.test(token)).slice(0, KEPT_MAX) ?? [];

/**
 * Swaps a link's pass for one this browser keeps. Returns the value for its `PASS_COOKIE` (see
 * `PASS_COOKIE_OPTIONS`), or null for a link that is spent, for another table, or made up.
 */
export async function keepPass(bucket: Bucket | undefined, request: Request, table: string, token: string | null, now = Date.now()): Promise<string | null> {
	const link = await readPass(bucket, token, now);
	if (!bucket || !link || link.kind !== 'link' || link.table !== table) return null;
	const kept = await issue(bucket, { table, edit: link.edit, ...(link.call ? { call: true, callEdit: link.callEdit === true } : {}), expires: now + KEPT_TTL, kind: 'kept', from: await digest(token ?? '') });
	return [kept, ...cookieTokens(request)].slice(0, KEPT_MAX).join('.');
}

export const PASS_COOKIE_OPTIONS = { path: '/', maxAge: KEPT_TTL / 1000, httpOnly: true, secure: true, sameSite: 'lax' } as const;

/** What goes in `x-csrf-token` with a change made on a pass: only a page given the pass's own data has it. */
export const passCsrf = (token: string) => digest(`table-pass-csrf:${token}`);

/** An invitation to a table's call, for the owner to send: it shows the table and lets whoever opens it join the call there. */
export async function inviteLink(bucket: Bucket, origin: string, table: string, edit: boolean, now = Date.now()): Promise<string> {
	return `${origin}/tables/${table}?${PASS_PARAM}=${await issue(bucket, { table, edit: false, call: true, callEdit: edit, expires: now + INVITE_TTL, kind: 'link' })}`;
}

/** The pass this browser keeps for a table, if it has one: whether it may change it, and its CSRF token. */
export async function passFor(request: Request, bucket: Bucket | undefined, table: string, now = Date.now()): Promise<{ edit: boolean; call: boolean; callEdit: boolean; csrf: string } | null> {
	type Held = { edit: boolean; call: boolean; callEdit: boolean; csrf: string };
	let found = null as Held | null;
	// A browser can hold two passes to one table (the connector's, an invitation): what either allows, it may do.
	for (const token of cookieTokens(request)) {
		const pass = await readPass(bucket, token, now);
		if (pass?.kind !== 'kept' || pass.table !== table) continue;
		const before: Held | null = found;
		found = { edit: before?.edit || pass.edit, call: before?.call || pass.call === true, callEdit: before?.callEdit || (pass.call === true && pass.callEdit === true), csrf: pass.edit || !before ? await passCsrf(token) : before.csrf };
	}
	return found;
}

/**
 * The names this browser's passes to a table are stored under (hashes, never the passes
 * themselves): what a room is told about someone on a call, so the owner can take them back.
 */
export async function heldPasses(request: Request, bucket: Bucket | undefined, table: string, now = Date.now()): Promise<string[]> {
	const names: string[] = [];
	for (const token of cookieTokens(request)) {
		const pass = await readPass(bucket, token, now);
		if (pass?.kind === 'kept' && pass.table === table) names.push(await digest(token));
	}
	return names;
}

/** A stored pass's name, as `heldPasses` gives it. */
export const PASS_NAME = /^[0-9a-f]{64}$/;

/**
 * Takes passes back, by the names they are stored under: each stops working at once, and so does
 * the link it was kept from, which could otherwise be opened again.
 */
export async function revokePasses(bucket: Bucket | undefined, names: string[]): Promise<void> {
	if (!bucket) return;
	for (const name of names.filter((one) => PASS_NAME.test(one)).slice(0, KEPT_MAX)) {
		const object = await bucket.get(named(name)).catch(() => null);
		const pass = object ? ((await object.json().catch(() => null)) as TablePass | null) : null;
		if (pass?.from && PASS_NAME.test(pass.from)) await bucket.delete(named(pass.from));
		await bucket.delete(named(name));
	}
}

/** Whether a request that changes a table comes from a page holding an editing pass to it. */
export async function passMayEdit(request: Request, bucket: Bucket | undefined, table: string, now = Date.now()): Promise<boolean> {
	const pass = await passFor(request, bucket, table, now);
	const origin = request.headers.get('origin');
	return !!pass?.edit && request.headers.get('x-csrf-token') === pass.csrf && (!origin || origin === new URL(request.url).origin);
}
