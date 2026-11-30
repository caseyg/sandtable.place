-- People, how they sign in, and who may join.
CREATE TABLE users (
	id TEXT PRIMARY KEY,
	email TEXT NOT NULL UNIQUE COLLATE NOCASE,
	name TEXT NOT NULL DEFAULT '',
	handle TEXT UNIQUE COLLATE NOCASE,
	admin INTEGER NOT NULL DEFAULT 0,
	created TEXT NOT NULL
);

-- A signed-in browser. The cookie holds a random token; only its SHA-256 is stored.
CREATE TABLE sessions (
	token_hash TEXT PRIMARY KEY,
	user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	csrf TEXT NOT NULL,
	created TEXT NOT NULL,
	expires TEXT NOT NULL
);
CREATE INDEX sessions_user ON sessions(user_id);

-- An emailed sign-in link, good once for 15 minutes.
CREATE TABLE email_links (
	token_hash TEXT PRIMARY KEY,
	email TEXT NOT NULL COLLATE NOCASE,
	invite TEXT,
	return_to TEXT,
	expires TEXT NOT NULL
);

CREATE TABLE passkeys (
	id TEXT PRIMARY KEY,
	user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	public_key TEXT NOT NULL,
	counter INTEGER NOT NULL DEFAULT 0,
	transports TEXT,
	name TEXT NOT NULL DEFAULT '',
	created TEXT NOT NULL
);
CREATE INDEX passkeys_user ON passkeys(user_id);

-- A WebAuthn challenge, for the one ceremony it was made for.
CREATE TABLE challenges (
	id TEXT PRIMARY KEY,
	challenge TEXT NOT NULL,
	user_id TEXT,
	expires TEXT NOT NULL
);

-- An invitation to join. `uses` counts down; null is unlimited.
CREATE TABLE invites (
	code TEXT PRIMARY KEY,
	created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
	note TEXT NOT NULL DEFAULT '',
	uses INTEGER,
	created TEXT NOT NULL,
	expires TEXT
);

-- Site settings an admin changes on /admin (open sign-up).
CREATE TABLE settings (
	key TEXT PRIMARY KEY,
	value TEXT NOT NULL
);

-- Each table's summary; the canvas itself is `tables/<id>.json` in the STATE bucket.
CREATE TABLE tables (
	id TEXT PRIMARY KEY,
	owner TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	name TEXT NOT NULL,
	published INTEGER NOT NULL DEFAULT 0,
	created TEXT NOT NULL,
	updated TEXT NOT NULL,
	count INTEGER NOT NULL DEFAULT 0,
	preview TEXT NOT NULL DEFAULT '[]'
);
CREATE INDEX tables_owner ON tables(owner, updated);
CREATE INDEX tables_published ON tables(published, updated);

-- Who has asked for their sources to be copied and kept up to date (Start on /account, until Pause
-- or deleting). The scheduled pass wakes each of their copies; nothing else about them is here.
CREATE TABLE indexing (
	user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
	since TEXT NOT NULL
);
