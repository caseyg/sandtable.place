-- Linking a source by signing in to it (src/lib/server/sources/connect.ts): a sign-in under way,
-- tied to the person who began it, good once for ten minutes. Only a hash of its state is kept.
CREATE TABLE oauth_pending (
	state_hash TEXT PRIMARY KEY,
	user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	source TEXT NOT NULL,
	data TEXT NOT NULL,
	expires TEXT NOT NULL
);
CREATE INDEX oauth_pending_expires ON oauth_pending(expires);

-- Which AI features a person has turned on (src/lib/ai-features.ts), as JSON: everything is off
-- until they choose. `ai_chosen` is when they last chose, so the first sign-in can ask once.
ALTER TABLE users ADD COLUMN ai TEXT NOT NULL DEFAULT '{}';
ALTER TABLE users ADD COLUMN ai_chosen TEXT;

-- Who besides its owner has joined a table, through an invitation or a call. An AI feature works
-- on a table only while its owner and everyone here has it on.
CREATE TABLE table_members (
	table_id TEXT NOT NULL REFERENCES tables(id) ON DELETE CASCADE,
	user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	joined TEXT NOT NULL,
	PRIMARY KEY (table_id, user_id)
);
CREATE INDEX table_members_user ON table_members(user_id);
