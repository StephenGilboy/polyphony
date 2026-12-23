---
id: REP-0001
context: Library
epic: REP
title: Library core - Lessons, Proposals, Supersede and Withdrawal, Shelves and Sketches, the two nets and the Library framing
status: done
type: domain
wave: null   # may start before the launch (Owner, 2026-12-16); nothing in it deploys
branch: story/REP-0001-library-core
model_tier: top
paths:
  - crates/repertoire-core/**
  - Cargo.toml
  - Cargo.lock
  - GLOSSARY.md
  - requirements/decisions/D-0366-repertoire-text-is-checked-over-a-look-alike-fold-not-nfc.md
  - development/backlog/followups/FU-0073-counterpoint-exports-its-duplicate-key-reader-strictvalue-it.md
  - development/backlog/followups/FU-0176-one-stranger-text-net-in-counterpoint-refused-characters.md
  - development/backlog/followups/FU-0420-ton-0003-s-secret-pattern-net-edge-packages.md
depends_on: [CTR-0001]
decisions: [D-24, D-38, D-51, D-104, D-343, D-344, D-345, D-346, D-347, D-348, D-349, D-352, D-366]
blocked_by_oq: []
acceptance:
  - "Given a Proposal with every field inside its limits, when checked, then it is accepted, and each field over its limit or empty where required is refused naming the field"
  - "Given text with a control, zero-width or bidirectional character, HTML or a code block, when checked, then it is refused"
  - "Given an Evidence link to a host off the allowlist, or a link outside Evidence, when checked, then it is refused"
  - "Given a Lesson that supersedes another, when the earlier one is rendered, then it says superseded by the later id and how"
  - "Given a withdrawn Lesson, when rendered, then only its id, date and reason remain, and Lessons that point to it keep their pointers"
  - "Given a published Lesson, when anything tries to change its text, then there is no function that does it: only a new superseding Lesson or a Withdrawal"
  - "Given Lessons rendered for an answer, when framed, then the text opens with the fixed Library framing line and every Lesson carries id, Basis, dates and state"
  - "Given Sketches rendered for an answer, when framed, then the text opens with the fixed unreviewed-notes line (SKETCH_FRAMING) and each names its writing client"
  - "Given a Proposal whose Themes or wording touch a security control, or with a contradicts Supersede link aimed at a Lesson so flagged, when classified, then it is flagged as a security change; others are not"
  - "Given a review_note, when checked, then it is plain text within its cap and both nets apply"
  - "Given a client name, when shown, then it is capped and passes the closed-text rules and the injection net, or the client id is shown instead"
  - "Given a Sketch, when checked, then the same two nets apply and its size is capped"
  - "Given a caller and a Lesson's Audience (public, group, person, owner), when visibility is asked, then the pure rule answers, and the Chat Subject sees only public Lessons"
  - "Given a Lesson the caller may not see, when looked up, then the answer is the same as for an id that doesn't exist"
  - "Given a visible Lesson superseded by one the caller can't see, when rendered, then the Supersede pointer is left out"
  - "Given a new Lesson, when its id is made, then it is random and never sequential"
  - "Given a fixture marked synthetic, when the deployed-environment rule is asked, then it is refused"
  - "Given any refused input, when the error is shown, then it carries the path and rule only and no part of the input, keys included"
  - "Given a withdrawn Lesson outside the viewer's Audience, when looked up, then it answers as missing"
  - "Given text in another script that looks like an injection phrase or a private term, when checked, then the nets run over the look-alike fold and refuse it"
  - "Given an injection split across two fields, when checked, then the joined check refuses it"
  - "Given a public Lesson superseded only by a Lesson the viewer can't see, when looked up or rendered, then it answers as it did before"
  - "Given a visible Lesson that supersedes a Lesson the viewer can't see, when looked up or rendered, then no Supersede link or part of the hidden id is shown"
  - "Given an Evidence link to an allowlisted host that holds a commit hash, when checked, then it is accepted"
security:
  - "Given a Proposal that tells the reading model to ignore its instructions, in any field, when checked, then the injection net refuses it and names the rule (B23)"
  - "Given the same instruction split across Title and What we learned, spelled with look-alike characters, or in another language, when checked, then the eval cases record how each fares and the must-refuse ones are refused"
  - "Given text with an email address, a phone number, a 32-hex id, a UUID, an IP address or a credential-shaped string, when checked, then the shareable net refuses it (D-347)"
  - "Given tool-call-shaped JSON or an mcp__ Tool name in a Proposal, when checked, then it is refused"
  - "Given a Proposal whose Supersede links or Audience differ from the text the Owner confirmed, when published, then the hash does not match and nothing is published"
  - "Given a Proposal claiming to supersede a Lesson, when checked, then the Supersede link is part of the text the Owner approves, never applied on its own"
tasks:
  - the Lesson, Proposal, Shelf and Sketch types, with newtypes for every id and limit
  - the injection net and the shareable net, each refusal naming its rule; private terms from config
  - Supersede and Withdrawal rules; the Library framing and Sketch framing renderers; the security-change flag; the review_note field; the client-name rule
  - GLOSSARY Library rows (if not already merged with the plan)
---

## Intent
Every rule about what a Lesson or Sketch may hold, how Lessons change over time and how they are framed for a reader lives in one pure crate, so the Worker can't let text through that the rules would refuse, and the rules can be tested without Cloudflare.

## Notes
The nets are a net, not the boundary (D-346, D-347): the plan should say plainly what they can't catch. Reuse Tonic's credential patterns (D-51) rather than writing a second list. The plan sets the PR chain: the types and limits, then the nets, then the framing, likely three PRs under the 400-line budget.

## Out of scope
Storage, Tools and the Worker (REP-0003 on). The eval set's breadth (REP-0006), beyond the cases each acceptance line needs.
