-- The Owner's Pages (FUG-0014 PR 2b, D-383, D-393). Append-only, as 0001
-- to 0004. As for Posts, nothing here decides what is published: a Page
-- draft is checked again in Rust (fugue-core) every time it is read, and
-- only bytes the core checks again, and that hash to the version the Owner
-- named, are signed into the Page index (R2 `pages/index/current`).

-- One Page draft per slug: the canonical Page document the core printed,
-- its SHA-256 (the version the Owner names to publish it) and when it was
-- stored (Unix seconds).
CREATE TABLE page_drafts (
  slug TEXT PRIMARY KEY,
  body TEXT NOT NULL,
  body_sha256 TEXT NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;

-- When each stored Page version was listed, by which Page index generation.
-- Unsigned history (D-232), written from the first publish so the versions,
-- restore and withdraw Tools (FU-849) need no migration. No index: the
-- primary key covers every lookup by slug.
CREATE TABLE page_history (
  slug TEXT NOT NULL,
  version TEXT NOT NULL,
  published_at INTEGER NOT NULL,
  generation INTEGER NOT NULL,
  PRIMARY KEY (slug, version, generation)
) STRICT;

-- The Page index's floor: the highest Page index generation accepted
-- anywhere, kept apart from the Post index's (`index_state`). 0 until the
-- first Page index is swapped in.
CREATE TABLE page_index_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  generation INTEGER NOT NULL CHECK (generation >= 0)
) STRICT;
INSERT INTO page_index_state (id, generation) VALUES (1, 0);
