-- The Owner's Authenticator enrolments (FER-0012, D-374). Append-only, like
-- 0002 to 0012, and re-runnable.
--
-- A row is a TOTP secret Fermata made for the Owner on the Grants page,
-- sealed with AES-256-GCM under OWNER_TOTP_KEY (base64url ciphertext of 20
-- bytes plus its tag, and its 12-byte IV), with the Owner and the row's id
-- as associated data. It is Pending until a code from it confirms it
-- (confirmed_at, set once), Live while it is the newest confirmed row, and
-- Replaced once a newer one is confirmed (replaced_at, set once). An
-- unconfirmed row simply expires: the shell refuses it after ten minutes.
-- session_ref is the keyed hash of the Grants session that started it (as
-- grants_sessions stores it) and began_with the kind of Owner code that
-- did; both come from the server, never a form. replaces_fp is the SHA-256
-- fingerprint of the deploy secret in force when it was made: a different
-- deploy secret outranks the row (the bootstrap reset). Nothing is deleted.
CREATE TABLE IF NOT EXISTS owner_totp_enrolments (
  enrolment_id TEXT NOT NULL PRIMARY KEY CHECK (length(enrolment_id) = 32 AND enrolment_id NOT GLOB '*[^0-9a-f]*'),
  owner_subject TEXT NOT NULL CHECK (length(owner_subject) = 43 AND owner_subject NOT GLOB '*[^A-Za-z0-9_-]*'),
  session_ref TEXT NOT NULL CHECK (length(session_ref) = 64 AND session_ref NOT GLOB '*[^0-9a-f]*'),
  began_with TEXT NOT NULL CHECK (began_with IN ('totp', 'backup')),
  sealed TEXT NOT NULL CHECK (length(sealed) = 48 AND sealed NOT GLOB '*[^A-Za-z0-9_-]*'),
  iv TEXT NOT NULL CHECK (length(iv) = 16 AND iv NOT GLOB '*[^A-Za-z0-9_-]*'),
  replaces_fp TEXT NOT NULL CHECK (length(replaces_fp) = 64 AND replaces_fp NOT GLOB '*[^0-9a-f]*'),
  created_at INTEGER NOT NULL CHECK (created_at >= 0),
  confirmed_at INTEGER CHECK (confirmed_at IS NULL OR confirmed_at >= created_at),
  replaced_at INTEGER CHECK (replaced_at IS NULL OR (confirmed_at IS NOT NULL AND replaced_at >= confirmed_at))
) STRICT;

CREATE UNIQUE INDEX IF NOT EXISTS owner_totp_enrolments_one_live ON owner_totp_enrolments (owner_subject) WHERE confirmed_at IS NOT NULL AND replaced_at IS NULL;
CREATE INDEX IF NOT EXISTS owner_totp_enrolments_by_owner ON owner_totp_enrolments (owner_subject, created_at);

CREATE TRIGGER IF NOT EXISTS owner_totp_enrolments_born_pending
BEFORE INSERT ON owner_totp_enrolments
WHEN NEW.confirmed_at IS NOT NULL OR NEW.replaced_at IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'an enrolment is born Pending');
END;

CREATE TRIGGER IF NOT EXISTS owner_totp_enrolments_fixed
BEFORE UPDATE ON owner_totp_enrolments
WHEN NEW.enrolment_id IS NOT OLD.enrolment_id
  OR NEW.owner_subject IS NOT OLD.owner_subject
  OR NEW.session_ref IS NOT OLD.session_ref
  OR NEW.began_with IS NOT OLD.began_with
  OR NEW.sealed IS NOT OLD.sealed
  OR NEW.iv IS NOT OLD.iv
  OR NEW.replaces_fp IS NOT OLD.replaces_fp
  OR NEW.created_at IS NOT OLD.created_at
  OR (OLD.confirmed_at IS NOT NULL AND NEW.confirmed_at IS NOT OLD.confirmed_at)
  OR (OLD.replaced_at IS NOT NULL AND NEW.replaced_at IS NOT OLD.replaced_at)
BEGIN
  SELECT RAISE(ABORT, 'an enrolment is fixed; it is confirmed once and replaced once');
END;

CREATE TRIGGER IF NOT EXISTS owner_totp_enrolments_no_delete
BEFORE DELETE ON owner_totp_enrolments
BEGIN
  SELECT RAISE(ABORT, 'an enrolment is never removed');
END;
