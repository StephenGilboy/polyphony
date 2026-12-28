-- What the Owner asked for that waits for a mailed code (FER-0019, D-441).
-- Append-only, like 0002 to 0016, and re-runnable.
--
-- A row is one Held owner request: an Owner code was right, and nothing is
-- made until the inbox code mailed for it is typed in the same Grants
-- session. It holds the inbox code's keyed hash (never the code), the Owner,
-- the session's keyed hash, what it would make and which kind of code began
-- it, the fingerprint of the deploy secret and the newest Lockdown press at
-- that time (0 for none), when, how many mails and tries, when it ended and
-- the enrolment it made. purpose and began_with have no list here:
-- Counterpoint checks both (OwnerProof, RequestBegan) when a row is written
-- and when it is read, so a later kind needs no new table. Ending a
-- request, for whatever reason, is setting used_at.
CREATE TABLE IF NOT EXISTS owner_held_requests (
  request_id TEXT NOT NULL PRIMARY KEY CHECK (length(request_id) = 32 AND request_id NOT GLOB '*[^0-9a-f]*'),
  code_hash TEXT NOT NULL CHECK (length(code_hash) = 64 AND code_hash NOT GLOB '*[^0-9a-f]*'),
  owner_subject TEXT NOT NULL CHECK (length(owner_subject) = 43 AND owner_subject NOT GLOB '*[^A-Za-z0-9_-]*'),
  session_hash TEXT NOT NULL CHECK (length(session_hash) = 64 AND session_hash NOT GLOB '*[^0-9a-f]*'),
  purpose TEXT NOT NULL CHECK (length(purpose) BETWEEN 1 AND 64 AND purpose NOT GLOB '*[^a-z_]*'),
  began_with TEXT NOT NULL CHECK (length(began_with) BETWEEN 1 AND 64 AND began_with NOT GLOB '*[^a-z_]*'),
  replaces_fp TEXT NOT NULL CHECK (length(replaces_fp) = 64 AND replaces_fp NOT GLOB '*[^0-9a-f]*'),
  lockdown_mark INTEGER NOT NULL CHECK (lockdown_mark >= 0),
  created_at INTEGER NOT NULL CHECK (created_at >= 0),
  mails INTEGER NOT NULL DEFAULT 1 CHECK (mails BETWEEN 1 AND 3),
  tries INTEGER NOT NULL DEFAULT 0 CHECK (tries BETWEEN 0 AND 5),
  used_at INTEGER CHECK (used_at >= 0),
  enrolment_id TEXT CHECK (length(enrolment_id) = 32 AND enrolment_id NOT GLOB '*[^0-9a-f]*')
) STRICT;

-- One open request for each session.
CREATE UNIQUE INDEX IF NOT EXISTS owner_held_requests_one_open ON owner_held_requests (session_hash) WHERE used_at IS NULL;
-- One request makes one enrolment, and confirming it looks the request up.
CREATE UNIQUE INDEX IF NOT EXISTS owner_held_requests_enrolment ON owner_held_requests (enrolment_id) WHERE enrolment_id IS NOT NULL;
-- The retention run.
CREATE INDEX IF NOT EXISTS owner_held_requests_created ON owner_held_requests (created_at);

-- One begins open and untried, with its first mail, in a verified Grants
-- session of that Owner, and never over another row (INSERT OR REPLACE would
-- delete without a delete trigger).
CREATE TRIGGER IF NOT EXISTS owner_held_requests_begin
BEFORE INSERT ON owner_held_requests
WHEN NEW.used_at IS NOT NULL
  OR NEW.enrolment_id IS NOT NULL
  OR NEW.mails IS NOT 1
  OR NEW.tries IS NOT 0
  OR NOT EXISTS (SELECT 1 FROM grants_sessions WHERE session_hash = NEW.session_hash AND subject_id = NEW.owner_subject AND owner_verified = 1)
  OR EXISTS (SELECT 1 FROM owner_held_requests WHERE request_id = NEW.request_id)
  OR EXISTS (SELECT 1 FROM owner_held_requests WHERE session_hash = NEW.session_hash AND used_at IS NULL)
BEGIN
  SELECT RAISE(ABORT, 'a held request begins once, open, in a verified session');
END;

-- Not more than five minutes ahead of D1's own time, as for a session.
CREATE TRIGGER IF NOT EXISTS owner_held_requests_not_ahead
BEFORE INSERT ON owner_held_requests
WHEN NEW.created_at > unixepoch() + 300
BEGIN
  SELECT RAISE(ABORT, 'a held request''s time is never ahead');
END;

-- Once it has ended, nothing changes. Until then only its counts rise, its
-- code changes with another mail, and it ends, with what it made.
CREATE TRIGGER IF NOT EXISTS owner_held_requests_fixed
BEFORE UPDATE ON owner_held_requests
WHEN OLD.used_at IS NOT NULL
  OR NEW.request_id IS NOT OLD.request_id
  OR NEW.owner_subject IS NOT OLD.owner_subject
  OR NEW.session_hash IS NOT OLD.session_hash
  OR NEW.purpose IS NOT OLD.purpose
  OR NEW.began_with IS NOT OLD.began_with
  OR NEW.replaces_fp IS NOT OLD.replaces_fp
  OR NEW.lockdown_mark IS NOT OLD.lockdown_mark
  OR NEW.created_at IS NOT OLD.created_at
  OR NEW.mails < OLD.mails
  OR NEW.tries < OLD.tries
  OR (NEW.code_hash IS NOT OLD.code_hash AND NEW.mails <= OLD.mails)
  OR (NEW.enrolment_id IS NOT NULL AND NEW.used_at IS NULL)
  OR NEW.used_at > unixepoch() + 300
BEGIN
  SELECT RAISE(ABORT, 'a held request is fixed; its counts rise and it ends once');
END;
