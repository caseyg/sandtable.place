/**
 * Mutual: what two people on a table's call have both saved. Each person sees their own copy of
 * what they share, never anything of the other's beyond the fact that they saved it too, and only
 * where the other kept it in a public save (an Are.na channel, a Bluesky post, a public Raindrop
 * collection, a website): a private save (Readwise, private Raindrop, uploads) never counts, so
 * nobody learns from Mutual what they couldn't have seen anyway.
 *
 * Matched by address, in every form it may be kept under (`addressForms`: `www.`, `https`, a
 * trailing slash), against the asker's newest saves.
 */
import { sourceBlock, type SourceBackend } from './sources/access';
import { addressForms } from './sources/send';
import type { Block } from '../tables';

export interface MutualItem { block: Block; with: string[] }
export interface MutualPerson { name: string; backend: SourceBackend | null }

/** Addresses sent to someone else's copy at once. */
const CHUNK = 5000;
/** Lines Mutual lists at most. */
export const MUTUAL_MAX = 100;

export async function mutualSaves(mine: SourceBackend, others: MutualPerson[], limit = MUTUAL_MAX): Promise<MutualItem[]> {
	const asking = others.filter((other): other is { name: string; backend: SourceBackend } => !!other.backend?.publiclyKept);
	if (!asking.length || !mine.addressBook || !mine.hitsFor) return [];
	const book = await mine.addressBook();
	const formsOf = book.map((doc) => [...new Set([...addressForms(doc.url), ...(doc.openUrl ? addressForms(doc.openUrl) : [])])]);
	const all = [...new Set(formsOf.flat())];
	const shared = new Map<number, string[]>();
	for (const other of asking) {
		const kept = new Set<string>();
		for (let at = 0; at < all.length; at += CHUNK) for (const address of await other.backend.publiclyKept!(all.slice(at, at + CHUNK))) kept.add(address);
		formsOf.forEach((forms, index) => {
			if (forms.some((form) => kept.has(form))) shared.set(index, [...new Set([...(shared.get(index) ?? []), other.name])]);
		});
	}
	const picked = [...shared.keys()].sort((a, b) => a - b).slice(0, limit);
	if (!picked.length) return [];
	const hits = new Map((await mine.hitsFor(picked.map((index) => book[index].key))).map((hit) => [hit.key, hit]));
	return picked.flatMap((index) => {
		const hit = hits.get(book[index].key);
		return hit ? [{ block: sourceBlock(hit), with: shared.get(index)! }] : [];
	});
}

/** Who is on a table's call, by their accounts: what the table's room (`cursors/room.ts`) knows and tells only the server. */
export interface CallSeatPerson { user: string; name: string }

/** Everyone else on the call with `me`, one line per person; nobody if `me` isn't on it. */
export function callCompany(people: CallSeatPerson[], me: string): CallSeatPerson[] {
	if (!people.some((person) => person.user === me)) return [];
	const seen = new Set<string>([me]);
	return people.filter((person) => !seen.has(person.user) && !!seen.add(person.user));
}
