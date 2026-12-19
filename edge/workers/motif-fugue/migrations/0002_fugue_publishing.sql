-- The Owner's publishing (FUG-0004). Append-only, as 0001: a later story
-- adds a new migration. Nothing here decides what is published: a draft is
-- checked again in Rust (fugue-core) every time it is read, and only bytes
-- the core checks again, and that hash to the version the Owner named, are
-- ever signed.

-- One draft per slug: the canonical Post document the core printed, its
-- SHA-256 (the version the Owner names to publish it) and when it was
-- stored (Unix seconds).
CREATE TABLE post_drafts (
  slug TEXT PRIMARY KEY,
  body TEXT NOT NULL,
  body_sha256 TEXT NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;

-- When each stored version was listed, by which index generation (PR 3).
-- Unsigned history, said so wherever it is shown (D-232): which version is
-- listed now always comes from the verified index.
CREATE TABLE post_history (
  slug TEXT NOT NULL,
  version TEXT NOT NULL,
  published_at INTEGER NOT NULL,
  generation INTEGER NOT NULL,
  PRIMARY KEY (slug, version, generation)
) STRICT;
