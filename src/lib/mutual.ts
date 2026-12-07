/**
 * Mutual, in the Add drawer: what the signed-in person and whoever else is on the table's call with
 * them have both saved. The server answers with the asker's own saves alone (`$lib/server/mutual`).
 */
import type { Block } from './tables';

export interface MutualItem { block: Block; with: string[] }
export interface MutualList { people: string[]; items: MutualItem[] }

/** The mutual saves for a table's call, or null when they couldn't be had. */
export async function mutualSaves(table: string, fetcher: typeof fetch = fetch): Promise<MutualList | null> {
	try {
		const response = await fetcher(`/api/tables/${encodeURIComponent(table)}/mutual`, { credentials: 'same-origin', cache: 'no-store' });
		if (!response.ok) return null;
		const body = (await response.json()) as Partial<MutualList>;
		return { people: Array.isArray(body.people) ? body.people : [], items: Array.isArray(body.items) ? body.items : [] };
	} catch {
		return null;
	}
}

/** A list's heading for each set of people things are shared with: "You and Ana", "You, Ana and Ben". */
export function sharedWith(names: string[]): string {
	const all = ['You', ...names];
	return all.length === 2 ? all.join(' and ') : `${all.slice(0, -1).join(', ')} and ${all[all.length - 1]}`;
}

/** Mutual's lines, grouped by who else saved them, in the order the server gave. */
export function mutualGroups(list: MutualList): { label: string; blocks: Block[] }[] {
	const groups = new Map<string, Block[]>();
	for (const item of list.items) {
		const label = sharedWith(item.with);
		groups.set(label, [...(groups.get(label) ?? []), item.block]);
	}
	return [...groups].map(([label, blocks]) => ({ label, blocks }));
}
