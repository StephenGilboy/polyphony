-- What a Sign-in link belongs to (FER-0003 PR 2, D-266). Append-only, like
-- 0002. A table of its own beside `sign_in_links`, not new columns, so the
-- migration stays re-runnable (SQLite has no ADD COLUMN IF NOT EXISTS).
--
-- `auth_query` is the validated authorize query the link resumes, at most
-- 4,096 characters of a query string's own characters. `browser_hash` is
-- the asking browser's cookie as its keyed HMAC-SHA-256, 64 lower-case hex
-- characters. A request is written with its link, never changed, and goes
-- when its link goes. A link with no request matches no browser.
CREATE TABLE IF NOT EXISTS sign_in_link_requests (
  token_hash TEXT NOT NULL PRIMARY KEY CHECK (length(token_hash) = 64 AND token_hash NOT GLOB '*[^0-9a-f]*'),
  auth_query TEXT NOT NULL CHECK (length(auth_query) BETWEEN 1 AND 4096 AND auth_query NOT GLOB '*[^A-Za-z0-9_.~%&=+-]*'),
  browser_hash TEXT NOT NULL CHECK (length(browser_hash) = 64 AND browser_hash NOT GLOB '*[^0-9a-f]*')
) STRICT;

-- A request belongs to a link that exists and has none yet.
CREATE TRIGGER IF NOT EXISTS sign_in_link_requests_for_a_link
BEFORE INSERT ON sign_in_link_requests
WHEN NOT EXISTS (SELECT 1 FROM sign_in_links WHERE token_hash = NEW.token_hash)
  OR EXISTS (SELECT 1 FROM sign_in_link_requests WHERE token_hash = NEW.token_hash)
BEGIN
  SELECT RAISE(ABORT, 'a sign-in link request needs its link, once');
END;

-- A request never changes.
CREATE TRIGGER IF NOT EXISTS sign_in_link_requests_fixed
BEFORE UPDATE ON sign_in_link_requests
BEGIN
  SELECT RAISE(ABORT, 'a sign-in link request is fixed');
END;

-- It goes with its link (retention, Forget me).
CREATE TRIGGER IF NOT EXISTS sign_in_link_requests_follow_link
AFTER DELETE ON sign_in_links
BEGIN
  DELETE FROM sign_in_link_requests WHERE token_hash = OLD.token_hash;
END;
