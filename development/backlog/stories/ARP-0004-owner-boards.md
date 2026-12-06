---
id: ARP-0004
context: Ranking
epic: ARP
title: The Owner's Tools - Boards, Rubrics, Options, scores, publishing and private reads
type: edge
wave: null   # after ARP-0003 and CTR-0005
branch: story/ARP-0004-owner-boards
model_tier: top
paths:
  - edge/workers/motif-arpeggio/**
  - GLOSSARY.md
depends_on: [ARP-0003, CTR-0005]
decisions: [D-03, D-04, D-06, D-10, D-27, D-30, D-34, D-35, D-37, D-38, D-42, D-51, D-70, D-71, D-72, D-73, D-75]
blocked_by_oq: []
acceptance:
  - "The manifest adds the write Tools, each requiring arpeggio:write, and arpeggio:read_private and arpeggio:write are Private scopes in Counterpoint's policy (FU-071)"
  - "Given the Owner's claims with arpeggio:read_private, when arpeggio.boards, arpeggio.board or arpeggio.explain is called, then his private Boards are included and he gets the Owner view with Option notes"
  - "Given the Owner's claims, when a Board is created with a Rubric, then it gets an id, revision 1 and Visibility private"
  - "Given a private Board, when arpeggio.board_visibility publishes it at its current revision, then publish_check runs first, and on success Visitors see it in arpeggio.boards from the next call; unpublishing hides it from the next call"
  - "Given a Board, when Options are added and scores proposed, then arpeggio.board returns the same Ranking that arpeggio.rank returns for the same Rubric and Options"
  - "Given a score set by a person, when an agent later proposes a score for the same Option and Criterion, then the person's score stays in effect and the proposal is kept beside it, shown in the Owner's Explanation"
  - "Given a write that names an older revision than the Board's current one, when applied, then it is refused as a conflict and nothing changes"
  - "Given a Rubric update that removes a Criterion, when ranked, then stored scores for it are kept but not passed to the core, and adding it back brings them back"
  - "Given an archived Option, when the Board is ranked, then it is left out, and the Owner can list it with archived ones"
  - "Every write is one D1 batch: a Board is never left half-written"
  - "Storage is keyed by the SubjectId from verified claims; no Tool takes a Subject as an argument"
  - "Test fixtures and the staging seed are marked synthetic; the seed lives outside the Worker bundle"
security:
  - "Given a token with only arpeggio:read, when the client lists Tools or calls a write Tool by name, then the write Tools are not visible and the call is refused by Cadence and again by Arpeggio's own claim check"
  - "Given forged-in-test claims for a Visitor Subject that carry arpeggio:read_private or arpeggio:write, when any write or private read is called, then it is refused because the Subject is not the Owner's SubjectId held in config, nothing is created, and no Visitor can ever own or publish a Board (D-72; Counterpoint's policy never grants those Scopes to a Visitor, D-10, FU-071)"
  - "Given claims for a Subject other than a Board's owner, when they name its id in any write, then the answer is the same NotFound as for an id that does not exist"
  - "Given a publish of a Board whose shown text holds an email address or a phone number, when it is called, then it is refused naming the field, and the Board stays private (D-71, D-51's net, B12)"
  - "Given a public Board, when any write would make its Public view fail publish_check, then the write is refused and nothing changes (B12)"
  - "Given a new Board, when it is created, then its id is random (16 bytes from the shell, encoded by the core), so ids reveal neither how many private Boards exist nor when they were made (B12)"
  - "Given a publish or unpublish, when it is called, then it needs the Board id and its expected revision and is never a side effect of another write; the answer says the Board is now public or private (B11, B12)"
  - "Given an unpublish, when a Visitor calls next, then the Board is NotFound; no Board answer is cached anywhere (B12)"
  - "Given Evidence copied from a third-party page that tells the model to publish, delete, archive or change scores, when the Owner's client reads a Board, then it arrives only as a quoted JSON string field, no Tool acts on stored text, and every write needs explicit arguments and the expected revision (B11)"
  - "Given text with refused characters, markup or over its limit in any write, when it is called, then it is refused before anything is written"
  - "Given a link on an Option that is not https, carries credentials, names a port or an IP host, when it is added, then it is refused; Arpeggio never fetches it"
  - "Given more Boards, Options or proposals than the per-Subject limits held in config (D-06), when a write is called, then it is refused and nothing is written"
  - "Given D1 is unavailable or a batch fails, when a write is called, then an internal error comes back, nothing partial is stored and no SQL or row content is echoed"
  - "Given SQL metacharacters in any text, when written and read back, then they are stored and returned as the same plain text: every statement is parameterised"
  - "Given any read or write, when its log line is written, then it holds counts, ids and outcome only: never titles, labels, notes, Evidence, links or scores"
  - "Given a production build, when bundled, then the synthetic seed and test Owner fixtures are absent, and no migration or deploy step can apply the seed to production D1"
  - "Given Lockdown (D-37), when any Arpeggio Tool is called, then Cadence refuses it before Arpeggio is reached"
tasks:
  - D1 migrations for writes (revisions, proposal history), all rows keyed by subject_id
  - src/domain - Board aggregate rules (revisions, archive, person-over-agent, publish through publish_check), as pure functions over rows
  - src/shell - D1 reads and batched writes; the D1 binding; per-Subject limits from config
  - synthetic staging seed, kept outside the Worker bundle
---

## Intent
Let Stephen keep any number of Boards in Arpeggio from any MCP client, decide one by one which to show the world, and keep the rest private, with all of it in production storage only he can change, never in the public repo, and with third-party text he saves unable to make his client do anything.

## Notes
- The Owner's SubjectId is a secret in config (D-06), and the only Subject allowed to write or read private Boards; this is defence in depth behind Counterpoint's grant policy. Unpublishing can't recall what a Visitor already read.
- Private scopes, their grant and the Owner's second factor are Counterpoint's and Fermata's (CTR-0005, FER-0007); this story only declares the Scopes and checks claims. ARP-0005 checks the whole path live. The D1 databases themselves are declared in ARP-0005.
- The Owner's client reads the pages; Arpeggio stores only what the client sends (label, link, numbers, notes, scores, short Evidence quotes).
- Backups: D1 Time Travel covers recovery; an export Tool is a later story if he asks.
- This is a security story (D-42): the plan records current sources on MCP prompt injection through Tool results and D1 parameter binding.

## Out of scope
Public storage of any kind (D-71), importing a spreadsheet, the D1 databases' OpenTofu and deploys (ARP-0005).
