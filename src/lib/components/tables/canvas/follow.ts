/**
 * Following someone's view of a table: the canvas shows the part of the table they see, and keeps
 * to it as they move, until the person here moves the view themselves.
 *
 * The others arrive from the page's room (`$lib/here`, `$lib/cursors`), each with their camera and
 * the size of their view. Here they become tldraw's own records of who else is present
 * (`instance_presence`), so the following itself is tldraw's (`Editor.startFollowingUser`): it
 * eases towards the view, fits one shape of window inside another, and lets go at the first pan
 * or zoom. The same records carry each person's pointer, placed in the table's own page space
 * (`Cursor.point`), and what they are saying, so tldraw draws their cursors inside the canvas
 * (`TableCursor`, its `CollaboratorCursor`): on the same spot of the table for everyone, moving
 * with the camera, and as a hint at the edge of the view while it is out of sight.
 */
import { InstancePresenceRecordType, react, type Editor, type TLInstancePresence, type TLUserId } from 'tldraw';
import type { Cursor, CursorView, TablePoint } from '$lib/cursors';

/** Marks the presence records made here, apart from any tldraw's own sync brings. */
const MARK = 'here';
const userOf = (id: string) => `user:${id}` as TLUserId;
const recordOf = (id: string) => InstancePresenceRecordType.createId(`${MARK}-${id}`);

/** Says who else is on the table, where they point and what they see. People with neither, or gone, are taken away. */
export function setPeople(editor: Editor, people: Record<string, Cursor>) {
	const page = editor.getCurrentPageId();
	const kept = new Set<string>();
	const next: TLInstancePresence[] = [];
	for (const [id, person] of Object.entries(people)) {
		const { view, point } = person;
		if (!view && !point) continue;
		const record = recordOf(id);
		kept.add(record);
		const had = editor.store.get(record);
		const camera = view ? { x: view.x, y: view.y, z: view.z } : null;
		const screenBounds = view ? { x: 0, y: 0, w: view.w, h: view.h } : null;
		const cursor = point ? { x: point.x, y: point.y, type: 'default' as const, rotation: 0 } : null;
		const chatMessage = point ? (person.message ?? '') : '';
		const sameView = had?.camera?.x === camera?.x && had?.camera?.y === camera?.y && had?.camera?.z === camera?.z && had?.screenBounds?.w === screenBounds?.w && had?.screenBounds?.h === screenBounds?.h;
		const samePointer = had?.cursor?.x === cursor?.x && had?.cursor?.y === cursor?.y && had?.chatMessage === chatMessage;
		if (had && had.color === person.color && had.currentPageId === page && sameView && samePointer) continue;
		next.push(InstancePresenceRecordType.create({
			id: record, userId: userOf(id), userName: '', color: person.color, currentPageId: page,
			camera, screenBounds, cursor, chatMessage,
			// tldraw hides a cursor left still for a minute; pointing or saying something is activity.
			lastActivityTimestamp: had && samePointer ? had.lastActivityTimestamp : Date.now(),
			meta: { [MARK]: true }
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

/**
 * Where a point in the window (client pixels) falls on the table, in tldraw's page space, or null
 * when it is outside the canvas: the others see a pointer only while it is over the table itself.
 */
export function tablePoint(editor: Editor, x: number, y: number): TablePoint | null {
	const box = editor.getContainer().getBoundingClientRect();
	if (box.width < 1 || box.height < 1 || x < box.left || x >= box.right || y < box.top || y >= box.bottom) return null;
	const point = editor.screenToPage({ x, y });
	return { x: Math.round(point.x * 10) / 10, y: Math.round(point.y * 10) / 10 };
}
