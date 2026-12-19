-- Readers' Responses, Reactions and Votes (FUG-0005). Append-only, as 0001
-- and 0002. Nothing here decides anything: every Response is checked by
-- fugue-core, and every limit is the core's, counted from the Send log.

-- The Send log: one row per send a sender made (a Response, Reaction or
-- Vote), kept only as long as the longest limit window (FUG-0009 purges
-- it, and forgets a Subject's rows). The limits count these rows; a refused
-- send's row is deleted again (PR 2).
CREATE TABLE sends (
  kind TEXT NOT NULL CHECK (kind IN ('response', 'reaction', 'vote')),
  sender_key TEXT NOT NULL,
  post TEXT NOT NULL,
  at INTEGER NOT NULL
) STRICT;
CREATE INDEX sends_sender ON sends (sender_key, at);
CREATE INDEX sends_sender_post ON sends (sender_key, post, at);
CREATE INDEX sends_kind ON sends (kind, at);

-- When a Response's moderation job went on the Queue (null: not yet), and
-- the duplicate key it was stored under, so withdrawing it or undoing a
-- failed Queue send deletes the right `duplicate_keys` row.
ALTER TABLE responses ADD COLUMN queued_at INTEGER;
ALTER TABLE responses ADD COLUMN duplicate_key TEXT;
