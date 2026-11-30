/** A D1 database in memory, on bun:sqlite, with the site's migrations applied: enough of D1 for the server's queries. */
import { Database } from 'bun:sqlite';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const MIGRATIONS = join(import.meta.dir, '..', '..', 'migrations');

class Statement {
	constructor(private db: Database, private sql: string, private values: unknown[] = []) {}
	bind(...values: unknown[]) { return new Statement(this.db, this.sql, values.map((value) => (value === undefined ? null : typeof value === 'boolean' ? Number(value) : value))); }
	async first<T>(column?: string): Promise<T | null> {
		const row = this.db.query(this.sql).get(...(this.values as never[])) as Record<string, unknown> | null;
		return (row ? (column ? row[column] : row) : null) as T | null;
	}
	async all<T>(): Promise<{ results: T[]; success: true }> { return { results: this.db.query(this.sql).all(...(this.values as never[])) as T[], success: true }; }
	async run() {
		const result = this.db.query(this.sql).run(...(this.values as never[]));
		return { success: true, meta: { changes: result.changes, last_row_id: Number(result.lastInsertRowid) } };
	}
	async raw<T>() { return this.db.query(this.sql).values(...(this.values as never[])) as T[]; }
}

export function memoryD1(): D1Database {
	const db = new Database(':memory:');
	db.exec('PRAGMA foreign_keys = ON');
	for (const file of readdirSync(MIGRATIONS).filter((name) => name.endsWith('.sql')).sort()) db.exec(readFileSync(join(MIGRATIONS, file), 'utf8'));
	return {
		prepare: (sql: string) => new Statement(db, sql),
		batch: async (statements: Statement[]) => Promise.all(statements.map((statement) => statement.run())),
		exec: async (sql: string) => { db.exec(sql); return { count: 1, duration: 0 }; }
	} as unknown as D1Database;
}

/** A person to own things, straight into the database. */
export async function person(db: D1Database, id = 'u1', email = `${id}@example.com`, name = 'Someone'): Promise<string> {
	await db.prepare('INSERT INTO users (id, email, name, handle, admin, created) VALUES (?, ?, ?, NULL, 0, ?)').bind(id, email, name, new Date().toISOString()).run();
	return id;
}
