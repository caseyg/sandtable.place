import { useCallback } from 'react';
import {
	CommandPaletteActionGroup,
	CommandPaletteArrangeGroup,
	CommandPaletteEditGroup,
	CommandPaletteExportGroup,
	CommandPaletteImageGroup,
	CommandPaletteSelectionGroup,
	CommandPaletteShell,
	EditorAtom,
	useEditor,
	useValue,
	type Editor,
	type TLUiOverrides
} from 'tldraw';

/*
 * tldraw's own command palette, for the table's canvas.
 *
 * The canvas is tldraw with its interface hidden (`hideUi`), and tldraw leaves its palette out with
 * the rest of it, so the table mounts it here. ⌘K stays the site's palette, on a table as anywhere;
 * tldraw's opens with ⇧⌘K, and from "Canvas commands" in the site's (`../TableCanvas.svelte`).
 */

/**
 * tldraw's commands the table has no use for, kept out of the palette (their keys are unchanged):
 * ones that open tldraw's dialogs, which the hidden interface never shows; turning by hand, which the
 * table took away; and tldraw's own minimap, grid and focus mode, which the table draws or doesn't.
 */
const LEFT_OUT = ['edit-link', 'insert-embed', 'rotate-cw', 'rotate-ccw', 'toggle-focus-mode', 'toggle-minimap', 'toggle-grid'];

/** Passed to `<Tldraw overrides>`: a module constant, so tldraw doesn't remake its actions. */
export const canvasCommandOverrides: TLUiOverrides = {
	actions(_editor, actions) {
		for (const id of LEFT_OUT) if (actions[id]) actions[id] = { ...actions[id], commandPalette: false };
		return actions;
	}
};

const open = new EditorAtom('table canvas commands open', () => false);

/** Opens or closes tldraw's palette on this canvas. */
export function setCanvasCommands(editor: Editor, next: boolean): void {
	open.set(editor, next);
}

/** Whether tldraw's palette is open on this canvas. */
export function canvasCommandsOpen(editor: Editor): boolean {
	return open.get(editor);
}

/**
 * Shown in front of the canvas while open. Only tldraw's groups that act on the canvas: its pages,
 * preferences, help and dialogs belong to the interface the table hides, and its tools to the
 * table's own toolbar.
 */
export function CanvasCommands() {
	const editor = useEditor();
	const isOpen = useValue('table canvas commands open', () => open.get(editor), [editor]);
	const close = useCallback(() => {
		open.set(editor, false);
		editor.focus();
	}, [editor]);
	if (!isOpen) return null;
	return (
		<CommandPaletteShell position="top" suggestions="recent" onClose={close}>
			<CommandPaletteSelectionGroup />
			<CommandPaletteArrangeGroup />
			<CommandPaletteImageGroup />
			<CommandPaletteEditGroup />
			{/* tldraw's View group, less its colour scheme menu: the table's colours are the site's. */}
			<CommandPaletteActionGroup group="view" label="menu.view" />
			<CommandPaletteExportGroup />
		</CommandPaletteShell>
	);
}
