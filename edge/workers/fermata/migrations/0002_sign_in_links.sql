-- Sign-in link records (FER-0002, FU-441, D-240, D-245). Append-only from
-- here: FER-0003 adds its columns in a later migration, never an edit to
-- this one (a test pins this file's hash). STRICT, and `token_hash` NOT
-- NULL as well: a NULL key would pass the CHECK.
--
-- `token_hash` is the token's keyed HMAC-SHA-256 as 64 lower-case hex
-- characters; a raw base64url token stored by mistake is refused. The
-- record holds its creation time, never an expiry (D-240 derives it).
-- `used_at` is set once, by the single guarded consume.
CREATE TABLE IF NOT EXISTS sign_in_links (
  token_hash TEXT NOT NULL PRIMARY KEY CHECK (length(token_hash) = 64 AND token_hash NOT GLOB '*[^0-9a-f]*'),
  email TEXT NOT NULL CHECK (length(email) BETWEEN 1 AND 254),
  created_at INTEGER NOT NULL,
  used_at INTEGER
) STRICT;

-- D-34's "no new link while one is unused" is one indexed read.
CREATE INDEX IF NOT EXISTS sign_in_links_email_created ON sign_in_links (email, created_at);

-- A used mark is never set back, moved or set twice.
CREATE TRIGGER IF NOT EXISTS sign_in_links_used_once
BEFORE UPDATE ON sign_in_links
WHEN OLD.used_at IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'a sign-in link is used once');
END;

-- A record's hash, email and creation time never change.
CREATE TRIGGER IF NOT EXISTS sign_in_links_hash_fixed
BEFORE UPDATE OF token_hash, email, created_at ON sign_in_links
BEGIN
  SELECT RAISE(ABORT, 'a sign-in link record is fixed');
END;

-- A hash is stored once. INSERT OR REPLACE (and REPLACE INTO) delete the old
-- row and insert a fresh one, so the UPDATE triggers above never fire and a
-- used link would come back unused; an insert onto an existing hash is
-- refused before it happens, whatever `recursive_triggers` says. A link
-- that has been deleted (retention, Forget me) is gone, and its hash then
-- inserts as a new record: deletes are the retention job's.
CREATE TRIGGER IF NOT EXISTS sign_in_links_issued_once
BEFORE INSERT ON sign_in_links
WHEN EXISTS (SELECT 1 FROM sign_in_links WHERE token_hash = NEW.token_hash)
BEGIN
  SELECT RAISE(ABORT, 'a sign-in link is issued once');
END;
