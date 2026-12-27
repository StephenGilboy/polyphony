-- 0008: draft links (FUG-0019, D-463). Append-only, as 0001 to 0007. A link
-- opens one stored draft for the Owner to read, for a day.

-- The link's secret is kept only as its SHA-256. The row names the draft by
-- its version and the draft code it had, both from one read: once either
-- isn't the stored draft's any more, the link shows nothing, also when the
-- same text is stored again later. `ends` is Unix seconds.
CREATE TABLE draft_links (
  secret_sha256 TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('post', 'page')),
  slug TEXT NOT NULL,
  version TEXT NOT NULL,
  code TEXT NOT NULL,
  ends INTEGER NOT NULL
) STRICT;

CREATE INDEX draft_links_code ON draft_links (code);
CREATE INDEX draft_links_ends ON draft_links (ends);
