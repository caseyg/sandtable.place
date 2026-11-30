/**
 * Someone else's pointer on a table, drawn by tldraw inside the canvas (its `CollaboratorCursor`)
 * from the presence records `./follow` keeps. tldraw's cursor layer carries the camera, so `point`
 * is a spot in the table's page space: it stays on the same part of the table as the view pans
 * and zooms. Scaled back by `1 / zoom`, the arrow and bubble keep one size on screen. It looks as
 * the page's live cursors do elsewhere (`cursors/CursorPointer.svelte`): their color, what they are
 * saying beside it.
 */
import { useRef } from 'react';
import { useTransform, type TLCursorProps } from 'tldraw';
import { cursorInk } from '$lib/cursors';
import './TableCursor.css';

export function TableCursor({ className, point, zoom, color = '#ffffff', chatMessage }: TLCursorProps) {
	const ref = useRef<HTMLDivElement>(null);
	useTransform(ref, point?.x, point?.y, 1 / zoom);
	if (!point) return null;
	const style = { '--cursor-color': color, '--cursor-ink': cursorInk(color) } as React.CSSProperties;
	return (
		<div ref={ref} className={`table-cursor ${className ?? ''}`} style={style} aria-hidden="true">
			<svg className="table-cursor__arrow" width="18" height="18" viewBox="0 0 18 18">
				<path d="M2 1.5 16 7.4 9.6 9.6 7.4 16Z" />
			</svg>
			{chatMessage ? <div className="table-cursor__bubble">{chatMessage}</div> : null}
		</div>
	);
}
