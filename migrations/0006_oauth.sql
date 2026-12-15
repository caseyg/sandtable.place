-- "Sign in with Sandpile": OAuth 2.1 for apps and MCP clients (src/lib/server/pile/oauth.ts).
-- An app's access is a row in api_tokens like a personal token, with the app's client_id, a short
-- expiry and a refresh token (hash only) that is replaced each time it is used.
ALTER TABLE api_tokens ADD COLUMN client_id TEXT;
ALTER TABLE api_tokens ADD COLUMN expires TEXT;
ALTER TABLE api_tokens ADD COLUMN refresh_hash TEXT;
ALTER TABLE api_tokens ADD COLUMN refresh_expires TEXT;
CREATE UNIQUE INDEX api_tokens_refresh ON api_tokens (refresh_hash);

-- Apps that registered themselves (RFC 7591). Apps can instead name themselves by a URL that
-- serves their metadata (a client ID metadata document), which is read when they ask and not kept.
CREATE TABLE oauth_clients (
	id TEXT PRIMARY KEY,
	name TEXT NOT NULL,
	redirect_uris TEXT NOT NULL,
	client_uri TEXT,
	created TEXT NOT NULL
);

-- Codes handed to an app after the person said yes; one use, ten minutes. Hash only.
CREATE TABLE oauth_codes (
	code_hash TEXT PRIMARY KEY,
	client_id TEXT NOT NULL,
	client_name TEXT NOT NULL,
	user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	redirect_uri TEXT NOT NULL,
	code_challenge TEXT NOT NULL,
	private_sources TEXT,
	expires TEXT NOT NULL
);
