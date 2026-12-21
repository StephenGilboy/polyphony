---
id: FU-821
picked_up_by: "A later story"
status: "open"
---

FUG-0011 PR 4 (2026-12-20): Cadence passes on only two Motif error codes as their own fixed text (`invalid_arguments`, `not_found`; `edge/workers/cadence/src/domain/result.ts` `ERROR_TEXT`); every other code becomes `The tool failed.` (CAD-0002 security 4: a Motif's own message never reaches the client). So while Fugue's readers' Tools are closed in production (D-389), a reader calling `fugue.respond`, `fugue.react`, `fugue.vote`, `fugue.my_responses` or `fugue.withdraw` sees `The tool failed.` instead of Fugue's closed text ("Responses aren't open on this blog yet."), and a client can't tell "closed" from "broken"; only the log says `tools-call:motif:unavailable`. Fix in Cadence, keeping the rule that no Motif text passes: give each error code a Motif may answer its own fixed Cadence text (at least `unavailable` and `refused`, the codes Fugue answers beyond the two), with a test per code and one that a Motif's message still never reaches the client. Then update the production smoke expectation in `development/runbooks/deploy.md` ("Fugue's release") and the staging live check `fugue.responses`, which treats `The tool failed.` as closed. Not a release blocker for FUG-0011 (Stephen's own check expects the generic text); worth landing before FUG-0015 opens Responses, so a limit refusal reads as one.
