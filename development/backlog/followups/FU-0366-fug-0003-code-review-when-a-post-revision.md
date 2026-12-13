---
id: FU-366
picked_up_by: "FUG-0005 (or FUG-0004, whichever handles revisions first)"
status: "open"
---

FUG-0003 code review: when a Post revision removes a Poll or one of its choices, the leftover `votes` rows make the core refuse the whole Post (`unknown_poll` / `unknown_choice`), so `fugue.read` answers `internal`. Votes for a Poll or choice no longer in the served version must be ignored or removed when the revision is published, with a test.
