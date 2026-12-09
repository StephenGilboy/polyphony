-- Fermata's storage (FER-0002, D-245). Append-only from here: a later story
-- adds a new migration, never an edit to this one (a test pins this file's
-- hash). Every table is STRICT. No table holds Grant state: whether a Grant
-- is live is read from the OAuth library's store (D-26). No transaction
-- statements (D1 refuses them) and no rows inserted.

-- Subjects: the one place an email sits beside its SubjectId (D-11). A
-- SubjectId is 43 characters of unpadded base64url (D-207); an email is the
-- normalised address, at most 254 characters (D-197).
CREATE TABLE IF NOT EXISTS subjects (
  subject_id TEXT NOT NULL PRIMARY KEY CHECK (length(subject_id) = 43 AND subject_id NOT GLOB '*[^A-Za-z0-9_-]*'),
  email TEXT NOT NULL UNIQUE CHECK (length(email) BETWEEN 1 AND 254),
  created_at INTEGER NOT NULL
) STRICT;

-- Last used, per Grant (D-09). A row is made only with the Grant's
-- `granted` Audit entry, in the same batch; a last-used write only updates
-- and never moves the time earlier. No expiry, revoked or status column.
CREATE TABLE IF NOT EXISTS last_used (
  grant_id TEXT NOT NULL PRIMARY KEY CHECK (length(grant_id) BETWEEN 1 AND 128),
  subject_id TEXT NOT NULL CHECK (length(subject_id) = 43 AND subject_id NOT GLOB '*[^A-Za-z0-9_-]*'),
  last_used_at INTEGER
) STRICT;
CREATE INDEX IF NOT EXISTS last_used_subject ON last_used (subject_id);

-- Storage itself holds that rule: a last-used row is inserted only after a
-- `granted` entry for the same Grant and Subject (recordGranted's batch
-- writes the entry first), and only once, so INSERT OR REPLACE can't set a
-- Grant's time back to NULL.
CREATE TRIGGER IF NOT EXISTS last_used_from_granted
BEFORE INSERT ON last_used
WHEN EXISTS (SELECT 1 FROM last_used WHERE grant_id = NEW.grant_id)
  OR NOT EXISTS (SELECT 1 FROM audit_log WHERE event = 'granted' AND grant_id = NEW.grant_id AND subject_id = NEW.subject_id)
BEGIN
  SELECT RAISE(ABORT, 'a last-used row is made once, with its granted entry');
END;

-- The Audit log (D-26, D-34, D-36): SubjectIds only, never an email. Event
-- names are a closed list in Fermata's domain; SQL checks their spelling
-- only, so a new name never rebuilds this table. `at` is D1's own clock.
CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL DEFAULT (unixepoch()),
  event TEXT NOT NULL CHECK (length(event) BETWEEN 1 AND 64 AND event NOT GLOB '*[^a-z_]*'),
  subject_id TEXT NOT NULL CHECK (length(subject_id) = 43 AND subject_id NOT GLOB '*[^A-Za-z0-9_-]*'),
  grant_id TEXT CHECK (grant_id IS NULL OR length(grant_id) BETWEEN 1 AND 128),
  client_id TEXT CHECK (client_id IS NULL OR length(client_id) BETWEEN 1 AND 128),
  client_name TEXT CHECK (client_name IS NULL OR length(client_name) BETWEEN 1 AND 200),
  scopes TEXT CHECK (scopes IS NULL OR length(scopes) BETWEEN 1 AND 1024)
) STRICT;
CREATE INDEX IF NOT EXISTS audit_log_subject ON audit_log (subject_id, id);
CREATE INDEX IF NOT EXISTS audit_log_grant ON audit_log (grant_id, id);

-- Storage itself refuses to rewrite history (D-245). An entry is never
-- updated.
CREATE TRIGGER IF NOT EXISTS audit_log_no_update
BEFORE UPDATE ON audit_log
BEGIN
  SELECT RAISE(ABORT, 'audit_log is append-only');
END;

-- Never replaced by id: INSERT OR REPLACE deletes the old row without firing
-- delete triggers unless recursive triggers are on, so an insert onto an
-- existing id is refused before it happens, whatever that setting says.
CREATE TRIGGER IF NOT EXISTS audit_log_no_replace
BEFORE INSERT ON audit_log
WHEN NEW.id IS NOT NULL AND EXISTS (SELECT 1 FROM audit_log WHERE id = NEW.id)
BEGIN
  SELECT RAISE(ABORT, 'audit_log is append-only');
END;

-- Never back-dated (into deletability) or forward-dated: an entry's time is
-- D1's own, within a minute.
CREATE TRIGGER IF NOT EXISTS audit_log_time_is_now
BEFORE INSERT ON audit_log
WHEN abs(NEW.at - unixepoch()) > 60
BEGIN
  SELECT RAISE(ABORT, 'audit_log time is D1''s own');
END;

-- Deleted only once older than D-39's year, by D1's clock: the retention
-- job's rule (FER-0010) and nothing else's.
CREATE TRIGGER IF NOT EXISTS audit_log_retention_only
BEFORE DELETE ON audit_log
WHEN OLD.at > unixepoch('now', '-1 year')
BEGIN
  SELECT RAISE(ABORT, 'audit_log entries are kept for a year');
END;
