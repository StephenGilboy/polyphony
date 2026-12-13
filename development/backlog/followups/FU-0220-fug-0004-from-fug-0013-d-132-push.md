---
id: FU-220
picked_up_by: "FUG-0004"
status: "open"
---

FUG-0004, from FUG-0013 (D-132): push to feed per revision (default `feed.push_edits_default`), index entries from `index_entry` with `PostIndex::previous`, `generation` from `next_index_generation`, `unpublished` records never dropped (acceptance 5 amended). One writer: a CI concurrency group and a conditional write (store only if the stored generation is unchanged); promotion takes the next generation after production's own last index; read the last index from storage, and refuse to sign generation 1 when storage or the feed log already holds an index.
