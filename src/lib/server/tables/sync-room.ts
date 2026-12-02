import { DurableObject } from 'cloudflare:workers';
import { TLSocketRoom } from '@tldraw/sync-core';
import type { TLRecord, TLStoreSnapshot } from '@tldraw/tlschema';
import type { CallRole } from '../../call';
import { SYNC_NO_HOST, SYNC_PASSES_HEADER, SYNC_ROLE_HEADER } from '../../table-sync';
import { tableSchema } from '../../table-shape-schema';

/**
 * One table's room while people are changing it together (`$lib/table-sync`): tldraw's own sync
 * room, held in memory. The owner's page starts it with the table as it stands (`POST`), then
 * everyone connects by WebSocket. Nothing is written anywhere from here: the owner's page saves
 * the table, so a room with no owner connected has nobody to save it and closes.
 *
 * The Worker decides who may connect (`sync-route.ts`) and says so in a header, along with the
 * invitations a guest holds: the owner removing someone from the call (`DELETE`, sent by the call's
 * room) closes every connection made on their invitations.
 */
export class TableRoom extends DurableObject {
	#room: TLSocketRoom<TLRecord, { owner: boolean }> | undefined;
	#schema = tableSchema();
	/** Each guest's connection, and the invitations it was made on. */
	#held = new Map<string, string[]>();

	#owners() {
		return this.#room && !this.#room.isClosed() ? this.#room.getSessions().filter((session) => session.meta.owner).length : 0;
	}

	#close() {
		this.#room?.close();
		this.#room = undefined;
		this.#held.clear();
	}

	async fetch(request: Request): Promise<Response> {
		const role = request.headers.get(SYNC_ROLE_HEADER) as CallRole | null;
		if (role !== 'owner' && role !== 'guest' && role !== 'viewer') return new Response('Forbidden', { status: 403 });

		if (request.method === 'DELETE') {
			if (role !== 'owner') return new Response('Forbidden', { status: 403 });
			const asked = (await request.json().catch(() => null)) as { passes?: unknown } | null;
			const gone = new Set(Array.isArray(asked?.passes) ? asked.passes.filter((one): one is string => typeof one === 'string') : []);
			let closed = 0;
			for (const [sessionId, passes] of this.#held) {
				if (!passes.some((pass) => gone.has(pass))) continue;
				this.#held.delete(sessionId);
				this.#room?.closeSession(sessionId, 'FORBIDDEN');
				closed++;
			}
			return Response.json({ closed });
		}

		// Changes the owner made without a connection, sent from another device while a call is on at the
		// table: they go into the room, so everyone sees them and the hosting page saves them with the rest.
		if (request.method === 'PATCH') {
			if (role !== 'owner') return new Response('Forbidden', { status: 403 });
			const room = this.#room;
			if (!room || room.isClosed() || !this.#owners()) return Response.json({ live: false }, { status: 404 });
			const asked = (await request.json().catch(() => null)) as { puts?: unknown; deletes?: unknown } | null;
			const puts = Array.isArray(asked?.puts) ? asked.puts.filter((one): one is TLRecord => !!one && typeof one === 'object' && typeof (one as TLRecord).id === 'string') : [];
			const deletes = Array.isArray(asked?.deletes) ? asked.deletes.filter((one): one is string => typeof one === 'string') : [];
			try {
				await room.updateStore((store) => {
					for (const record of puts) store.put(record);
					for (const id of deletes) store.delete(id);
				});
			} catch (error) {
				console.error('Table sync: changes made offline couldn’t be taken:', error);
				return new Response('Bad changes', { status: 400 });
			}
			return Response.json({ live: true, puts: puts.length, deletes: deletes.length });
		}

		if (request.method === 'POST') {
			if (role !== 'owner') return new Response('Forbidden', { status: 403 });
			// A room the owner is already in (another tab, or a line that dropped for a moment) holds the newer table.
			if (this.#owners()) return Response.json({ kept: true });
			let document: TLStoreSnapshot;
			try {
				document = (await request.json()) as TLStoreSnapshot;
				this.#close();
				this.#room = new TLSocketRoom<TLRecord, { owner: boolean }>({
					schema: this.#schema,
					initialSnapshot: document,
					// The last owner gone: nobody is left to save what is changed here.
					onSessionRemoved: (room, { sessionId, meta }) => { this.#held.delete(sessionId); if (meta.owner && room === this.#room && !this.#owners()) this.#close(); }
				});
			} catch (error) {
				console.error('Table sync: the table couldn’t be taken:', error);
				return new Response('Bad table', { status: 400 });
			}
			return Response.json({ kept: false });
		}

		if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return new Response('Not found', { status: 404 });
		const room = this.#room;
		// The owner's page starts the room before it connects; a guest waits for it.
		if (!room || room.isClosed() || (role !== 'owner' && !this.#owners())) return new Response('No host', { status: SYNC_NO_HOST });
		const sessionId = new URL(request.url).searchParams.get('sessionId') ?? '';
		if (!/^[\w-]{6,64}$/.test(sessionId)) return new Response('Bad session', { status: 400 });
		const { 0: client, 1: server } = new WebSocketPair();
		server.accept();
		const passes = role === 'owner' ? [] : (request.headers.get(SYNC_PASSES_HEADER) ?? '').split(',').filter(Boolean);
		if (passes.length) this.#held.set(sessionId, passes);
		// A viewer's canvas takes every change and can make none.
		room.handleSocketConnect({ sessionId, socket: server, isReadonly: role === 'viewer', meta: { owner: role === 'owner' } });
		return new Response(null, { status: 101, webSocket: client });
	}
}
