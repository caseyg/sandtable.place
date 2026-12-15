-- Sandpile credits (src/lib/server/pile/billing.ts): requests a person may still process, bought at
-- cost through Stripe, given by a friend, or granted by the admin. A person's balance is the sum of
-- their rows. Gifts wait for the person they're for to accept or decline them; the giver sees only
-- the gift's status and how many requests it was, never what they process.
CREATE TABLE credits (
	id TEXT PRIMARY KEY,
	user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	requests INTEGER NOT NULL,
	cents INTEGER NOT NULL DEFAULT 0,
	-- purchase | gift | returned | grant
	kind TEXT NOT NULL,
	gift_id TEXT,
	-- The Stripe Checkout Session it came from: unique, so a repeated webhook adds nothing.
	checkout TEXT UNIQUE,
	created TEXT NOT NULL
);
CREATE INDEX credits_user ON credits (user_id);

CREATE TABLE gifts (
	id TEXT PRIMARY KEY,
	from_user TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	to_email TEXT NOT NULL,
	requests INTEGER NOT NULL,
	cents INTEGER NOT NULL,
	note TEXT,
	-- unpaid | pending | accepted | declined
	status TEXT NOT NULL DEFAULT 'unpaid',
	checkout TEXT UNIQUE,
	to_user TEXT REFERENCES users(id) ON DELETE SET NULL,
	created TEXT NOT NULL,
	answered TEXT
);
CREATE INDEX gifts_to ON gifts (to_email);
CREATE INDEX gifts_from ON gifts (from_user);
