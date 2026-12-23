---
id: FU-906
picked_up_by: ""
status: "open"
---

Staging has no published Post and no home Page, so every nightly passes `fugue.responses` and `fugue.page` on Fugue's not-found answers: a Response sent, listed and withdrawn, a Reaction, a Vote and a Page read at home have never been checked there. Since FU-640 both say so as a WARNING. Give staging a seeded Post (with a Poll) and a home Page through Fugue's own Owner Tools or a deploy step like Repertoire's seed (`development/live/repertoire/staging-seed/`), then make both scenarios, and `tonic.profile-version` with no Profile, fail instead of warn.
