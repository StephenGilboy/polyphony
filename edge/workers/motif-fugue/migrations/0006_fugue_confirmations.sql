-- The Confirmation questions the Owner was asked (FUG-0018, D-462).
-- Append-only, as 0001 to 0005. A row binds one question to who asked, the
-- Tool, its arguments and what they were shown; a yes claims it once.

-- One open question for each Subject, Grant, Tool and slug: a new one takes
-- the older one's place. The handle (the form's requestState) is kept only
-- as its SHA-256, and the words asked only as theirs. `args` is the call's
-- checked arguments as JSON, `generation` the index generation that was
-- read (0 for none), `expires` Unix seconds.
CREATE TABLE confirmations (
  subject TEXT NOT NULL,
  grant_id TEXT NOT NULL,
  tool TEXT NOT NULL,
  slug TEXT NOT NULL,
  handle_sha256 TEXT NOT NULL UNIQUE,
  args TEXT NOT NULL,
  question_sha256 TEXT NOT NULL,
  generation INTEGER NOT NULL CHECK (generation >= 0),
  expires INTEGER NOT NULL,
  used INTEGER NOT NULL DEFAULT 0 CHECK (used IN (0, 1)),
  PRIMARY KEY (subject, grant_id, tool, slug)
) STRICT;

CREATE INDEX confirmations_expires ON confirmations (expires);
