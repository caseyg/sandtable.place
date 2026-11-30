/**
 * The Worker's side of calls on tables (`$lib/call` has the rules, `cursors/route.ts` the door to
 * the room): the network servers a browser is given to find a path to the others on a call.
 *
 * Cloudflare's STUN server is free and is all most pairs of browsers need to connect directly.
 * Where a network between two people blocks that, their call goes through Cloudflare's TURN
 * relay instead, which needs a TURN key (`TURN_KEY_ID`, `TURN_KEY_API_TOKEN`, Worker secrets).
 * Without the key such a pair can't hear each other; everything else works.
 */
import { STUN_SERVERS, type CallRole } from '../call';
import { validId } from '../tables';
import { heldPasses, passFor } from './table-pass';
import { viewerOf } from './accounts/session';
import { joinTable } from './ai-settings';

export interface CallEnv {
	TURN_KEY_ID?: string;
	TURN_KEY_API_TOKEN?: string;
}

export interface IceServer {
	urls: string[];
	username?: string;
	credential?: string;
}

/** How long a browser's relay credentials last: longer than any call. */
const RELAY_TTL = 12 * 60 * 60;

/**
 * STUN, and with a TURN key short-lived relay credentials made for this one browser. A relay that
 * can't be reached is left out rather than failing the call. Port 53 is left out: browsers block
 * it, and waiting on it slows the start of a call.
 */
export async function iceServers(env: CallEnv, ask: typeof fetch = fetch): Promise<IceServer[]> {
	if (!env.TURN_KEY_ID || !env.TURN_KEY_API_TOKEN) return STUN_SERVERS;
	try {
		const response = await ask(`https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(env.TURN_KEY_ID)}/credentials/generate-ice-servers`, {
			method: 'POST',
			headers: { authorization: `Bearer ${env.TURN_KEY_API_TOKEN}`, 'content-type': 'application/json' },
			body: JSON.stringify({ ttl: RELAY_TTL }),
			signal: AbortSignal.timeout(5000)
		});
		const body = (response.ok ? await response.json().catch(() => null) : null) as { iceServers?: unknown } | null;
		const servers = (Array.isArray(body?.iceServers) ? body.iceServers : []).flatMap((one): IceServer[] => {
			const { urls, username, credential } = (one ?? {}) as Record<string, unknown>;
			const list = [urls].flat().filter((url): url is string => typeof url === 'string' && /^(stun|turns?):/.test(url) && !/:53(\?|$)/.test(url));
			return list.length ? [{ urls: list, ...(typeof username === 'string' ? { username } : {}), ...(typeof credential === 'string' ? { credential } : {}) }] : [];
		});
		if (servers.length) return servers;
		console.error(JSON.stringify({ event: 'call_relay_failed', status: response.status }));
	} catch {
		console.error(JSON.stringify({ event: 'call_relay_failed' }));
	}
	return STUN_SERVERS;
}

/**
 * Who a request may be on a table's call as: the signed-in owner, a signed-in guest whose browser
 * keeps an invitation to that table (`table-pass.ts`), or nobody. `owner` is the Worker's own check of
 * the session. A guest has to be signed in (Casey, 2026-11-30) so their own AI choice always applies:
 * joining makes them a member of the table, and a voice note hears them only if they have it on.
 */
export async function callRole(request: Request, env: { STATE?: Pick<R2Bucket, 'get' | 'put' | 'delete'>; DB?: D1Database }, table: string | null, owner: (table: string) => Promise<boolean>): Promise<CallRole | null> {
	if (!table || !validId(table)) return null;
	if (await owner(table).catch(() => false)) return 'owner';
	const pass = await passFor(request, env.STATE, table).catch(() => null);
	if (!pass?.call) return null;
	const viewer = await viewerOf(request, env);
	if (!viewer) return null;
	await joinTable(env.DB, table, viewer.id);
	return pass.callEdit ? 'guest' : 'viewer';
}

/** The invitations a request's browser holds to a table, by the names they are stored under: none for the owner, who needs none. */
export async function callPasses(request: Request, env: { STATE?: Pick<R2Bucket, 'get' | 'put' | 'delete'> }, table: string | null, role: CallRole): Promise<string[]> {
	return role === 'owner' || !table ? [] : heldPasses(request, env.STATE, table).catch(() => []);
}
