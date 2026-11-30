import type { IconName } from './components/ui/Icon.svelte';

/** Which of a table's floating bars show: all of them, the tools alone, or none (zen). */
export type TableBars = 'all' | 'tools' | 'none';

const ORDER: TableBars[] = ['all', 'tools', 'none'];
const KEY = 'tables-bars';

/** The button for each state: a picture of what shows now, and a name for what pressing it does. */
export const BARS_BUTTON: Record<TableBars, { icon: IconName; next: string }> = {
	all: { icon: 'bars-all', next: 'Show only the tools' },
	tools: { icon: 'bars-tools', next: 'Hide the bars' },
	none: { icon: 'bars-none', next: 'Show the bars' }
};

/** The state after this one. Without tools (a visitor) there are two: all or none. */
export function nextBars(bars: TableBars, tools = true): TableBars {
	const order = tools ? ORDER : ORDER.filter((one) => one !== 'tools');
	return order[(order.indexOf(bars) + 1) % order.length] ?? 'all';
}

/** What was chosen the last time, on this device. */
export function keptBars(storage: Pick<Storage, 'getItem'> | undefined = safeStorage()): TableBars {
	try {
		const kept = storage?.getItem(KEY);
		return ORDER.includes(kept as TableBars) ? (kept as TableBars) : 'all';
	} catch {
		return 'all';
	}
}

export function keepBars(bars: TableBars, storage: Pick<Storage, 'setItem' | 'removeItem'> | undefined = safeStorage()) {
	try {
		if (bars === 'all') storage?.removeItem(KEY);
		else storage?.setItem(KEY, bars);
	} catch {
		/* private window */
	}
}

function safeStorage(): Storage | undefined {
	try {
		return typeof localStorage === 'undefined' ? undefined : localStorage;
	} catch {
		return undefined;
	}
}
