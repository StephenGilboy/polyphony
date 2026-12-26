---
id: FU-975
picked_up_by: "REP-0004, REP-0022, REP-0006, REP-0008, REP-0011"
status: "open"
---

The Agent Grant, its caps and Invites aren't built, so B23 and B24 in `development/threat-proofs.toml` have `unproven` entries. When they land, name the tests that prove: an Agent Grant never holds `repertoire:curate`, an agent's Sketches and Proposals are capped, an Invite works once and expires, and a removed member stops reading on the next call. The harness that gives a reader the canary Lessons (REP-0006 PR 2) has an entry, but its readers are scripted. When PR 3 gives them to a real model, name what shows that a live run does so and how it came out.
