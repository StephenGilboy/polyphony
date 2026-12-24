-- What the Owner's reads need (ANT-0006 PR 3). Antiphon has never been
-- deployed, so every table here is empty.

-- What SQL sorts and filters the inbox by: copies of what is in effect
-- (antiphon-core's in_effect), written in the same batch as the record they
-- come from. A new Message is Normal, in the Category its sender chose.
-- `priority` is a rank: 0 Spam, 1 Low, 2 Normal, 3 High, 4 Urgent.
ALTER TABLE messages ADD COLUMN priority INTEGER NOT NULL DEFAULT 2 CHECK (priority BETWEEN 0 AND 4);
ALTER TABLE messages ADD COLUMN shown_category TEXT NOT NULL DEFAULT '';
CREATE INDEX messages_by_priority ON messages (priority, arrived_minute);

-- The Tags in effect, copies too.
CREATE TABLE message_tags (
  reference TEXT NOT NULL REFERENCES messages (reference) ON DELETE CASCADE,
  tag TEXT NOT NULL,
  PRIMARY KEY (reference, tag)
) STRICT;

-- antiphon-core's Stored correction, exactly as answered (PR 4 writes it).
CREATE TABLE corrections (
  reference TEXT PRIMARY KEY REFERENCES messages (reference) ON DELETE CASCADE,
  record TEXT NOT NULL
) STRICT;

-- The Owner's Marks (PR 4 writes them), in place of 0001's table. A Mark
-- outlives the Message it was set through, so `reference` isn't a foreign
-- key: it is how the Owner names a sender whose SubjectId is never shown.
DROP TABLE senders;
CREATE TABLE senders (
  subject TEXT PRIMARY KEY,
  mark TEXT NOT NULL CHECK (mark IN ('known', 'blocked')),
  reference TEXT NOT NULL UNIQUE,
  marked_minute INTEGER NOT NULL
) STRICT;
CREATE INDEX senders_by_minute ON senders (marked_minute);

-- One row per new send from a Blocked sender (PR 5 writes them, D-444): no
-- text, name or Reply contact. ANT-0007's purge empties `duplicate_key`.
CREATE TABLE blocked_sends (
  reference TEXT PRIMARY KEY,
  sender_key TEXT NOT NULL,
  duplicate_key TEXT,
  arrived_minute INTEGER NOT NULL
) STRICT;
CREATE INDEX blocked_sends_by_sender ON blocked_sends (sender_key, arrived_minute);
CREATE INDEX blocked_sends_by_duplicate ON blocked_sends (duplicate_key, arrived_minute);
