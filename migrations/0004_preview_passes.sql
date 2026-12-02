-- Signing in to a branch preview with a sandtable.place account (src/lib/server/accounts/preview-signin.ts).
-- The live site hands the preview a one-time code; the preview trades it, server to server, for who
-- the person is. Only a hash of the code is kept, for two minutes, and only for the preview it was
-- made for (`audience`, that preview's origin).
CREATE TABLE preview_passes (
	code_hash TEXT PRIMARY KEY,
	user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	audience TEXT NOT NULL,
	expires TEXT NOT NULL
);
