-- Webhook addresses (src/lib/server/sources/hooks.ts): a service such as Readwise pushes what is new
-- to an address only its owner was shown. Only a hash of the address's secret part is kept here, to
-- find whose copy a delivery is for; the address itself lives in that person's own copy.
CREATE TABLE source_hooks (
	token_hash TEXT PRIMARY KEY,
	user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	source TEXT NOT NULL,
	created TEXT NOT NULL
);
CREATE INDEX source_hooks_user ON source_hooks(user_id, source);
