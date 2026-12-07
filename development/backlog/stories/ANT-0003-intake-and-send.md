---
id: ANT-0003
context: Contact
epic: ANT
title: Antiphon Worker - intake, send and my_messages under antiphon:send
type: edge
wave: null   # after ANT-0002 and MOT-0001
branch: story/ANT-0003-intake-and-send
model_tier: top
paths:
  - edge/workers/motif-antiphon/**
  - GLOSSARY.md
depends_on: [ANT-0002, MOT-0001]
decisions: [D-02, D-04, D-06, D-10, D-11, D-17, D-27, D-30, D-32, D-35, D-38, D-75, D-82, D-90, D-91, D-92, D-95, D-97, D-99, D-100, D-101, D-103, D-104, D-123]
blocked_by_oq: []
acceptance:
  - "The Tool manifest is built in the domain from code: antiphon.intake, antiphon.send and antiphon.my_messages, each requiring antiphon:send, each with a closed input schema"
  - "Given a partial Message with no Category, when antiphon.intake is called, then the Categories come back; with a Category, its Intake form, open Fields and Closing line come back; nothing is written anywhere"
  - "Given a complete Message and a request whose _meta io.modelcontextprotocol/clientCapabilities declares elicitation (an empty object meaning form), when antiphon.send is called, then it returns an InputRequiredResult with a form-mode elicitation/create: the chosen Category's Intake form rendered by antiphon-core as a flat, pre-filled form of primitives with no clickable links, and a signed requestState"
  - "Given the retried call with an accept, when received, then the accepted content (which the person may have edited) is checked again by antiphon-core and stored as confirmed; on decline or cancel nothing is stored and the answer says so"
  - "Given a complete Message and a client without elicitation, when antiphon.send is called, then it stores the Message as unconfirmed"
  - "Given a stored Message, when antiphon.send returns, then the answer is the acknowledgement with the Message reference, the Category's Closing line and the open-source line, and holds no Tag, Priority, summary or Fit hint result"
  - "Given a stored Message, when it is stored, then a Triage job is put on the Queue with its reference only"
  - "Given claims with the reserved chat Subject, when antiphon.send stores a Message, then it is marked unverified"
  - "Given a sender with Messages, when antiphon.my_messages is called, then only that Subject's Messages come back, each with reference, sent time and state (received, read, handled)"
  - "Given a chat send (reserved chat Subject with a hashed chat session id), when stored, then limits and duplicate detection are keyed by the session id, not the shared Subject"
  - "Given a duplicate Message within the window, when sent, then the existing Message's count rises, no new Triage job is queued, and the answer is the same acknowledgement with the existing reference"
  - "The D1 schema and migrations for Messages, Triage results, Notifications, Known and Blocked senders and the Vocabulary are created here; every Message row is keyed by the sender's SubjectId"
  - "wrangler.jsonc has workers_dev false, no routes, one D1 binding, one Queue producer, and rate-limit bindings whose numbers come from config outside the repo"
  - "The Worker logs one JSON line per call with request id, subject, tool, outcome, duration and counts, never Message text, names or reply contacts"
  - "Given no Vocabulary set, when antiphon.intake or antiphon.send is called, then the answer is a fixed 'not taking Messages yet' and nothing is stored (D-104)"
  - "The shipped sample Vocabulary, development/samples/antiphon-vocabulary.json, passes check_vocabulary in a test, including its commercial licence request Category (D-103)"
  - "The elicitation form gives every Field a title from its label and, where its kind needs one, a description saying the format; choices are titled enums (oneOf with const and title); a refused answer names the Field by its label and says what is accepted (D-123, FU-190)"
security:
  - "Given claims signed for another Motif, missing, expired, tampered or with an unknown key, when any Tool is called, then it is refused and nothing is read or written (B3)"
  - "Given claims without antiphon:send, when any Tool is called, then it is refused"
  - "Given a caller that names another Subject anywhere in the arguments, when antiphon.send or antiphon.my_messages runs, then the argument is refused by the closed schema and only the claims' Subject is used"
  - "Given a guessed or enumerated Message reference, when used by anyone through a public Tool, then no public Tool takes a reference, so there is nothing to probe"
  - "Given a sender over their hourly or daily limit, or the global daily cap reached, when antiphon.send is called, then a fixed refusal comes back before any write or Queue message, and it doesn't say which limit"
  - "Given a Blocked sender, when they send, then the answer is identical to anyone else's acknowledgement, in shape and timing class"
  - "Given Message text that tells a model to call another Tool, reveal data or mark the sender Known, when stored and returned to its sender, then it appears only as a JSON string value, and Antiphon's own text never addresses a model (B6)"
  - "Given SQL metacharacters in any field, when stored, then every statement is parameterised and the text is stored as given"
  - "Given D1 or the Queue unavailable, when antiphon.send is called, then an internal error comes back, nothing is half-stored, and intake still works"
  - "Given an elicitation response without the requestState the Worker issued, with a tampered or expired one, one issued to another Subject, or one already used, when received, then it is refused and nothing is stored, so a replay never stores twice"
  - "Given an accepted form whose content was edited into something invalid (refused characters, over a limit, unknown field), when received, then it is refused like a direct send"
  - "Given the shared chat Subject, when antiphon.my_messages is called, then it is refused, so no chat visitor sees another's Messages"
  - "Given two chat visitors sending the same text, when stored, then they are two Messages, not one duplicate"
  - "Given a reply contact, when any log line or error is written, then it holds no part of it (redaction test, D-95)"
  - "Given Answers for a Field the chosen Category's form doesn't define, or a Category not in the Vocabulary, when antiphon.intake or antiphon.send is called, then they are refused and nothing is stored"
  - "Given a Message whose text asks for a different form or new fields, when intake answers, then the form is the stored one for the chosen Category, unchanged"
  - "Given a Tool name not in the manifest, including the Owner's Tools, when called with only antiphon:send, then it is refused"
tasks:
  - start from the Motif template (MOT-0001); the claim check is unchanged
  - D1 schema and migrations
  - src/domain - manifest, argument schemas, answer builders, acknowledgement and about constants
  - src/shell - WorkerEntrypoint manifest() and call(), elicitation round trip with the HMAC requestState (key a Worker secret) and a used-state record (if FU-090 has landed; otherwise unconfirmed only, with the round trip behind a test), D1 writes, Queue send, rate limits, the log line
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

## Out of scope
Triage (ANT-0004), email (ANT-0005), the Owner's Tools (ANT-0006), the purge (ANT-0007), deploys (ANT-0008), Overture's send card (FU-091).
