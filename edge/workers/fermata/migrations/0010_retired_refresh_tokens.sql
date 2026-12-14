-- Retired refresh tokens (FU-725, D-357): the SHA-256 of each refresh token
-- a rotation took out of use for good, with its Grant, so a later
-- presentation of it is known as reuse and ends the Grant (RFC 9700
-- 4.14.2). The library keeps a Grant's current and previous refresh token;
-- a token leaves both only here. Hashes only, never a token. Re-runnable.
--
-- No triggers: a row is only ever inserted (INSERT OR IGNORE), and a lost
-- or changed row loses one reuse detection, never lets a token in: the
-- library still refuses a token that is neither current nor previous.
CREATE TABLE IF NOT EXISTS retired_refresh_tokens (
  token_hash TEXT NOT NULL PRIMARY KEY CHECK (length(token_hash) = 64 AND token_hash NOT GLOB '*[^0-9a-f]*'),
  grant_id TEXT NOT NULL CHECK (length(grant_id) BETWEEN 1 AND 64),
  retired_at INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;
