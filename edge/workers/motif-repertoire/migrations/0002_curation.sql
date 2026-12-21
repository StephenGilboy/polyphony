-- Repertoire's curation tables (REP-0005). Append-only from here, as 0001:
-- a later story adds a migration, never an edit to this one (a test pins
-- this file's hash). Every ordinary table is STRICT. Nothing here decides
-- anything: `stored` is the Stored Proposal exactly as repertoire-core's
-- propose answered it, and every row read goes back to the core, which
-- reads it again with its strict reader before anything is shown or
-- published.

-- One row per Proposal the Owner imported (REP-0004 adds agents' too).
-- `security_change` and `duplicates` are what the core said at import. The
-- list shows the stored duplicates; the flag is a record of import time
-- only, since the core recomputes it at every later call. A
-- Proposal leaves `open` once and never comes back to it, so a guard on
-- state and stored bytes (write_guard below) has no ABA.
CREATE TABLE proposals (
  reference TEXT PRIMARY KEY,
  stored TEXT NOT NULL,
  security_change INTEGER NOT NULL CHECK (security_change IN (0, 1)),
  duplicates TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('open', 'declined', 'approved')),
  decline_reason TEXT,
  day TEXT NOT NULL,
  CHECK ((state = 'declined') = (decline_reason IS NOT NULL))
) STRICT;

CREATE INDEX proposals_state ON proposals (state, reference);

-- Repertoire's Audit log (D-345): every curation write, in the same batch
-- as the write, so a write that didn't happen has no row. SubjectIds and
-- Grant ids only, never Lesson or Proposal text. Not Fermata's Audit log.
-- `at` is D1's own clock.
CREATE TABLE curation_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL DEFAULT (unixepoch()),
  request TEXT NOT NULL,
  subject TEXT NOT NULL,
  grant_id TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('import', 'approve', 'decline', 'withdraw', 'audience_set')),
  target TEXT NOT NULL,
  detail TEXT
) STRICT;

-- Storage itself refuses to rewrite the log (as Fermata's D-245 store):
-- never updated, never deleted, never replaced by id.
CREATE TRIGGER curation_log_no_update
BEFORE UPDATE ON curation_log
BEGIN
  SELECT RAISE(ABORT, 'curation_log is append-only');
END;

CREATE TRIGGER curation_log_no_delete
BEFORE DELETE ON curation_log
BEGIN
  SELECT RAISE(ABORT, 'curation_log is append-only');
END;

CREATE TRIGGER curation_log_no_replace
BEFORE INSERT ON curation_log
WHEN NEW.id IS NOT NULL AND EXISTS (SELECT 1 FROM curation_log WHERE id = NEW.id)
BEGIN
  SELECT RAISE(ABORT, 'curation_log is append-only');
END;

-- The Approval requests (PR 3): an opaque random handle, the requestState
-- of one form, bound to the Subject, Grant and Tool that asked for it and
-- to the references and SHA-256 of what the form showed; single use.
CREATE TABLE approval_requests (
  handle TEXT PRIMARY KEY,
  subject TEXT NOT NULL,
  grant_id TEXT NOT NULL,
  tool TEXT NOT NULL,
  refs TEXT NOT NULL,
  expires INTEGER NOT NULL,
  used INTEGER NOT NULL DEFAULT 0 CHECK (used IN (0, 1))
) STRICT;

CREATE INDEX approval_requests_expires ON approval_requests (expires);

-- The aborting guard every curation write starts with (plan, "Aborting
-- guards"). In D1 an UPDATE matching no row succeeds, so a guard must fail
-- the batch instead: `INSERT INTO write_guard (ok) SELECT <condition>`,
-- whose 0 breaks this CHECK and rolls the whole batch back. Every batch
-- ends with `DELETE FROM write_guard`, so the table is empty between
-- batches.
CREATE TABLE write_guard (
  ok INTEGER NOT NULL CONSTRAINT write_guard_ok CHECK (ok = 1)
) STRICT;
