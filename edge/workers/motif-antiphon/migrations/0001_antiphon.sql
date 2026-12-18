-- Antiphon's tables (ANT-0003). Every Message row is keyed by its sender's
-- key (a verified SubjectId; a chat session arrives with FU-764). No column
-- holds a name or a reply contact outside `stored`, the Stored Message text
-- exactly as antiphon-core answered it (ANT-0002). Every statement that
-- reads or writes these is parameterised.

-- The Owner's Vocabulary: one current row (ANT-0006 writes it). No row:
-- "not taking Messages yet" (D-104).
CREATE TABLE vocabulary (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  body TEXT NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;

CREATE TABLE messages (
  reference TEXT PRIMARY KEY,
  sender_key TEXT NOT NULL,
  stored TEXT NOT NULL,
  hash TEXT NOT NULL,
  duplicate_key TEXT NOT NULL,
  category TEXT NOT NULL,
  form_revision INTEGER NOT NULL,
  state TEXT NOT NULL DEFAULT 'received' CHECK (state IN ('received', 'read', 'handled')),
  arrived_minute INTEGER NOT NULL,
  count INTEGER NOT NULL DEFAULT 1 CHECK (count >= 1),
  -- Set after TRIAGE.send succeeds; null means never queued (ANT-0004's sweep).
  queued_at INTEGER
) STRICT;
CREATE INDEX messages_by_sender ON messages (sender_key, arrived_minute);
CREATE INDEX messages_by_duplicate ON messages (duplicate_key, arrived_minute);
CREATE INDEX messages_never_queued ON messages (arrived_minute) WHERE queued_at IS NULL;

-- ANT-0002's Stored triage record, exactly as answered (ANT-0004 writes it).
CREATE TABLE triage (
  reference TEXT PRIMARY KEY REFERENCES messages (reference) ON DELETE CASCADE,
  record TEXT NOT NULL
) STRICT;

-- One row per Message the Owner was told about (ANT-0005).
CREATE TABLE notifications (
  reference TEXT PRIMARY KEY REFERENCES messages (reference) ON DELETE CASCADE,
  plan TEXT NOT NULL,
  sent_at INTEGER
) STRICT;

-- Senders the Owner marked (ANT-0006): Known or Blocked, by SubjectId.
CREATE TABLE senders (
  subject TEXT PRIMARY KEY,
  standing TEXT NOT NULL CHECK (standing IN ('known', 'blocked'))
) STRICT;

-- Exact send counts per key and window (a Subject's hour and day, the
-- global day), checked inside the send's own batch (ANT-0003 PR 3).
CREATE TABLE counts (
  key TEXT NOT NULL,
  window_start INTEGER NOT NULL,
  n INTEGER NOT NULL CHECK (n >= 0),
  PRIMARY KEY (key, window_start)
) STRICT;

-- Aborts a send's batch when a limit is reached: any insert fails its named
-- CHECK, so the whole batch rolls back (ANT-0003 PR 3).
CREATE TABLE limit_guard (
  reached INTEGER CONSTRAINT antiphon_limit_reached CHECK (reached IS NULL)
) STRICT;
