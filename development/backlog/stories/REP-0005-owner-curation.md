---
id: REP-0005
context: Library
epic: REP
title: The Owner's curation - Proposals list and view, Approval of the exact text, decline, Withdrawal and import
status: done
type: edge
wave: null   # after REP-0003 and CTR-0010 (Owner-only first version, 2026-12-20)
branch: story/REP-0005-owner-curation
model_tier: top
paths:
  - edge/workers/motif-repertoire/**
  - crates/repertoire-core/**
  - crates/repertoire-wasm/**
  - edge/packages/repertoire/**
  - GLOSSARY.md
depends_on: [REP-0003, CTR-0005, CTR-0010]
decisions: [D-34, D-63, D-92, D-96, D-112, D-344, D-345, D-346, D-347, D-349, D-352]
blocked_by_oq: []
acceptance:
  - "repertoire.proposals lists open Proposals by reference with Themes, Basis, Source label, client (the Grant until Cadence sends a client label, FU-824), the security-change flag and the ids of up to three likely duplicates, never the title or any proposed text"
  - "repertoire.proposal returns one Proposal in full as a labelled data field, framed like every Library answer, with the framing line first, then the security-change flag, then the proposer's review note labelled as theirs; the app-only view is REP-0013's"
  - "Given up to ten Proposal references, when repertoire.approve is called, then the Owner is asked through elicitation to confirm the exact text of each, and only confirmed ones are published with new Lesson ids and the text hash recorded; a set whose form message would pass CTR-0010's size limit is refused with a request to approve fewer"
  - "Given a client without elicitation, when repertoire.approve is called, then it is refused and nothing is published"
  - "The approval form shows each Proposal's exact stored text in its message and asks only for choices (publish or not, the Audience, the security tick); no proposed text is a form field, so the text published is the stored text the Owner read, and an Owner who wants other words declines it (wrong) and imports again"
  - "Given the retried repertoire.approve call through Cadence (CAD-0012), when the accepted form arrives, then only the Proposals the Owner ticked are published, each under the Audience chosen in the form, and only if its stored text is unchanged since the form was made"
  - "Given no open Proposals, when repertoire.proposals is called, then it answers {\"open\":[],\"note\":\"Nothing to review.\"}"
  - "Given an empty batch, repertoire.import answers invalid_arguments; given an unknown, declined or approved reference, repertoire.proposal, approve and decline answer not_found with the message \"no open Proposal with that reference\""
  - "Given a batch over max_import_batch, or one that would pass max_open_proposals, when repertoire.import is called, then it is refused and none is stored (D-345 numbers in config)"
  - "Given an approved Proposal with Supersede links, when published, then the earlier Lessons show the pointer from the next call"
  - "repertoire.decline closes a Proposal with one of not_a_lesson, duplicate, not_shareable, wrong, not_now; repertoire.withdraw turns a Lesson into a tombstone (D-344)"
  - "Given a Proposal flagged as touching a security control, when approved, then the confirmation form carries a separate security tick and any attached review note, and without the tick it is not published"
  - "approve, decline, withdraw, import and audience_set are written to Repertoire's Audit log (its own append-only curation log, not Fermata's)"
  - "Given an Approval, when confirmed, then the confirmation shows the Audience the Owner chose, and a Proposal's suggested Audience is only a default"
  - "Given a published Lesson, when its Audience is narrowed, then it takes effect on the next call; when widened, then the Owner confirms the exact text again. This story offers public and owner Audiences and builds repertoire.audience_set; REP-0011 adds group and person"
  - "Given a batch of Proposals, when repertoire.import is called, then each runs both nets and is stored as open in Repertoire's D1 with a random reference, the calling client's name and up to three likely duplicates the Owner can see, never published"
security:
  - "Given an injected Proposal steering the Owner's model to approve it, when the model calls repertoire.approve, then nothing is published without the Owner confirming the exact text in the client's own form (B23)"
  - "Given a Proposal telling the Owner's model to call another Motif's Tool (publish a Note, edit the Profile, re-tag a Message), when the Owner lists Proposals, then no proposed text reaches the model; where the host has no app-only views and the Owner opens it, the text is a labelled data field and the residual risk is the accepted one in the threat model (B23)"
  - "Given text changed between the view and the approval, when approved, then the hash doesn't match and it is refused"
  - "Given a Proposal declined or approved after the form was made, or two forms or two retries for one Proposal, when the retries arrive, even at the same time, then it is published at most once and never after a decline, and the log has no row for a write that didn't happen"
  - "Given a Lesson withdrawn between a widen form and its retry, when the retry arrives, then the tombstone stays and nothing is published"
  - "Given the approval form, then its message holds no URL scheme (Evidence links appear as host and path), and the publish and security choices default to false"
  - "Given a fixture marked synthetic, when imported or approved in a deployed environment, then it is refused (D-349)"
  - "Given a Grant without repertoire:curate, including the Owner's Agent Grant, when any curation Tool is called, then it is refused: Counterpoint answers not_found, as for any Tool it hides from a Grant without its Private Scope"
  - "Given an approval form answer whose requestState is not a live handle the Worker issued, or one issued to another Subject, Grant or Tool, for other references, expired or already used, when received, then nothing is published, so a replay never publishes twice"
  - "Given claims for a Subject that is not the Owner, when any curation Tool is called, then the Worker refuses it even if the Scopes match"
tasks:
  - the Proposals D1 table (moved here from REP-0004, which reuses it); the curation Tools including import and audience_set (public and owner); the approval flow over CTR-0010's input-required result (CAD-0012 carries it through Cadence), with the requestState an opaque single-use handle to a D1 row (no secret) and hashes; every curation write a guarded D1 batch that aborts when its row changed; the batch size fits CTR-0010's form limit; see the plan
---

## Intent
Only the Owner, reading the exact words in the Owner's own client, turns a Proposal into a public Lesson; everything else about curation is quick enough to do weekly.

## Notes
Owner-only first version (Owner's choice, 2026-12-20): this story comes before REP-0004, so the Owner adds Lessons through `repertoire.import` and approves them in the client's own elicitation form, and the Proposal text reaches the Owner's model as a labelled data field (the residual risk the threat model already accepts for hosts without app-only views, B23). Until REP-0004 every Proposal is the Owner's own words. REP-0004 then adds agents' `propose` on top of this story's Proposals table.

The Owner's client for curation is Claude Code (the client `development/runbooks/owner-sign-in.md` already uses), which declares form elicitation. claude.ai and Cowork don't declare it, so `repertoire.approve` refuses there by design; reading and import still work. CTR-0010 first proves a real Claude Code round trip against a stub server, and CAD-0012 proves it again through Cadence. To change a Proposal's words, decline it `wrong` and import again.

## Out of scope
Agents' Shelves, Sketches and `propose` (REP-0004). The app-only Proposal view (REP-0013, after MUI-0001). The seed batches themselves (REP-0012).
