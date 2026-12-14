-- Lockdown, the panic button (FER-0009, D-37, D-360). Append-only, like
-- 0002 to 0010, and re-runnable.
--
-- Lockdown is the newest row: `on` or `off`, alternating, the first `on`.
-- D1 sets `at` (no insert names it), for the web and the terminal alike,
-- so the authority's cutoff compares it with a `granted` entry's `at` on
-- one clock. A row's id is its Lockdown's mark. Only `alerted_at` is ever
-- set after the insert, once, when the Owner's alert has gone out.
CREATE TABLE IF NOT EXISTS lockdown_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL DEFAULT (unixepoch()),
  state TEXT NOT NULL CHECK (state IN ('on', 'off')),
  via TEXT NOT NULL CHECK (via IN ('web', 'cli')),
  alerted_at INTEGER CHECK (alerted_at IS NULL OR alerted_at >= at)
) STRICT;

-- The newest `on` row, the latest Lockdown's start and mark: one index seek.
CREATE INDEX IF NOT EXISTS lockdown_events_on ON lockdown_events (state, id);

-- Off before any on, or the same state twice in a row, is refused.
CREATE TRIGGER IF NOT EXISTS lockdown_events_alternate
BEFORE INSERT ON lockdown_events
WHEN NEW.state IS coalesce((SELECT state FROM lockdown_events ORDER BY id DESC LIMIT 1), 'off')
BEGIN
  SELECT RAISE(ABORT, 'lockdown turns on and off in turn');
END;

-- D1's own time, within a minute, as audit_log_time_is_now.
CREATE TRIGGER IF NOT EXISTS lockdown_events_time_is_now
BEFORE INSERT ON lockdown_events
WHEN abs(NEW.at - unixepoch()) > 60
BEGIN
  SELECT RAISE(ABORT, 'lockdown time is D1''s own');
END;

-- A Lockdown's start never moves back.
CREATE TRIGGER IF NOT EXISTS lockdown_events_forward
BEFORE INSERT ON lockdown_events
WHEN NEW.at < (SELECT max(at) FROM lockdown_events)
BEGIN
  SELECT RAISE(ABORT, 'lockdown time never goes back');
END;

-- Never replaced by id (INSERT OR REPLACE would delete without a delete trigger).
CREATE TRIGGER IF NOT EXISTS lockdown_events_no_replace
BEFORE INSERT ON lockdown_events
WHEN NEW.id IS NOT NULL AND EXISTS (SELECT 1 FROM lockdown_events WHERE id = NEW.id)
BEGIN
  SELECT RAISE(ABORT, 'lockdown rows are append-only');
END;

-- Only alerted_at is set, once.
CREATE TRIGGER IF NOT EXISTS lockdown_events_fixed
BEFORE UPDATE ON lockdown_events
WHEN OLD.alerted_at IS NOT NULL
  OR NEW.alerted_at IS NULL
  OR NEW.id IS NOT OLD.id
  OR NEW.at IS NOT OLD.at
  OR NEW.state IS NOT OLD.state
  OR NEW.via IS NOT OLD.via
BEGIN
  SELECT RAISE(ABORT, 'lockdown rows are fixed; alerted_at is set once');
END;

CREATE TRIGGER IF NOT EXISTS lockdown_events_no_delete
BEFORE DELETE ON lockdown_events
BEGIN
  SELECT RAISE(ABORT, 'lockdown rows are never removed');
END;

-- A Pending owner grant's mark (D-360): the latest Lockdown's id when its
-- authorize found Lockdown off, so a hold made before a press is never
-- released after the clear. Its own table, because adding a column isn't
-- re-runnable; a hold with no row reads as mark 0. Written once.
CREATE TABLE IF NOT EXISTS pending_owner_grant_marks (
  cookie_hash TEXT NOT NULL PRIMARY KEY CHECK (length(cookie_hash) = 64 AND cookie_hash NOT GLOB '*[^0-9a-f]*'),
  lockdown_mark INTEGER NOT NULL CHECK (lockdown_mark >= 0)
) STRICT;

CREATE TRIGGER IF NOT EXISTS pending_owner_grant_marks_fixed
BEFORE UPDATE ON pending_owner_grant_marks
BEGIN
  SELECT RAISE(ABORT, 'a hold''s mark is fixed');
END;

CREATE TRIGGER IF NOT EXISTS pending_owner_grant_marks_once
BEFORE INSERT ON pending_owner_grant_marks
WHEN EXISTS (SELECT 1 FROM pending_owner_grant_marks WHERE cookie_hash = NEW.cookie_hash)
BEGIN
  SELECT RAISE(ABORT, 'a hold''s mark is written once');
END;
