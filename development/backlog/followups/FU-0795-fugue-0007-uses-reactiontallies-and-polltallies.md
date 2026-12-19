---
id: FU-795
picked_up_by: "FUG-0007"
status: "open"
---

Keep `reactionTallies` and `pollTallies` for the Owner's Tools (FUG-0005 code review round 1 (PR 4), note 3). Since FUG-0005 PR 3, `fugue.react` and `fugue.vote` answer through `reactionAnswer` / `pollAnswer` (in the public frame), so no Worker code calls `@polyphony/fugue`'s `reactionTallies` or `pollTallies`. They are kept for FUG-0007's Owner Tools, which read tallies without the public frame. FUG-0007's survey should use them (or remove them, with the entry points and their tests, if it doesn't), so they aren't dropped as dead code before then.
