-- Sandpile with no account (src/lib/server/pile/try.ts): starter keys, the links they processed,
-- and how many free requests went out each day, for the daily cap.
-- `visitor` is a hash of the day and the visitor's address; the address itself is never kept.
CREATE TABLE try_keys (
	id TEXT PRIMARY KEY,
	key_hash TEXT NOT NULL UNIQUE,
	uses INTEGER NOT NULL DEFAULT 0,
	visitor TEXT NOT NULL,
	created TEXT NOT NULL,
	claimed_by TEXT REFERENCES users(id) ON DELETE SET NULL,
	claimed_at TEXT
);
CREATE INDEX try_keys_visitor ON try_keys (visitor);

CREATE TABLE try_items (
	key_id TEXT NOT NULL REFERENCES try_keys(id) ON DELETE CASCADE,
	url TEXT NOT NULL,
	title TEXT NOT NULL,
	site TEXT,
	username TEXT,
	created TEXT NOT NULL
);
CREATE INDEX try_items_key ON try_items (key_id);

CREATE TABLE try_days (
	day TEXT PRIMARY KEY,
	count INTEGER NOT NULL DEFAULT 0
);
