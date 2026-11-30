/**
 * Following someone's view of a table: the canvas shows the part of the table they see, and keeps
 * to it as they move, until the person here moves the view themselves.
 *
 * The others arrive from the page's room (`$lib/here`, `$lib/cursors`), each with their camera and
 * the size of their view. Here they become tldraw's own records of who else is present
 * (`instance_presence`), so the following itself is tldraw's (`Editor.startFollowingUser`): it
 * eases towards the view, fits one shape of window inside another, and lets go at the first pan
 * or zoom. The records carry no pointer, so tldraw draws nothing for them; pointers stay the
 * page's live cursors.
 */
import { InstancePresenceRecordType, react, type Editor, type TLInstancePresence, type TLUserId } from 'tldraw';
import type { Cursor, CursorView } from '$lib/cursors';

/** Marks the presence records made here, apart from any tldraw's own sync brings. */
const MARK = 'here';
const userOf = (id: string) => `user:${id}` as TLUserId;
const recordOf = (id: string) => InstancePresenceRecordType.createId(`${MARK}-${id}`);

/** Says who else is on the table and what they see. People without a view, or gone, are taken away. */
export function setPeople(editor: Editor, people: Record<string, Cursor>) {
	const page = editor.getCurrentPageId();
	const kept = new Set<string>();
	const next: TLInstancePresence[] = [];
	for (const [id, person] of Object.entries(people)) {
		const view = person.view;
		if (!view) continue;
		const record = recordOf(id);
		kept.add(record);
		const had = editor.store.get(record);
		if (had && had.color === person.color && had.currentPageId === page && had.camera?.x === view.x && had.camera.y === view.y && had.camera.z === view.z && had.screenBounds?.w === view.w && had.screenBounds.h === view.h) continue;
		next.push(InstancePresenceRecordType.create({
			id: record, userId: userOf(id), userName: '', color: person.color, currentPageId: page,
			camera: { x: view.x, y: view.y, z: view.z }, screenBounds: { x: 0, y: 0, w: view.w, h: view.h },
			cursor: null, lastActivityTimestamp: Date.now(), meta: { [MARK]: true }
		}));
	}
	const gone = editor.store.query.records('instance_presence').get().filter((record) => (record.meta as Record<string, unknown>)[MARK] === true && !kept.has(record.id)).map((record) => record.id);
	if (!next.length && !gone.length) return;
	// Not this person's doing: nothing to undo, and nothing to save.
	editor.store.mergeRemoteChanges(() => {
		if (gone.length) editor.store.remove(gone);
		if (next.length) editor.store.put(next);
	});
}

/** Follows that person's view, or with null goes back to this page's own. */
export function followPerson(editor: Editor, id: string | null) {
	if (!id) return void (editor.getInstanceState().followingUserId && editor.stopFollowingUser());
	editor.startFollowingUser(userOf(id));
}

/** Whose view the canvas is following, if anyone's. */
export function followingOf(editor: Editor): string | undefined {
	const user = editor.getInstanceState().followingUserId;
	return user ? user.replace(/^user:/, '') : undefined;
}

/** Tells `listener` what this canvas sees, now and whenever it changes. */
export function watchView(editor: Editor, listener: (view: CursorView) => void): () => void {
	return react('table view', () => {
		const camera = editor.getCamera();
		const screen = editor.getViewportScreenBounds();
		if (screen.w < 1 || screen.h < 1) return;
		listener({ x: camera.x, y: camera.y, z: camera.z, w: Math.round(screen.w), h: Math.round(screen.h) });
	});
}
