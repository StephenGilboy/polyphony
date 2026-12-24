-- What the Owner's writes need (ANT-0006 PR 4). Antiphon has never been
-- deployed, so every table here is empty.

-- When the Owner last made a Message handled, kept when it is taken back,
-- and since when its Priority in effect has been Spam (null when it isn't):
-- ANT-0007 counts how long it is kept from these (D-448).
ALTER TABLE messages ADD COLUMN handled_minute INTEGER;
ALTER TABLE messages ADD COLUMN spam_minute INTEGER;

-- One row per value the Owner changed on a Message: what it was, what it is
-- and through which Grant. The values come from closed sets and the Owner's
-- own Vocabulary (Tags as a JSON list), never from what a sender typed.
-- Deleted with the Message.
CREATE TABLE changes (
  id INTEGER PRIMARY KEY,
  reference TEXT NOT NULL REFERENCES messages (reference) ON DELETE CASCADE,
  tool TEXT NOT NULL,
  field TEXT NOT NULL CHECK (field IN ('priority', 'category', 'tags', 'state')),
  previous TEXT NOT NULL,
  next TEXT NOT NULL,
  minute INTEGER NOT NULL,
  grant_id TEXT NOT NULL
) STRICT;
CREATE INDEX changes_by_reference ON changes (reference);

-- One row per change of a Mark. It hangs off no Message, so a Mark can be
-- changed after its Message is gone. ANT-0007 deletes a row after a year,
-- and at Forget me.
CREATE TABLE mark_changes (
  id INTEGER PRIMARY KEY,
  sender_key TEXT NOT NULL,
  previous TEXT NOT NULL CHECK (previous IN ('none', 'known', 'blocked')),
  next TEXT NOT NULL CHECK (next IN ('none', 'known', 'blocked')),
  minute INTEGER NOT NULL,
  grant_id TEXT NOT NULL
) STRICT;
CREATE INDEX mark_changes_by_sender ON mark_changes (sender_key);

-- Whether a sender has a handled Message (AntiphonStore.senderFacts).
CREATE INDEX messages_handled ON messages (sender_key) WHERE state = 'handled';
