-- The Owner's backup codes (FER-0008, D-36). Append-only, like 0002 to
-- 0007, and re-runnable.
--
-- A backup set: ten codes Fermata made at once. One live set per Owner; a
-- new set replaces it (replaced_at set once). A code is stored only as its
-- keyed hash (HMAC-SHA-256 under OWNER_BACKUP_PEPPER, 64 lower-case hex)
-- and is spent once: spent_at and the spending guess's id are set together
-- and never again. Nothing is deleted.
CREATE TABLE IF NOT EXISTS owner_backup_sets (
  set_id TEXT NOT NULL PRIMARY KEY CHECK (length(set_id) = 32 AND set_id NOT GLOB '*[^0-9a-f]*'),
  owner_subject TEXT NOT NULL CHECK (length(owner_subject) = 43 AND owner_subject NOT GLOB '*[^A-Za-z0-9_-]*'),
  created_at INTEGER NOT NULL CHECK (created_at >= 0),
  replaced_at INTEGER CHECK (replaced_at IS NULL OR replaced_at >= created_at)
) STRICT;

CREATE UNIQUE INDEX IF NOT EXISTS owner_backup_sets_one_live ON owner_backup_sets (owner_subject) WHERE replaced_at IS NULL;

CREATE TRIGGER IF NOT EXISTS owner_backup_sets_fixed
BEFORE UPDATE ON owner_backup_sets
WHEN OLD.replaced_at IS NOT NULL
  OR NEW.replaced_at IS NULL
  OR NEW.set_id IS NOT OLD.set_id
  OR NEW.owner_subject IS NOT OLD.owner_subject
  OR NEW.created_at IS NOT OLD.created_at
BEGIN
  SELECT RAISE(ABORT, 'a backup set is fixed and is replaced once');
END;

CREATE TRIGGER IF NOT EXISTS owner_backup_sets_no_delete
BEFORE DELETE ON owner_backup_sets
BEGIN
  SELECT RAISE(ABORT, 'a backup set is never removed');
END;

CREATE TABLE IF NOT EXISTS owner_backup_codes (
  code_hash TEXT NOT NULL PRIMARY KEY CHECK (length(code_hash) = 64 AND code_hash NOT GLOB '*[^0-9a-f]*'),
  set_id TEXT NOT NULL CHECK (length(set_id) = 32 AND set_id NOT GLOB '*[^0-9a-f]*'),
  spent_at INTEGER CHECK (spent_at IS NULL OR spent_at >= 0),
  spent_by TEXT CHECK (spent_by IS NULL OR (length(spent_by) = 32 AND spent_by NOT GLOB '*[^0-9a-f]*')),
  CHECK ((spent_at IS NULL) = (spent_by IS NULL))
) STRICT;

CREATE INDEX IF NOT EXISTS owner_backup_codes_by_set ON owner_backup_codes (set_id);
CREATE UNIQUE INDEX IF NOT EXISTS owner_backup_codes_spent_by ON owner_backup_codes (spent_by) WHERE spent_by IS NOT NULL;

CREATE TRIGGER IF NOT EXISTS owner_backup_codes_fixed
BEFORE UPDATE ON owner_backup_codes
WHEN OLD.spent_at IS NOT NULL
  OR NEW.spent_at IS NULL
  OR NEW.code_hash IS NOT OLD.code_hash
  OR NEW.set_id IS NOT OLD.set_id
BEGIN
  SELECT RAISE(ABORT, 'a backup code is fixed and is spent once');
END;

CREATE TRIGGER IF NOT EXISTS owner_backup_codes_no_delete
BEFORE DELETE ON owner_backup_codes
BEGIN
  SELECT RAISE(ABORT, 'a backup code is never removed');
END;

-- A code is spent only from a live set: a replaced set's codes no longer work.
CREATE TRIGGER IF NOT EXISTS owner_backup_codes_spend_live
BEFORE UPDATE ON owner_backup_codes
WHEN NOT EXISTS (SELECT 1 FROM owner_backup_sets WHERE set_id = OLD.set_id AND replaced_at IS NULL)
BEGIN
  SELECT RAISE(ABORT, 'only a live set''s codes are spent');
END;

-- Codes join only a live set, and only while it has fewer than ten.
CREATE TRIGGER IF NOT EXISTS owner_backup_codes_join_live
BEFORE INSERT ON owner_backup_codes
WHEN NEW.spent_at IS NOT NULL
  OR NOT EXISTS (SELECT 1 FROM owner_backup_sets WHERE set_id = NEW.set_id AND replaced_at IS NULL)
  OR (SELECT count(*) FROM owner_backup_codes WHERE set_id = NEW.set_id) >= 10
BEGIN
  SELECT RAISE(ABORT, 'codes join a live set, unspent, ten at most');
END;
