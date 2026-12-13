---
id: FU-215
picked_up_by: "FUG-0007, FUG-0008, FUG-0010"
status: "open: FUG-0002's part done (`textMarkdown` and `noteMarkdown` in `@polyphony/fugue` print with the core's `to_subset_markdown`; `textMarkdown` provisional, FU-352)"
---

Markdown twins (FUG-0008, FUG-0010) print Posts with `fugue-core`'s `to_subset_markdown` through FUG-0002, not a TS printer; FUG-0007 owns Note ids (`check_note` reads `{published, blocks}` only).
