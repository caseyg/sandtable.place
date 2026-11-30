/**
 * Who has which AI features on (`$lib/ai-features`), and what that means for a table.
 *
 * A person's choice is theirs (`users.ai`), off until they turn something on. A table's is shared: a
 * feature works on it only while its owner and every member (`table_members`: people who joined it
 * through an invitation or a call) has that feature on. The server checks this before anything is
 * sent to a model; the page only hides what won't work.
 */
import { cleanAiChoice, sharedAi, type AiChoice, type AiFeature } from '../ai-features';

/** A person's own choice. No database, or no such person, is everything off. */
export async function aiOf(db: D1Database | undefined, user: string): Promise<AiChoice> {
	if (!db) return {};
	const row = await db.prepare('SELECT ai FROM users WHERE id = ?').bind(user).first<{ ai: string }>().catch(() => null);
	return cleanAiChoice(row?.ai ?? '{}');
}

/** A person's choice and whether they have made one yet (the first sign-in asks once). */
export async function aiSettings(db: D1Database | undefined, user: string): Promise<{ choice: AiChoice; chosen: string | null }> {
	if (!db) return { choice: {}, chosen: null };
	const row = await db.prepare('SELECT ai, ai_chosen FROM users WHERE id = ?').bind(user).first<{ ai: string; ai_chosen: string | null }>().catch(() => null);
	return { choice: cleanAiChoice(row?.ai ?? '{}'), chosen: row?.ai_chosen ?? null };
}

export async function setAi(db: D1Database, user: string, choice: AiChoice, now = new Date()): Promise<AiChoice> {
	const clean = cleanAiChoice(choice);
	await db.prepare('UPDATE users SET ai = ?, ai_chosen = ? WHERE id = ?').bind(JSON.stringify(clean), now.toISOString(), user).run();
	return clean;
}

/** Records that someone besides the owner has joined a table. */
export async function joinTable(db: D1Database | undefined, table: string, user: string, now = new Date()): Promise<void> {
	if (!db) return;
	await db.prepare('INSERT INTO table_members (table_id, user_id, joined) SELECT ?, ?, ? WHERE EXISTS (SELECT 1 FROM tables WHERE id = ? AND owner != ?) ON CONFLICT DO NOTHING')
		.bind(table, user, now.toISOString(), table, user).run().catch(() => undefined);
}

/**
 * What is on for a table: what its owner and every member all have on, and (`cooperative`) the kind
 * of AI its owner chose, which is what the table's own work (naming it) uses. An unknown table has nothing on.
 */
export async function tableAi(db: D1Database | undefined, table: string): Promise<AiChoice> {
	if (!db) return {};
	const { results } = await db.prepare(
		'SELECT u.ai, 1 AS owner FROM tables t JOIN users u ON u.id = t.owner WHERE t.id = ?1 UNION ALL SELECT u.ai, 0 AS owner FROM table_members m JOIN users u ON u.id = m.user_id WHERE m.table_id = ?1'
	).bind(table).all<{ ai: string; owner: number }>();
	const shared = sharedAi(results.map((row) => cleanAiChoice(row.ai)));
	const owner = results.find((row) => row.owner);
	return owner ? { ...shared, cooperative: cleanAiChoice(owner.ai).cooperative } : shared;
}

/**
 * Whether a feature may be used now: the person asking has it on, and so does the table it is for,
 * when there is one.
 */
export async function aiAllowed(db: D1Database | undefined, user: string, feature: AiFeature, table?: string | null): Promise<boolean> {
	if (!(await aiOf(db, user))[feature]) return false;
	return table ? (await tableAi(db, table))[feature] === true : true;
}

/** The refusal to send when a feature is off. */
export const aiOff = (feature: AiFeature, headers: Record<string, string> = {}) =>
	Response.json({ error: 'That AI feature is off for you or for this table.', ai: feature }, { status: 403, headers: { 'cache-control': 'private, no-store', ...headers } });
