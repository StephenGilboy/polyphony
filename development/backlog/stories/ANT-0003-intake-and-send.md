---
id: ANT-0003
context: Contact
epic: ANT
title: Antiphon Worker - intake, send and my_messages under antiphon:send
status: done
type: edge
wave: null   # after ANT-0002 and MOT-0001
branch: story/ANT-0003-intake-and-send
model_tier: top
paths:
  - edge/workers/motif-antiphon/**
  - GLOSSARY.md
  - development/scripts/deploy/held.json
  - edge/pnpm-lock.yaml
  - development/backlog/followups/**
  - development/backlog/stories/ANT-0004-triage.md
  - development/backlog/stories/ANT-0008-antiphon-on-staging.md
  - edge/workers/overture/src/domain/legal/facts.ts
  - development/scripts/tests/deploy/unit/workers.test.mjs
depends_on: [ANT-0002, MOT-0001]
decisions: [D-02, D-04, D-06, D-10, D-11, D-17, D-27, D-30, D-32, D-35, D-38, D-75, D-82, D-90, D-91, D-92, D-95, D-97, D-99, D-100, D-101, D-103, D-104, D-123]
blocked_by_oq: []
acceptance:
  - "The Tool manifest is built in the domain from code: antiphon.intake, antiphon.send and antiphon.my_messages, each requiring antiphon:send; antiphon.my_messages' input schema is closed, and the Message Tools' schema lists the Message keys and allows only answer values for any other key, which antiphon-core refuses unless it is a Field of the chosen Category's form"
  - "Given a partial Message with no Category, when antiphon.intake is called, then the Categories come back; with a Category, its Intake form, open Fields and Closing line come back; nothing is written anywhere"
  - "Until FU-090 lands, when any client calls antiphon.send, the Message is stored unconfirmed and no InputRequiredResult is returned"
  - "Given a stored Message, when antiphon.send returns, then the answer is the acknowledgement with the Message reference, the Category's Closing line and the Source line, and holds no Tag, Priority, summary or Fit hint result"
  - "Given a stored Message, when it is stored, then a Triage job is put on the Queue with its reference only"
  - "Given claims with the reserved chat Subject, when antiphon.send or antiphon.my_messages is called, then the fixed refusal comes back and nothing is stored or read"
  - "Given a sender with Messages, when antiphon.my_messages is called, then only that Subject's Messages come back, each with reference, sent time and state (received, read, handled)"
  - "Given a duplicate Message within the window, when sent, then the existing Message's count rises, no new Triage job is queued, and the answer is the same acknowledgement with the existing reference"
  - "The D1 schema and migrations for Messages, Triage results, Notifications, Known and Blocked senders and the Vocabulary are created here; every Message row is keyed by the sender's SubjectId"
  - "wrangler.jsonc has workers_dev false, no routes, one D1 binding and one Queue producer at every level, and is held from deploys until ANT-0008, which adds the rate-limit binding and the limits var filled from config outside the repo; no limit number is in the repo, and a missing limits config refuses every send"
  - "The Worker logs one JSON line per call with request id, subject, tool, outcome, duration and counts, never Message text, names or reply contacts"
  - "Given no Vocabulary set, when antiphon.intake or antiphon.send is called, then the answer is a fixed 'not taking Messages yet' and nothing is stored (D-104)"
  - "The shipped sample Vocabulary, development/samples/antiphon-vocabulary.json, passes check_vocabulary in a test, including its commercial licence request Category (D-103)"
  - "Given a refused answer to antiphon.intake or antiphon.send, when it comes back, then it names the Field by its label and says what is accepted (D-123)"
security:
  - "Given claims signed for another Motif, missing, expired, tampered or with an unknown key, when any Tool is called, then it is refused and nothing is read or written (B3)"
  - "Given claims without antiphon:send, when any Tool is called, then it is refused"
  - "Given a caller that names another Subject anywhere in the arguments, when antiphon.send or antiphon.my_messages runs, then my_messages refuses it by its closed schema and the Message Tools refuse it as a key the chosen form doesn't define, and only the claims' Subject is used"
  - "Given a guessed or enumerated Message reference, when used by anyone through a public Tool, then no public Tool takes a reference, so there is nothing to probe"
  - "Given a sender over their hourly or daily limit, or the global daily cap reached, or the burst limit, when antiphon.send is called, then a fixed refusal comes back before any write or Queue message, and it doesn't say which limit; and given two concurrent sends at a limit, at most the limit is stored"
  - "Given a Blocked sender, when they send, then the answer is identical to anyone else's acknowledgement, in shape and timing class"
  - "Given Message text that tells a model to call another Tool, reveal data or mark the sender Known, when stored and returned to its sender, then it appears only as a JSON string value, and Antiphon's own text never addresses a model (B6)"
  - "Given SQL metacharacters in any field, when stored, then every statement is parameterised and the text is stored as given"
  - "Given D1 unavailable, when antiphon.send is called, then an internal error comes back and nothing is half-stored; given the Queue unavailable, the Message is stored and acknowledged and ANT-0004's sweep queues it later; intake still works"
  - "Given the shared chat Subject, when antiphon.my_messages is called, then it is refused, so no chat visitor sees another's Messages"
  - "Given a reply contact, when any log line or error is written, then it holds no part of it (redaction test, D-95)"
  - "Given Answers for a Field the chosen Category's form doesn't define, or a Category not in the Vocabulary, when antiphon.intake or antiphon.send is called, then they are refused and nothing is stored"
  - "Given a Message whose text asks for a different form or new fields, when intake answers, then the form is the stored one for the chosen Category, unchanged"
  - "Given a Tool name not in the manifest, including the Owner's Tools, when called with only antiphon:send, then it is refused"
tasks:
  - start from the Motif template (MOT-0001); the claim check is unchanged
  - D1 schema and migrations
  - src/domain - manifest, argument schemas, answer builders, acknowledgement and about constants
  - src/shell - WorkerEntrypoint manifest() and call(), D1 writes, Queue send, rate limits, the log line (the elicitation round trip is FU-765's, after FU-090)
  - synthetic fixtures - a synthetic Vocabulary, Messages from three synthetic Subjects
---

## Intent
Let anyone connected with the Public scope tell Stephen what they want in a few turns of their own agent's conversation: be asked for what's missing, see and confirm exactly what will be sent, and get a reference back, while nothing they send can reach anyone but Stephen or tell them how it was judged.

## Notes
- If Cadence can't pass elicitation through yet (FU-090), build the round trip against a test client and ship with every Message unconfirmed; the caps make that safe.
- OQ-17 and OQ-18 have defaults (D-97, D-95); build to them; an answer from Stephen changes the plan, not the start.
- Chat sends arrive through Overture's `PublicChat` entrypoint with its reserved chat Subject (D-82, OVT-0003); the survey checks how that was built.
- From ANT-0001's build (see its PR notes): the Message wire shape is flat (Field ids beside the Message's own keys, a money range as `<id>.from`, `<id>.to`, `<id>.currency`), so pass accepted elicitation content unchanged to `check_elicited_reply` with the Category from the verified claim. Sign exactly the bytes `ConfirmClaim::to_bytes` writes. FU-098 (atomic nonce record, no error samples in logs) is yours.
- Align the Glossary's Contact code identifiers with antiphon-core as built: `Acknowledgement`, `Intake`/`Gap`, `Suggestion` and `Triage::Untriaged`, `Standing::{Known, Recognised, Blocked}`, `FloodState`, `Plan`/`Planned`; add Plain text, Duplicate key, Gap and Claim (`ConfirmClaim`).
- From ANT-0001's code review: give `Answers` a redacted `Debug` like `Message`'s before adding logging; consider deriving `decide_priority`'s chosen Category from the Message and making `Decision`'s fields read-only, so the shell can't pass a mismatched Category.

## Notes from the approved plan
- The confirmation round trip moved to FU-765 and the Antiphon side of chat sends to FU-764 (plan drift 1 and 2); their lines moved there word for word. FU-766 asks D-97 to say every limit shares one refusal.

## Out of scope
Triage (ANT-0004), email (ANT-0005), the Owner's Tools (ANT-0006), the purge (ANT-0007), deploys (ANT-0008), Overture's send card (FU-091).
