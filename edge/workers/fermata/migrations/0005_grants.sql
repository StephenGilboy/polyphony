-- The Grants page's storage (FER-0005, D-325, D-326). Append-only, like
-- 0002 to 0004, and re-runnable.
--
-- A Grants link is a Sign-in link whose purpose is the Grants page: its row
-- in `sign_in_links` plus one here, the asking browser's cookie as its
-- keyed HMAC-SHA-256 (64 lower-case hex characters). A link has one
-- purpose: the request table that holds its row. Each request table's
-- insert trigger refuses a token the other already holds.
CREATE TABLE IF NOT EXISTS grants_link_requests (
  token_hash TEXT NOT NULL PRIMARY KEY CHECK (length(token_hash) = 64 AND token_hash NOT GLOB '*[^0-9a-f]*'),
  browser_hash TEXT NOT NULL CHECK (length(browser_hash) = 64 AND browser_hash NOT GLOB '*[^0-9a-f]*')
) STRICT;

-- A Grants link request belongs to a link that exists and has no request
-- of either kind yet.
CREATE TRIGGER IF NOT EXISTS grants_link_requests_for_a_link
BEFORE INSERT ON grants_link_requests
WHEN NOT EXISTS (SELECT 1 FROM sign_in_links WHERE token_hash = NEW.token_hash)
  OR EXISTS (SELECT 1 FROM grants_link_requests WHERE token_hash = NEW.token_hash)
BEGIN
  SELECT RAISE(ABORT, 'a grants link request needs its link, once');
END;

-- One purpose per link, both ways round.
CREATE TRIGGER IF NOT EXISTS grants_link_requests_one_purpose
BEFORE INSERT ON grants_link_requests
WHEN EXISTS (SELECT 1 FROM sign_in_link_requests WHERE token_hash = NEW.token_hash)
BEGIN
  SELECT RAISE(ABORT, 'a sign-in link has one purpose');
END;

CREATE TRIGGER IF NOT EXISTS sign_in_link_requests_one_purpose
BEFORE INSERT ON sign_in_link_requests
WHEN EXISTS (SELECT 1 FROM grants_link_requests WHERE token_hash = NEW.token_hash)
BEGIN
  SELECT RAISE(ABORT, 'a sign-in link has one purpose');
END;

CREATE TRIGGER IF NOT EXISTS grants_link_requests_fixed
BEFORE UPDATE ON grants_link_requests
BEGIN
  SELECT RAISE(ABORT, 'a grants link request is fixed');
END;

CREATE TRIGGER IF NOT EXISTS grants_link_requests_follow_link
AFTER DELETE ON sign_in_links
BEGIN
  DELETE FROM grants_link_requests WHERE token_hash = OLD.token_hash;
END;

-- A Grants session: only the keyed hash of its id (HMAC under
-- SIGN_IN_LINK_KEY of "grants-session:" + id), its Subject, when it
-- started (seconds) and whether the Owner's TOTP step made it (D-326).
-- Rows never change: the Owner's step replaces a row (delete and insert
-- with the original start), so nothing extends a session. Sign-out deletes.
CREATE TABLE IF NOT EXISTS grants_sessions (
  session_hash TEXT NOT NULL PRIMARY KEY CHECK (length(session_hash) = 64 AND session_hash NOT GLOB '*[^0-9a-f]*'),
  subject_id TEXT NOT NULL CHECK (length(subject_id) = 43 AND subject_id NOT GLOB '*[^A-Za-z0-9_-]*'),
  created_at INTEGER NOT NULL CHECK (created_at >= 0),
  owner_verified INTEGER NOT NULL DEFAULT 0 CHECK (owner_verified IN (0, 1))
) STRICT;

CREATE TRIGGER IF NOT EXISTS grants_sessions_fixed
BEFORE UPDATE ON grants_sessions
BEGIN
  SELECT RAISE(ABORT, 'a grants session is fixed');
END;

-- One end entry per Grant now counts `revoked_by_owner` too (D-326). 0003's
-- index stays (the staging deploy's real-D1 check names it, FU-440); this
-- one covers all three end events, so it is the rule.
CREATE UNIQUE INDEX IF NOT EXISTS audit_log_one_end_v2 ON audit_log (grant_id) WHERE event IN ('revoked', 'revoked_by_owner', 'expired');
