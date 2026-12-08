-- Fugue's storage (FUG-0003). Append-only from here: a later story adds a
-- new migration, never an edit to this one (a test pins this file's hash).
-- Every ordinary table is STRICT. Nothing here decides what is published:
-- every row read is checked again in Rust (fugue-core) before it is served.

-- Notes. FUG-0007 writes them; `body` is the Note's JSON text, and Rust
-- checks it against `body_sha256` wherever it is read. Unpublished when
-- `unpublished_at` is set.
CREATE TABLE notes (
  id TEXT PRIMARY KEY,
  body TEXT NOT NULL,
  body_sha256 TEXT NOT NULL,
  published_at INTEGER NOT NULL,
  unpublished_at INTEGER
) STRICT;

-- The Feed log: one row per entry, numbered by `seq`. A Post enters once per
-- feed revision and a Note once (FU-219, FU-226). Featured Responses have no
-- uniqueness here: FUG-0007 adds its own partial index, never one over all
-- kinds, so a Response featured again can re-enter the feed.
CREATE TABLE feed_log (
  seq INTEGER PRIMARY KEY,
  feed_time INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('post', 'note', 'featured')),
  slug TEXT,
  feed_revision INTEGER,
  generation INTEGER,
  item_id TEXT,
  CHECK (
    (kind = 'post' AND slug IS NOT NULL AND feed_revision IS NOT NULL AND generation IS NOT NULL AND item_id IS NULL)
    OR (kind <> 'post' AND item_id IS NOT NULL AND slug IS NULL AND feed_revision IS NULL AND generation IS NULL)
  )
) STRICT;
CREATE UNIQUE INDEX feed_log_post ON feed_log (slug, feed_revision) WHERE kind = 'post';
CREATE UNIQUE INDEX feed_log_note ON feed_log (item_id) WHERE kind = 'note';

-- The generation floor: the highest Post index generation accepted
-- anywhere. Exactly one row; 0 means none yet. A missing row is never read
-- as "no floor": every Tool answers unavailable.
CREATE TABLE index_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  generation INTEGER NOT NULL CHECK (generation >= 0)
) STRICT;
INSERT INTO index_state (id, generation) VALUES (1, 0);

-- Full-text search. `kind` ('post' or 'note'), `key` (slug or Note id) and
-- `version` (the Post version or the Note's body hash it was indexed at)
-- are UNINDEXED: only `text` is searched, and Rust checks every hit's
-- version against the served index or the Note's current row. The FTS
-- table is rebuilt, never restored (FU-363).
CREATE VIRTUAL TABLE search USING fts5(
  kind UNINDEXED,
  key UNINDEXED,
  version UNINDEXED,
  text,
  tokenize = 'unicode61 remove_diacritics 2'
);
-- What the FTS table holds, by key. The primary keys make two concurrent
-- syncs conflict, so the later one's whole batch rolls back.
CREATE TABLE search_posts (
  slug TEXT PRIMARY KEY,
  version TEXT NOT NULL
) STRICT;
CREATE TABLE search_notes (
  id TEXT PRIMARY KEY,
  body_sha256 TEXT NOT NULL
) STRICT;
-- Where the next sync window starts, for Posts and for Notes (NULL: from
-- the beginning). Exactly one row.
CREATE TABLE search_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  post_after TEXT,
  note_after TEXT
) STRICT;
INSERT INTO search_state (id, post_after, note_after) VALUES (1, NULL, NULL);

-- Readers' words (FUG-0005 and FUG-0007 write them; FUG-0003 only reads
-- the tallies and featured rows). Columns as the core's wire types name
-- them.
CREATE TABLE responses (
  id TEXT PRIMARY KEY,
  post TEXT NOT NULL,
  sender_key TEXT NOT NULL,
  ip_key TEXT,
  row TEXT NOT NULL,
  disposition TEXT NOT NULL,
  featured INTEGER NOT NULL DEFAULT 0 CHECK (featured IN (0, 1)),
  arrived INTEGER NOT NULL,
  handled INTEGER
) STRICT;
CREATE INDEX responses_featured ON responses (post, arrived) WHERE featured = 1;

CREATE TABLE reactions (
  post TEXT NOT NULL,
  sender_key TEXT NOT NULL,
  verified INTEGER NOT NULL CHECK (verified IN (0, 1)),
  reaction TEXT NOT NULL,
  at INTEGER NOT NULL,
  PRIMARY KEY (post, sender_key)
) STRICT;

CREATE TABLE votes (
  post TEXT NOT NULL,
  poll TEXT NOT NULL,
  sender_key TEXT NOT NULL,
  verified INTEGER NOT NULL CHECK (verified IN (0, 1)),
  choice TEXT NOT NULL,
  at INTEGER NOT NULL,
  PRIMARY KEY (post, poll, sender_key)
) STRICT;

CREATE TABLE muted_senders (
  sender_key TEXT PRIMARY KEY,
  muted_at INTEGER NOT NULL
) STRICT;

CREATE TABLE drop_counts (
  sender_key TEXT NOT NULL,
  dropped_at INTEGER NOT NULL
) STRICT;
CREATE INDEX drop_counts_sender ON drop_counts (sender_key, dropped_at);

CREATE TABLE duplicate_keys (
  key TEXT PRIMARY KEY,
  stored_at INTEGER NOT NULL
) STRICT;
