/**
 * Who has their sources copied and kept up to date: a row per person in D1 (`indexing`), written
 * when they press Start and removed when they pause or delete. The Worker's scheduled pass reads
 * it to wake each person's `SourceStore`; it holds nothing but who and since when.
 */
export async function setIndexing(db: D1Database | undefined, user: string, on: boolean): Promise<void> {
	if (!db) return;
	if (on) await db.prepare('INSERT INTO indexing (user_id, since) VALUES (?, ?) ON CONFLICT (user_id) DO NOTHING').bind(user, new Date().toISOString()).run();
	else await db.prepare('DELETE FROM indexing WHERE user_id = ?').bind(user).run();
}

export async function indexingPeople(db: D1Database | undefined, limit = 500): Promise<string[]> {
	if (!db) return [];
	const { results } = await db.prepare('SELECT user_id FROM indexing ORDER BY since LIMIT ?').bind(limit).all<{ user_id: string }>();
	return results.map((row) => row.user_id);
}
