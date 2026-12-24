-- The Owner's alert about a jump in Sign-in mail. Append-only, like 0002
-- to 0013, and re-runnable.
--
-- One row, the newest jump: when it was counted, how many Sign-in links
-- and how many different addresses, whether its mail went out and when a
-- run last tried to send it. Counts only, never an address. The next jump
-- replaces it once its mail is a day old; one whose mail hasn't gone out
-- stays until it has.
CREATE TABLE IF NOT EXISTS sign_in_volume_alert (
  id INTEGER NOT NULL PRIMARY KEY CHECK (id = 1),
  counted_at INTEGER NOT NULL CHECK (counted_at >= 0),
  links INTEGER NOT NULL CHECK (links >= 1),
  addresses INTEGER NOT NULL CHECK (addresses BETWEEN 1 AND links),
  claimed_at INTEGER CHECK (claimed_at IS NULL OR claimed_at >= 0),
  sent_at INTEGER CHECK (sent_at IS NULL OR sent_at >= 0)
) STRICT;
