---
id: REP-0005
context: Library
epic: REP
title: The Owner's curation - Proposals list and view, Approval of the exact text, decline, Withdrawal and import
type: edge
wave: null   # after REP-0004, CTR-0008 and MUI-0001
branch: story/REP-0005-owner-curation
model_tier: top
paths:
  - edge/workers/motif-repertoire/**
depends_on: [REP-0004, CTR-0005, CTR-0008, MUI-0001]
decisions: [D-34, D-63, D-92, D-96, D-112, D-344, D-345, D-346, D-347, D-349, D-352]
blocked_by_oq: []
acceptance:
  - "repertoire.proposals lists open Proposals by reference with Themes, Basis, Source label, client name, net warnings and the ids of likely duplicates, never the title or any proposed text"
  - "repertoire.proposal returns one Proposal in full, app-only where the host supports MCP Apps, with net warnings first and a flag when it touches a security control"
  - "Given up to ten Proposal references, when repertoire.approve is called, then the Owner is asked through elicitation to confirm the exact text of each, and only confirmed ones are published with new Lesson ids and the text hash recorded"
  - "Given a client without elicitation, when repertoire.approve is called, then it is refused and nothing is published"
  - "Given an approved Proposal with Supersede links, when published, then the earlier Lessons show the pointer from the next call"
  - "repertoire.decline closes a Proposal with one of not_a_lesson, duplicate, not_shareable, wrong, not_now; repertoire.withdraw turns a Lesson into a tombstone (D-344)"
  - "Given a Proposal flagged as touching a security control, when approved, then the confirmation form carries a separate security tick and any attached review note, and without the tick it is not published"
  - "approve, decline, withdraw and import are written to the Audit log"
  - "The app-only Proposal view meets D-120 to D-124 like every other view"
  - "Given an Approval, when confirmed, then the confirmation shows the Audience the Owner chose, and a Proposal's suggested Audience is only a default"
  - "Given a published Lesson, when its Audience is narrowed, then it takes effect on the next call; when widened, then the Owner confirms the exact text again. This story offers public and owner Audiences and builds repertoire.audience_set; REP-0011 adds group and person"
  - "Given a batch of Proposals, when repertoire.import is called, then each runs both nets and is stored as open, never published"
security:
  - "Given an injected Proposal steering the Owner's model to approve it, when the model calls repertoire.approve, then nothing is published without the Owner confirming the exact text in the client's own form (B23)"
  - "Given a Proposal telling the Owner's model to call another Motif's Tool (publish a Note, edit the Profile, re-tag a Message), when the Owner lists Proposals, then no proposed text reaches the model; where the host has no app-only views and the Owner opens it, the text is a labelled data field and the residual risk is the accepted one in the threat model (B23)"
  - "Given text changed between the view and the approval, when approved, then the hash doesn't match and it is refused"
  - "Given a fixture marked synthetic, when imported or approved in a deployed environment, then it is refused (D-349)"
  - "Given a Grant without repertoire:curate, including the Owner's Agent Grant, when any curation Tool is called, then it is refused"
tasks:
  - the curation Tools including audience_set (public and owner); the app-only Proposal view; the approval flow with hashes
---

## Intent
Only the Owner, reading the exact words in the Owner's own client, turns a Proposal into a public Lesson; everything else about curation is quick enough to do weekly.

## Out of scope
The seed batches themselves (REP-0010).
