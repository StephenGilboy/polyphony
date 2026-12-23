---
id: FU-640
picked_up_by: "Its own fix PR"
status: "done (fix PR: the nightly gets production's host, and only production's own 401 invalid_token passes)"
---

TON-0005: a live check that a staging token is refused by production's Cadence (audience differs), once production Cadence exists.

FER-0006 wrote the check (`attack.audience`), but it never ran: `live-nightly.yml` didn't pass `POLYPHONY_PRODUCTION_HOST`, and without it the scenario left the production request out and passed, saying nothing. It also passed when production didn't answer, or answered any error. The fix makes the host a need (`production-host`), so a run without it fails, and passes only on Cadence's 401 `invalid_token`.
