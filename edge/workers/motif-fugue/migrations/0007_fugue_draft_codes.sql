-- The draft codes (FUG-0019, D-463). Append-only, as 0001 to 0006. A code is
-- four random digits that a stored draft gets each time its text changes, so
-- the Owner can tell which draft a page showed and a question is about.

-- `code` counts only while `code_version` is the draft's own version
-- (`body_sha256`): code from before this migration replaces a draft's text
-- and leaves both columns as they were.
ALTER TABLE post_drafts ADD COLUMN code TEXT;
ALTER TABLE post_drafts ADD COLUMN code_version TEXT;
ALTER TABLE page_drafts ADD COLUMN code TEXT;
ALTER TABLE page_drafts ADD COLUMN code_version TEXT;

-- Every code that a draft has, or had in the last two days, for Posts and
-- Pages alike: the primary key keeps two drafts from sharing one.
-- `free_after` (Unix seconds) is NULL while a draft has the code.
CREATE TABLE draft_codes (
  code TEXT PRIMARY KEY,
  free_after INTEGER
) STRICT;
