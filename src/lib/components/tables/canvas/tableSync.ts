/**
 * The canvas's end of a table kept in step between people (`$lib/table-sync`): tldraw's sync
 * client, put on the canvas's own store for as long as it is wanted. Connecting, the canvas takes
 * the table as the room has it; from then on what is done here goes to the room, and what others
 * do arrives. Taken off again, the canvas keeps what it shows.
 */
import * as syncCore from '@tldraw/sync-core';
import { TLSyncClient, type TLPersistentClientSocket } from '@tldraw/sync-core';
import { atom, getSnapshot, uniqueId, type Editor } from 'tldraw';
import { syncPath, type SyncStatus } from '$lib/table-sync';
import { tableChanged } from './tableChanges';

export interface TableSyncOptions {
	table: string;
	/** The owner's page gives the room the table as it stands each time it connects. */
	host?: boolean;
	onstatus?: (status: SyncStatus) => void;
	/** Someone else changed the table. On the owner's page that is a change to save. */
	onremote?: () => void;
	/** The room turned this page away for good (an older or newer page than the room knows). */
	onerror?: (reason: string) => void;
}

// tldraw's own reconnecting socket: exported, but left out of the package's types.
const ClientWebSocketAdapter = (syncCore as unknown as { ClientWebSocketAdapter: new (uri: () => Promise<string>) => TLPersistentClientSocket }).ClientWebSocketAdapter;

export function tableSync(editor: Editor, options: TableSyncOptions): () => void {
	const session = uniqueId();
	let stopped = false;
	const socket = new ClientWebSocketAdapter(async () => {
		const path = syncPath(options.table);
		if (options.host && !stopped) {
			await fetch(path, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(getSnapshot(editor.store).document) }).catch(() => undefined);
		}
		return `${location.origin.replace(/^http/, 'ws')}${path}?sessionId=${session}`;
	});
	const client = new TLSyncClient({
		store: editor.store,
		socket,
		// Who is here, where they point and what they see come from the page's room (`./follow`), not sync.
		presence: atom('table sync presence', null),
		onLoad: () => {},
		onAfterConnect: () => { if (!stopped) options.onstatus?.('live'); },
		onSyncError: (reason) => { if (!stopped) options.onerror?.(reason); }
	});
	const stopStatus = socket.onStatusChange((event) => { if (!stopped && event.status !== 'online') options.onstatus?.('waiting'); });
	const stopRemote = editor.store.listen(() => { tableChanged(editor); options.onremote?.(); }, { scope: 'document', source: 'remote' });
	options.onstatus?.('waiting');
	return () => {
		if (stopped) return;
		stopped = true;
		stopStatus();
		stopRemote();
		client.close();
		socket.close();
	};
}
