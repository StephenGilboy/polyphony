---
id: ARP-0004
context: Ranking
epic: ARP
title: Saved Shortlists - Owner-only Tools over Arpeggio's D1
type: edge
wave: null   # after ARP-0003 and CTR-0005
branch: story/ARP-0004-owner-shortlists
model_tier: top
paths:
  - edge/workers/motif-arpeggio/**
  - GLOSSARY.md
depends_on: [ARP-0003, CTR-0005]
decisions: [D-04, D-06, D-10, D-26, D-27, D-30, D-34, D-35, D-37, D-38, D-42, D-46, D-70, D-72, D-73]
blocked_by_oq: []
acceptance:
  - "The manifest adds the Shortlist Tools: read Tools require arpeggio:read and write Tools require arpeggio:write, and both Scopes are Private scopes in Counterpoint's policy"
  - "Given the Owner's claims, when a Shortlist is created with a Rubric, then it gets an id and revision 1, and arpeggio.shortlists lists it with its Option count and last change"
  - "Given a Shortlist, when Options are added and scores proposed, then arpeggio.shortlist_rank returns the same Ranking that arpeggio.rank returns for the same Rubric and Options"
  - "Given a score set by a person, when an agent later proposes a score for the same Option and Criterion, then the person's score stays and the proposal is kept beside it, shown in the Explanation"
  - "Given a Rubric update that names an older revision than the current one, when it is applied, then it is refused as a conflict and nothing changes"
  - "Given a Rubric update that removes a Criterion, when ranked, then existing scores for it are kept but ignored, and adding it back brings them back"
  - "Given an archived Option, when the Shortlist is ranked, then it is left out, and it can be listed with archived ones"
  - "Every write is one D1 batch: a Shortlist is never left half-written"
  - "Storage is keyed by the SubjectId from verified claims; no Tool takes a Subject as an argument"
  - "Staging's D1 holds synthetic Shortlists only; a test fixture is marked synthetic, and the production database is created empty by OpenTofu (D-47)"
security:
  - "Given a token with only the Public scope, when the client lists Tools or calls a Shortlist Tool by name, then the Shortlist Tools are not visible and the call is refused by Cadence and again by Arpeggio's own claim check"
  - "Given claims for a Subject other than the one that owns a Shortlist, when they name its id, then the answer is the same NotFound as for an id that does not exist"
  - "Given a Visitor who asks for arpeggio:read or arpeggio:write at consent, when the Grant is made, then it holds neither (D-10), and an Owner Grant holding them is released only after the TOTP code (D-34)"
  - "Given Evidence copied from a third-party page that tells the model to delete, archive or change scores, when the Owner's client reads a Ranking or Explanation, then it arrives only as a quoted JSON string field, no Tool acts on stored text, and every write needs explicit arguments (B11)"
  - "Given text with refused characters, markup or over its limit in any write, when it is called, then it is refused before anything is written"
  - "Given a link on an Option that is not https, carries credentials, names a port or an IP host, when it is added, then it is refused; Arpeggio never fetches it"
  - "Given more Shortlists, Options or proposals than the per-Subject limits held in config (D-06), when a write is called, then it is refused and nothing is written"
  - "Given D1 is unavailable or a batch fails, when a write is called, then an internal error comes back, nothing partial is stored and no SQL or row content is echoed"
  - "Given SQL metacharacters in any text or id, when written and read back, then they are stored and returned as the same plain text: every statement is parameterised"
  - "Given Lockdown (D-37), when any Shortlist Tool is called, then Cadence refuses it before Arpeggio is reached"
tasks:
  - D1 schema and migrations (shortlist, option, criterion_score with set_by, proposal history), all rows keyed by subject_id
  - src/domain - Shortlist aggregate rules (revisions, archive, person-over-agent), as pure functions over rows
  - src/shell - D1 reads and batched writes; the D1 binding; per-Subject limits from config
  - OpenTofu for the D1 databases per environment, through INFRA-0002's modules
  - synthetic staging seed
---

## Intent
Let Stephen keep his own Shortlists in Arpeggio and rank them from any MCP client, with the data in production storage only he can reach, never in the public repo, and with third-party text he saves unable to make his client do anything.

## Notes
- Private scopes, their grant and the Owner's second factor are Counterpoint's and Fermata's (CTR-0005, FER-0007); this story only declares the Scopes and checks claims.
- The Owner's client reads the pages; Arpeggio stores only what the client sends (label, link, numbers, notes, scores, short Evidence quotes).
- Backups: D1 Time Travel covers recovery; an export Tool is a later story if he asks.
- This is a security story (D-42): the plan records current sources on MCP prompt injection through Tool results and D1 parameter binding.

## Out of scope
Public storage of any kind (D-71), importing a spreadsheet, deploys (ARP-0005).
