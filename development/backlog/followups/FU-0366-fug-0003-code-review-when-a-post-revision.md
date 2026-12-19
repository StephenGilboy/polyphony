---
id: FU-366
picked_up_by: "FUG-0005 PR 3 (done: the core's served_poll_tallies leaves out Votes for a Poll or choice the served revision lacks; motif-fugue test/tally.test.ts FU-366)"
status: "done"
---

FUG-0003 code review: when a Post revision removes a Poll or one of its choices, the leftover `votes` rows make the core refuse the whole Post (`unknown_poll` / `unknown_choice`), so `fugue.read` answers `internal`. Votes for a Poll or choice no longer in the served version must be ignored or removed when the revision is published, with a test.
