-- Owner Grants held until confirmed with a TOTP code (FER-0007, D-34,
-- D-330, D-331). Append-only, like 0002 to 0005, and re-runnable.
--
-- A Pending owner grant, named by the keyed hash (HMAC-SHA-256, 64
-- lower-case hex) of the random value in its own Strict cookie. It holds
-- what was shown on the consent screen, fixed at creation, and ends once:
-- released (with the step that released it), denied or expired.
CREATE TABLE IF NOT EXISTS pending_owner_grants (
  cookie_hash TEXT NOT NULL PRIMARY KEY CHECK (length(cookie_hash) = 64 AND cookie_hash NOT GLOB '*[^0-9a-f]*'),
  owner_subject TEXT NOT NULL CHECK (length(owner_subject) = 43 AND owner_subject NOT GLOB '*[^A-Za-z0-9_-]*'),
  auth_query TEXT NOT NULL CHECK (length(auth_query) BETWEEN 1 AND 4096),
  client_id TEXT NOT NULL CHECK (length(client_id) BETWEEN 1 AND 256),
  client_name TEXT NOT NULL CHECK (length(client_name) BETWEEN 1 AND 256),
  redirect_host TEXT NOT NULL CHECK (length(redirect_host) BETWEEN 1 AND 253),
  scopes TEXT NOT NULL CHECK (length(scopes) BETWEEN 1 AND 2048),
  created_at INTEGER NOT NULL CHECK (created_at >= 0),
  ended_at INTEGER CHECK (ended_at IS NULL OR ended_at >= created_at),
  end_reason TEXT CHECK (end_reason IN ('released', 'denied', 'expired')),
  released_step INTEGER CHECK (released_step IS NULL OR released_step >= 0),
  CHECK ((ended_at IS NULL) = (end_reason IS NULL)),
  CHECK ((released_step IS NOT NULL) = (end_reason IS 'released'))
) STRICT;

-- One live Pending owner grant per Owner at a time (D-34).
CREATE UNIQUE INDEX IF NOT EXISTS pending_owner_grants_one_live ON pending_owner_grants (owner_subject) WHERE ended_at IS NULL;

-- What was shown is fixed; a pending ends once and never comes back.
CREATE TRIGGER IF NOT EXISTS pending_owner_grants_fixed
BEFORE UPDATE ON pending_owner_grants
WHEN OLD.ended_at IS NOT NULL
  OR NEW.cookie_hash IS NOT OLD.cookie_hash
  OR NEW.owner_subject IS NOT OLD.owner_subject
  OR NEW.auth_query IS NOT OLD.auth_query
  OR NEW.client_id IS NOT OLD.client_id
  OR NEW.client_name IS NOT OLD.client_name
  OR NEW.redirect_host IS NOT OLD.redirect_host
  OR NEW.scopes IS NOT OLD.scopes
  OR NEW.created_at IS NOT OLD.created_at
BEGIN
  SELECT RAISE(ABORT, 'a pending owner grant is fixed and ends once');
END;

-- The replay store (RFC 6238 §5.2): the last step an Owner code used. It
-- only moves forward, so a step can serve one use.
CREATE TABLE IF NOT EXISTS owner_totp_state (
  owner_subject TEXT NOT NULL PRIMARY KEY CHECK (length(owner_subject) = 43 AND owner_subject NOT GLOB '*[^A-Za-z0-9_-]*'),
  last_used_step INTEGER NOT NULL CHECK (last_used_step >= 0)
) STRICT;

CREATE TRIGGER IF NOT EXISTS owner_totp_state_forward
BEFORE UPDATE ON owner_totp_state
WHEN NEW.owner_subject IS NOT OLD.owner_subject OR NEW.last_used_step <= OLD.last_used_step
BEGIN
  SELECT RAISE(ABORT, 'a used step only moves forward');
END;

-- Owner code attempts: each is reserved here before the code is
-- evaluated, under the hourly limit in the same statement, and stays as a
-- failure unless the code released (then it is deleted with the step's
-- consume). Rows are fixed; old ones are pruned.
CREATE TABLE IF NOT EXISTS owner_code_failures (
  attempt_id TEXT NOT NULL PRIMARY KEY CHECK (length(attempt_id) = 32 AND attempt_id NOT GLOB '*[^0-9a-f]*'),
  owner_subject TEXT NOT NULL CHECK (length(owner_subject) = 43 AND owner_subject NOT GLOB '*[^A-Za-z0-9_-]*'),
  at INTEGER NOT NULL CHECK (at >= 0)
) STRICT;

CREATE INDEX IF NOT EXISTS owner_code_failures_by_owner ON owner_code_failures (owner_subject, at);

CREATE TRIGGER IF NOT EXISTS owner_code_failures_fixed
BEFORE UPDATE ON owner_code_failures
BEGIN
  SELECT RAISE(ABORT, 'an owner code attempt is fixed');
END;

-- Owner alerts per 24-hour window (D-331): the window's digest lines as a
-- JSON array, and whether the digest went out. Filled in by PR 4.
CREATE TABLE IF NOT EXISTS owner_alerts (
  window_start INTEGER NOT NULL PRIMARY KEY CHECK (window_start >= 0),
  digest TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(digest) AND json_type(digest) = 'array'),
  sent INTEGER NOT NULL DEFAULT 0 CHECK (sent IN (0, 1))
) STRICT;
