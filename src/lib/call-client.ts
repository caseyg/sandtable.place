/**
 * A table page's ways to its call: the line to the table's room, the network servers to connect
 * through, and an invitation link. Each asks the site, which decides who may (`server/cursors/route.ts`,
 * `/api/tables/[id]/call`, `/api/tables/[id]/invite`).
 */
import PartySocket from 'partysocket';
import { CALL_QUERY, STUN_SERVERS, type CallServerMessage } from './call';
import type { CallOptions } from './call.svelte';
import { CURSOR_PARTY } from './cursors';

/** The call's line to a table's room: a second connection beside the page's cursors, kept up by itself. */
export function callRoom(table: string): CallOptions['room'] {
	return (handlers) => {
		const socket = new PartySocket({ host: location.host, party: CURSOR_PARTY, room: encodeURIComponent(`/tables/${table}`), query: { [CALL_QUERY]: '1' } });
		socket.addEventListener('message', (event) => {
			try {
				const message = JSON.parse(String(event.data)) as CallServerMessage;
				if (typeof message?.type === 'string' && message.type.startsWith('call:')) handlers.message(message);
			} catch { /* not for the call */ }
		});
		socket.addEventListener('close', () => handlers.closed());
		return { send: (message) => socket.send(JSON.stringify(message)), close: () => socket.close() };
	};
}

/** The servers a call connects through: Cloudflare's, with relays when the site has them set up. */
export function callIce(table: string): () => Promise<RTCIceServer[]> {
	return async () => {
		const response = await fetch(`/api/tables/${table}/call`, { credentials: 'same-origin' });
		const body = (response.ok ? await response.json() : null) as { iceServers?: RTCIceServer[] } | null;
		return body?.iceServers?.length ? body.iceServers : STUN_SERVERS;
	};
}

/** A link that lets whoever opens it join this table's call: changing the table too (`edit`), or talking and watching. */
export async function callInvite(table: string, csrf: string, edit: boolean): Promise<string | undefined> {
	const response = await fetch(`/api/tables/${table}/invite`, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json', 'x-csrf-token': csrf }, body: JSON.stringify({ edit }) });
	const body = (response.ok ? await response.json() : null) as { url?: string } | null;
	return body?.url;
}
