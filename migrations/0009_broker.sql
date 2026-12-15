-- Sign-ins to Are.na and Raindrop done for other copies of Sandpile (src/lib/server/sources/broker.ts).
-- Not tied to anyone here, so apart from oauth_pending. `kind` is 'start' (waiting on the service)
-- or 'handoff' (waiting for the other copy to trade its code). Each row is good once, for minutes.
CREATE TABLE broker_pending (
	state_hash TEXT PRIMARY KEY,
	kind TEXT NOT NULL,
	source TEXT NOT NULL,
	data TEXT NOT NULL,
	expires TEXT NOT NULL
);
CREATE INDEX broker_pending_expires ON broker_pending(expires);
