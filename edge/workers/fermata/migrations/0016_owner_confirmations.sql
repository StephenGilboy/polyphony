-- What the Owner is about to confirm on their own pages (FER-0013, D-426).
-- Append-only, like 0002 to 0015, and re-runnable.
--
-- A row is one thing about to happen: the keyed hash of its reference (never
-- the reference), the Owner session it was opened in, its kind, the SHA-256
-- of exactly what, the counts the page shows, and when each step happened.
-- Counterpoint decides what a step does; the row holds the same order
-- against two requests at once.
CREATE TABLE IF NOT EXISTS owner_confirmations (
  reference_hash TEXT NOT NULL PRIMARY KEY CHECK (length(reference_hash) = 64 AND reference_hash NOT GLOB '*[^0-9a-f]*'),
  session_hash TEXT NOT NULL CHECK (length(session_hash) = 64 AND session_hash NOT GLOB '*[^0-9a-f]*'),
  kind TEXT NOT NULL CHECK (length(kind) BETWEEN 1 AND 64 AND kind NOT GLOB '*[^a-z_]*'),
  digest TEXT NOT NULL CHECK (length(digest) = 64 AND digest NOT GLOB '*[^0-9a-f]*'),
  counts TEXT NOT NULL CHECK (length(counts) BETWEEN 2 AND 256),
  opened_at INTEGER NOT NULL CHECK (opened_at >= 0),
  confirmed_at INTEGER CHECK (confirmed_at >= 0),
  used_at INTEGER CHECK (used_at >= 0)
) STRICT;

-- One per session and kind: opening another ends the one before.
CREATE UNIQUE INDEX IF NOT EXISTS owner_confirmations_one ON owner_confirmations (session_hash, kind);
-- The retention run.
CREATE INDEX IF NOT EXISTS owner_confirmations_opened ON owner_confirmations (opened_at);

-- One begins open, in a session that is there, and never over another row
-- (INSERT OR REPLACE would delete without a delete trigger).
CREATE TRIGGER IF NOT EXISTS owner_confirmations_begin
BEFORE INSERT ON owner_confirmations
WHEN NEW.confirmed_at IS NOT NULL
  OR NEW.used_at IS NOT NULL
  OR NOT EXISTS (SELECT 1 FROM owner_sessions WHERE session_hash = NEW.session_hash)
  OR EXISTS (SELECT 1 FROM owner_confirmations WHERE reference_hash = NEW.reference_hash)
  OR EXISTS (SELECT 1 FROM owner_confirmations WHERE session_hash = NEW.session_hash AND kind = NEW.kind)
BEGIN
  SELECT RAISE(ABORT, 'an owner confirmation begins once, open, in a session');
END;

-- Not more than five minutes ahead of D1's own time, as for a session.
CREATE TRIGGER IF NOT EXISTS owner_confirmations_not_ahead
BEFORE INSERT ON owner_confirmations
WHEN NEW.opened_at > unixepoch() + 300
BEGIN
  SELECT RAISE(ABORT, 'an owner confirmation''s time is never ahead');
END;

-- Two steps, each once and in order: confirmed, then used. Each may be dated
-- up to 5 seconds before the step it follows (Counterpoint's
-- OWNER_CLOCK_SKEW_SECS): another Worker may have written that one. Nothing
-- else ever changes.
CREATE TRIGGER IF NOT EXISTS owner_confirmations_steps
BEFORE UPDATE ON owner_confirmations
WHEN NEW.reference_hash IS NOT OLD.reference_hash
  OR NEW.session_hash IS NOT OLD.session_hash
  OR NEW.kind IS NOT OLD.kind
  OR NEW.digest IS NOT OLD.digest
  OR NEW.counts IS NOT OLD.counts
  OR NEW.opened_at IS NOT OLD.opened_at
  OR max(ifnull(NEW.confirmed_at, 0), ifnull(NEW.used_at, 0)) > unixepoch() + 300
  OR NOT (
    (OLD.confirmed_at IS NULL AND OLD.used_at IS NULL AND NEW.confirmed_at IS NOT NULL AND NEW.used_at IS NULL AND NEW.confirmed_at >= OLD.opened_at - 5)
    OR (OLD.confirmed_at IS NOT NULL AND OLD.used_at IS NULL AND NEW.confirmed_at IS OLD.confirmed_at AND NEW.used_at IS NOT NULL AND NEW.used_at >= OLD.confirmed_at - 5)
  )
BEGIN
  SELECT RAISE(ABORT, 'an owner confirmation is confirmed once, then used once');
END;

-- However a session ends (sign-out, a new one in its place, a new
-- authenticator, retention), what was opened in it ends with it.
CREATE TRIGGER IF NOT EXISTS owner_confirmations_follow_session
AFTER DELETE ON owner_sessions
BEGIN
  DELETE FROM owner_confirmations WHERE session_hash = OLD.session_hash;
END;
