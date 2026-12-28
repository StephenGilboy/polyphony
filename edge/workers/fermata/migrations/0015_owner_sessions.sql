-- The Owner's browser session (FER-0013, D-426). Append-only, like 0002 to
-- 0014, and re-runnable.
--
-- A row is one browser signed in to the Owner's own pages: the keyed hash of
-- its id (never the id), the Owner's SubjectId, when it began, the Lockdown
-- mark read then, and when it was last used. Counterpoint decides whether it
-- still works; the row only holds what it asks. Everything but last_seen is
-- fixed, and last_seen only moves forward.
CREATE TABLE IF NOT EXISTS owner_sessions (
  session_hash TEXT NOT NULL PRIMARY KEY CHECK (length(session_hash) = 64 AND session_hash NOT GLOB '*[^0-9a-f]*'),
  subject_id TEXT NOT NULL CHECK (length(subject_id) = 43 AND subject_id NOT GLOB '*[^A-Za-z0-9_-]*'),
  created_at INTEGER NOT NULL CHECK (created_at >= 0),
  lockdown_mark INTEGER NOT NULL CHECK (lockdown_mark >= 0),
  last_seen INTEGER NOT NULL CHECK (last_seen >= created_at)
) STRICT;

-- The retention run, and ending a Subject's other sessions (PR 2b).
CREATE INDEX IF NOT EXISTS owner_sessions_created ON owner_sessions (created_at);
CREATE INDEX IF NOT EXISTS owner_sessions_subject ON owner_sessions (subject_id);

-- A session begins unused, not more than five minutes ahead of D1's own
-- time (Counterpoint, which judges every read, allows seconds), and never
-- over another row (INSERT OR REPLACE would delete without a delete trigger).
CREATE TRIGGER IF NOT EXISTS owner_sessions_begin
BEFORE INSERT ON owner_sessions
WHEN NEW.last_seen IS NOT NEW.created_at
  OR EXISTS (SELECT 1 FROM owner_sessions WHERE session_hash = NEW.session_hash)
BEGIN
  SELECT RAISE(ABORT, 'an owner session begins once, unused');
END;

CREATE TRIGGER IF NOT EXISTS owner_sessions_not_ahead
BEFORE INSERT ON owner_sessions
WHEN NEW.created_at > unixepoch() + 300
BEGIN
  SELECT RAISE(ABORT, 'an owner session''s time is never ahead');
END;

CREATE TRIGGER IF NOT EXISTS owner_sessions_seen_not_ahead
BEFORE UPDATE ON owner_sessions
WHEN NEW.last_seen > unixepoch() + 300
BEGIN
  SELECT RAISE(ABORT, 'an owner session''s time is never ahead');
END;

CREATE TRIGGER IF NOT EXISTS owner_sessions_fixed
BEFORE UPDATE ON owner_sessions
WHEN NEW.session_hash IS NOT OLD.session_hash
  OR NEW.subject_id IS NOT OLD.subject_id
  OR NEW.created_at IS NOT OLD.created_at
  OR NEW.lockdown_mark IS NOT OLD.lockdown_mark
  OR NEW.last_seen <= OLD.last_seen
BEGIN
  SELECT RAISE(ABORT, 'an owner session is fixed; last_seen only moves forward');
END;
