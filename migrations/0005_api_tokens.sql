-- Personal access tokens for Sandpile's API (`/v1`) and MCP server (src/lib/server/pile/tokens.ts).
-- Only a hash of each token is kept; the person sees the token once, when it is made.
-- A token reads public saves only, unless the person consented to private ones for that token:
-- `private_sources` is then the JSON list of sources they agreed to, as named on the consent screen.
CREATE TABLE api_tokens (
	id TEXT PRIMARY KEY,
	user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	token_hash TEXT NOT NULL UNIQUE,
	name TEXT NOT NULL,
	hint TEXT NOT NULL,
	scopes TEXT NOT NULL DEFAULT '["read"]',
	private_sources TEXT,
	created TEXT NOT NULL,
	last_used TEXT,
	uses INTEGER NOT NULL DEFAULT 0,
	revoked TEXT
);
CREATE INDEX api_tokens_user ON api_tokens (user_id);
