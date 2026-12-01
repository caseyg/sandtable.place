import { useEffect, useState } from 'react';
import { atom, useValue } from 'tldraw';
import { elapsed, stageLabel, stageNumber, LIVE_STAGES, type LiveStatus } from '$lib/live-progress';

/**
 * How far each block live mode set down has got (`$lib/live-progress`), by its id without `shape:`.
 * Kept here and not in the table: it is this browser watching its own saves come in, and a tab that
 * is closed leaves nothing behind on anyone's table.
 */
export const liveStatuses = atom('live statuses', {} as Record<string, LiveStatus>);

export function setLiveStatus(id: string, status: LiveStatus | null) {
	const key = id.replace(/^shape:/, '');
	const now = liveStatuses.get();
	if (status ? now[key]?.stage === status.stage && now[key]?.since === status.since && now[key]?.at === status.at : !(key in now)) return;
	const next = { ...now };
	if (status) next[key] = status;
	else delete next[key];
	liveStatuses.set(next);
}

/** The step a block is at, if live mode is watching it. */
export const useLiveStatus = (id: string) => useValue('live status', () => liveStatuses.get()[id.replace(/^shape:/, '')], [id]);

/** Steps counted on the line: received to embedding the picture, not "done". */
const STEPS = LIVE_STAGES.length - 1;

/**
 * The line over a block live mode is filling in: the step under way, and how long since it was set
 * down, counted each second. "Done" shows a moment, then the line goes (`LiveFill`).
 */
export function LiveStatusLine({ status }: { status: LiveStatus }) {
	const [now, setNow] = useState(() => Date.now());
	const done = status.stage === 'done';
	useEffect(() => {
		if (done) return;
		const timer = setInterval(() => setNow(Date.now()), 1000);
		return () => clearInterval(timer);
	}, [done]);
	const time = elapsed((done ? status.at ?? now : now) - status.since);
	return (
		<div className={`live-status${done ? ' live-status--done' : ''}`} role="status" aria-live="polite">
			{!done && <span className="live-status-dot" aria-hidden="true" />}
			<span className="live-status-step">{stageLabel(status.stage)}</span>
			{!done && <span className="live-status-count">{stageNumber(status.stage)}/{STEPS}</span>}
			<span className="live-status-time">{time}</span>
		</div>
	);
}
