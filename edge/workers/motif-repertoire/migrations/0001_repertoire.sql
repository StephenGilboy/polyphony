-- Repertoire's Library tables (REP-0003). Append-only from here: a later
-- story adds a new migration, never an edit to this one (a test pins this
-- file's hash). Every ordinary table is STRICT. Nothing here decides what a
-- caller may see: `record` is the stored Record exactly as repertoire-core
-- answered it, and every row read is checked again in Rust before it is
-- served. Every other column is written only from the core's index_row
-- (storeRecord), never by TypeScript, and no Proposal or Sketch has a
-- table here (REP-0004), so nothing unpublished can be read by construction.

-- One row per Lesson: published, or the tombstone that replaced it.
CREATE TABLE lessons (
  id TEXT PRIMARY KEY,
  record TEXT NOT NULL,
  audience TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('published', 'withdrawn'))
) STRICT;

CREATE INDEX lessons_audience ON lessons (audience);

-- Supersede links: `from_id` supersedes `to_id`. `from_audience` is the
-- linker's Audience word, so an incoming-link load is filtered by Audience
-- in SQL and a hidden linker never takes a slot under the cap.
CREATE TABLE links (
  from_id TEXT NOT NULL,
  to_id TEXT NOT NULL,
  from_audience TEXT NOT NULL,
  PRIMARY KEY (from_id, to_id)
) STRICT;

CREATE INDEX links_to ON links (to_id, from_audience, from_id);

-- A published Lesson's Theme words (search filters by them before LIMIT).
CREATE TABLE lesson_themes (
  id TEXT NOT NULL,
  theme TEXT NOT NULL,
  PRIMARY KEY (id, theme)
) STRICT;

CREATE INDEX lesson_themes_theme ON lesson_themes (theme, id);

-- Full text: every published Lesson in lesson_search, and only the public
-- ones in lesson_search_public, so a public search is ranked from public
-- rows alone (bm25 reads whole-table statistics). Each row's rowid is its
-- Lesson's `lessons` rowid. A tombstone is in neither.
CREATE VIRTUAL TABLE lesson_search USING fts5 (id UNINDEXED, text, tokenize = 'unicode61 remove_diacritics 2');

CREATE VIRTUAL TABLE lesson_search_public USING fts5 (id UNINDEXED, text, tokenize = 'unicode61 remove_diacritics 2');
