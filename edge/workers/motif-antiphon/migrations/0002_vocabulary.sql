-- The Vocabulary's versions (ANT-0006 PR 2). Antiphon has never been
-- deployed, so the one-row table 0001 made is empty everywhere and goes.
DROP TABLE vocabulary;

-- Every Vocabulary the Owner set, exactly as antiphon-core accepted it. The
-- highest revision is the current one; none: "not taking Messages yet"
-- (D-104). `grant_id` says which client set it. None is ever changed.
CREATE TABLE vocabulary_versions (
  revision INTEGER PRIMARY KEY CHECK (revision >= 1),
  body TEXT NOT NULL,
  set_minute INTEGER NOT NULL,
  grant_id TEXT NOT NULL
) STRICT;

-- The first Vocabulary that has a Category's form at this form revision: it
-- holds the labels of an old Message's Answers.
CREATE TABLE vocabulary_forms (
  category TEXT NOT NULL,
  form_revision TEXT NOT NULL,
  revision INTEGER NOT NULL REFERENCES vocabulary_versions (revision),
  PRIMARY KEY (category, form_revision)
) STRICT;
CREATE INDEX vocabulary_forms_by_revision ON vocabulary_forms (revision);

-- The guard an Owner's write starts with. In D1 an UPDATE matching no row
-- succeeds, so a guard has to fail the batch: `INSERT INTO write_guard (ok)
-- SELECT <condition>`, whose 0 breaks this CHECK and rolls everything back.
-- Every batch ends with `DELETE FROM write_guard`.
CREATE TABLE write_guard (
  ok INTEGER NOT NULL CONSTRAINT antiphon_changed CHECK (ok = 1)
) STRICT;
