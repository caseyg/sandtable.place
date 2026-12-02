import { describe, expect, test } from 'bun:test';
import { TLSocketRoom, TLSyncClient, type TLPersistentClientSocket } from '@tldraw/sync-core';
import { createTLStore, defaultBindingUtils, defaultShapeUtils, atom, type TLRecord, type TLStore } from 'tldraw';
import { tableSchema } from '../src/lib/table-shape-schema';
import { syncPath, syncTable } from '../src/lib/table-sync';
import { BLOCK_SHAPE } from '../src/lib/tables';

/** A canvas's store, with the block's schema as the page's shape util declares it (the util itself draws, so isn't loaded here). */
function canvasStore(): TLStore {
	const schema = tableSchema();
	return createTLStore({ schema }) as TLStore;
}

/** Joins a store to a room without a network: each side's messages are handed to the other on the next tick. */
function connect(room: TLSocketRoom<TLRecord, { owner: boolean }>, store: TLStore, sessionId: string, owner: boolean, isReadonly = false) {
	const heard = new Set<(message: object) => void>();
	const status = new Set<(event: { status: 'online' | 'offline' }) => void>();
	const server = {
		readyState: 1,
		send: (data: string) => queueMicrotask(() => heard.forEach((listener) => listener(JSON.parse(data)))),
		close: () => {},
		addEventListener: () => {},
		removeEventListener: () => {}
	};
	const socket: TLPersistentClientSocket = {
		connectionStatus: 'online',
		sendMessage: (message) => queueMicrotask(() => room.handleSocketMessage(sessionId, JSON.stringify(message))),
		onReceiveMessage: (listener) => { heard.add(listener); return () => heard.delete(listener); },
		onStatusChange: (listener) => { status.add(listener as never); return () => status.delete(listener as never); },
		restart: () => {},
		close: () => {}
	};
	room.handleSocketConnect({ sessionId, socket: server as never, isReadonly, meta: { owner } });
	let live = false, error = '';
	const client = new TLSyncClient({ store, socket, presence: atom('presence', null), onLoad: () => {}, onAfterConnect: () => (live = true), onSyncError: (reason) => (error = reason) });
	return { client, live: () => live, error: () => error };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 120));
const block = (id: string, title: string) => ({ id: `shape:${id}`, typeName: 'shape', type: BLOCK_SHAPE, x: 0, y: 0, rotation: 0, index: 'a1', parentId: 'page:page', isLocked: false, opacity: 1, meta: {}, props: { w: 240, h: 240, kind: 'link', url: '/', title, meta: '', excerpt: '', image: '', icon: '', hideMeta: false, ref: '', form: '', quote: '', marked: false, crop: null } }) as unknown as TLRecord;

describe('table sync', () => {
	test('a room address names its table', () => {
		expect(syncTable(syncPath('abc-123'))).toBe('abc-123');
		expect(syncTable('/parties/table-sync/../x')).toBeNull();
		expect(syncTable('/parties/cursors/abcd')).toBeNull();
	});

	test('the room knows every record the canvas does', () => {
		// The canvas builds its schema from tldraw's shape utils; the room from the schemas alone.
		const canvas = createTLStore({ shapeUtils: defaultShapeUtils, bindingUtils: defaultBindingUtils }).schema.serialize() as { sequences: Record<string, number> };
		const room = tableSchema().serialize() as { sequences: Record<string, number> };
		expect({ ...room.sequences, [`com.tldraw.shape.${BLOCK_SHAPE}`]: undefined }).toEqual({ ...canvas.sequences, [`com.tldraw.shape.${BLOCK_SHAPE}`]: undefined });
		expect(room.sequences[`com.tldraw.shape.${BLOCK_SHAPE}`]).toBe(4);
	});

	test('a guest takes the owner’s table, and each sees what the other does', async () => {
		const owner = canvasStore();
		owner.put([block('one', 'From the owner')]);
		const room = new TLSocketRoom<TLRecord, { owner: boolean }>({ schema: tableSchema(), initialSnapshot: owner.getStoreSnapshot() });
		const a = connect(room, owner, 'owner-1', true);
		const guest = canvasStore();
		const b = connect(room, guest, 'guest-1', false);
		await settle();
		expect([a.error(), b.error()]).toEqual(['', '']);
		expect([a.live(), b.live()]).toEqual([true, true]);
		expect((guest.get('shape:one' as never) as unknown as { props: { title: string } }).props.title).toBe('From the owner');

		guest.put([block('two', 'From the guest')]);
		owner.update('shape:one' as never, (record) => ({ ...(record as object), x: 40 }) as never);
		await settle();
		expect((owner.get('shape:two' as never) as unknown as { props: { title: string } }).props.title).toBe('From the guest');
		expect((guest.get('shape:one' as never) as unknown as { x: number }).x).toBe(40);
		// A viewer sees every change, and what they do stays on their own canvas.
		const viewer = canvasStore();
		const c = connect(room, viewer, 'viewer-1', false, true);
		await settle();
		expect(viewer.has('shape:two' as never)).toBe(true);
		viewer.put([block('three', 'From the viewer')]);
		await settle();
		expect(owner.has('shape:three' as never)).toBe(false);
		expect(guest.has('shape:three' as never)).toBe(false);
		c.client.close();
		a.client.close();
		b.client.close();
		room.close();
	});

	test('changes made offline on another device go into the room, and everyone on the call sees them', async () => {
		const owner = canvasStore();
		owner.put([block('one', 'On the table'), block('gone', 'Removed offline')]);
		const room = new TLSocketRoom<TLRecord, { owner: boolean }>({ schema: tableSchema(), initialSnapshot: owner.getStoreSnapshot() });
		const a = connect(room, owner, 'owner-1', true);
		const guest = canvasStore();
		const b = connect(room, guest, 'guest-1', false);
		await settle();
		// What `PATCH` on the room does with `canvasChanges` from the device that was offline.
		await room.updateStore((store) => {
			store.put(block('offline', 'Made offline') as never);
			store.delete('shape:gone');
		});
		await settle();
		for (const store of [owner, guest]) {
			expect((store.get('shape:offline' as never) as unknown as { props: { title: string } }).props.title).toBe('Made offline');
			expect(store.has('shape:gone' as never)).toBe(false);
			expect(store.has('shape:one' as never)).toBe(true);
		}
		a.client.close();
		b.client.close();
		room.close();
	});
});
