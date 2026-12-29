-- What the Owner is mailed about when the public blog changes (FER-0027,
-- D-467). Append-only, like 0002 to 0017, and re-runnable.
--
-- A row is one Owner notice: a call that can change the public blog, stored
-- before it is made. It holds an id Cadence drew, the Grant, the Tool, the
-- slug if it had a slug's shape, when it was opened, when Cadence said it
-- changed something (NULL until then) and whether the home page moved. It
-- goes when Cadence says that nothing changed, or when a mail has told it,
-- and has no other end. The Tools with words for them are Fermata's code's
-- list, not this table's, so a later one needs no new table.
CREATE TABLE IF NOT EXISTS owner_notices (
  id TEXT NOT NULL PRIMARY KEY CHECK (length(id) = 32 AND id NOT GLOB '*[^0-9a-f]*'),
  grant_id TEXT NOT NULL CHECK (length(grant_id) BETWEEN 1 AND 64 AND grant_id NOT GLOB '*[^A-Za-z0-9_-]*'),
  tool TEXT NOT NULL CHECK (length(tool) BETWEEN 1 AND 64 AND tool NOT GLOB '*[^a-z_.]*'),
  slug TEXT CHECK (length(slug) BETWEEN 1 AND 64 AND slug NOT GLOB '*[^a-z0-9-]*'),
  opened_at INTEGER NOT NULL CHECK (opened_at >= 0),
  changed_at INTEGER CHECK (changed_at >= 0),
  home_moved INTEGER NOT NULL DEFAULT 0 CHECK (home_moved IN (0, 1))
) STRICT;

-- One row at most: when a run claimed the sending, and when a mail last went.
-- It has none on the first day and after a restore.
CREATE TABLE IF NOT EXISTS owner_notice_mail (
  id INTEGER NOT NULL PRIMARY KEY CHECK (id = 1),
  claimed_at INTEGER CHECK (claimed_at >= 0),
  sent_at INTEGER CHECK (sent_at >= 0)
) STRICT;
