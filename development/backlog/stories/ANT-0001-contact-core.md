---
id: ANT-0001
context: Contact
epic: ANT
title: Contact core - Message validation, intake, triage check, priority policy, notification plan, flood mode and retention
type: domain
wave: 4
branch: story/ANT-0001-contact-core
model_tier: mid
paths:
  - crates/antiphon-core/**
  - Cargo.lock
depends_on: [CTR-0001, ARP-0001]   # ARP-0001 first: both add a crate to Cargo.lock
decisions: [D-06, D-24, D-30, D-31, D-32, D-35, D-90, D-91, D-92, D-93, D-94, D-95, D-96, D-97, D-98, D-99]
blocked_by_oq: []
acceptance:
  - "Given a partial Message, when intake checks it, then it returns every gap (no request text, no Category, a Category not in the Vocabulary, a reply contact that is neither an email address nor an https link) as fixed questions from code, in a fixed order, and an empty list for a complete Message"
  - "Given a complete Message, when it is checked, then it returns the canonical Message (fields trimmed, Unicode NFC, text kept exactly otherwise) and a duplicate key computed from the sender and the normalised text"
  - "Stated name, organisation and role are typed as Stated values, so no function can treat them as verified"
  - "Given a Triage suggestion as JSON, when checked against the Vocabulary, then a Category or Tag not in it, more Tags than the limit, an unknown field or a summary over its limit makes the whole suggestion invalid and the Message Untriaged"
  - "Given a valid suggestion and the facts (Known sender, Blocked sender, confirmed, verified or chat, recent count, flood mode), when the Priority in effect is decided, then it is the suggestion lowered to the Priority cap, and the reason lists each cap that applied"
  - "The default caps are: Urgent only for a Known sender; High for a confirmed Message from a verified Visitor; Normal for unconfirmed and chat Messages; a Blocked sender's Message is always Spam"
  - "Given the spam flag, when the Priority is decided, then it can lower the Priority to Spam and never raise it"
  - "Given an Untriaged Message, when the Priority is decided, then it is Normal unless a cap lowers it"
  - "Given a Priority in effect, the time and the notification state, when the notification plan runs, then Urgent and High give one immediate Notification, Normal joins the next daily Digest, Low the next weekly Digest and Spam none"
  - "Given arrivals across all senders over the flood threshold in the window, when the plan runs, then flood mode is on: no immediate Notifications, one flood alert per flood, Digests only, until the rate falls below the release threshold"
  - "Given the daily cap on immediate Urgent Notifications is reached, when another Urgent Message arrives, then it goes into the next Digest and the plan says why"
  - "Given a Message's state and its dates, when the retention schedule runs, then it says delete for handled Messages past 180 days, unhandled past 1 year and Spam past 30 days, and keep otherwise"
  - "Given a Vocabulary document, when checked, then it is accepted only with 1 to the limit of Categories, unique lower-case ids, labels within their limits and routing hints naming only its own Categories and Tags; every problem is returned with its path"
  - "Given text for an email body, when rendered for the Owner, then email addresses and URLs are defanged (dots and scheme broken), control characters removed, and the length capped, and the subject line is built from fixed wording and the Category label only"
  - "Every threshold, cap and window is a value passed in from config, never a constant in code (D-06); the retention periods are constants (D-99)"
  - "Property: the Priority in effect never exceeds the Priority cap, whatever the suggestion"
  - "Property: no sequence of suggestions from Messages of non-Known senders produces an Urgent Notification"
  - "Property: the notification plan never schedules two Notifications for the same Message"
  - "Property: Message ids and duplicate keys never depend on field order or whitespace outside text"
security:
  - "Given a Message with an unknown field at any depth, or a __proto__, constructor or prototype key, when parsed, then it is rejected naming the path"
  - "Given any field over its limit, or a Message over its byte limit, when parsed, then it is rejected before any other work"
  - "Given text with control, zero-width, bidirectional-override or tag characters, when parsed, then it is rejected using Counterpoint's refused-character table"
  - "Given a suggestion whose summary contains a URL, an email address, markup or text addressed to a reader ('Stephen, click'), when rendered for the Owner, then it is plain, defanged and labelled as a machine summary"
  - "Given a suggestion claiming Urgent from a first-time, unconfirmed sender with words like URGENT or 'from the CEO', when decided, then the Priority is at most Normal"
  - "Given many Subjects each sending one Message at once, when the plan runs, then flood mode turns on and at most one flood alert is planned"
  - "Given a Blocked sender, when their Message is decided, then it is Spam and the acknowledgement for it is identical to any other's"
  - "Given any rejected input, when the error is rendered, then it names the path and rule and echoes at most the first 64 characters of the value"
tasks:
  - crates/antiphon-core with workspace dependencies only (serde, serde_json, schemars, thiserror, unicode-normalization if needed, proptest for tests) and a path dependency on counterpoint
  - message.rs - Message, MessageRef (passed in), Stated<T>, ReplyContact, Category and Tag ids, limits, check_message, duplicate key
  - intake.rs - IntakeGaps with fixed wording
  - vocabulary.rs - Vocabulary, routing hints, check_vocabulary
  - triage.rs - TriageSuggestion check, Priority, priority_cap, decide_priority with reasons
  - notify.rs - notification plan, Digest windows, flood mode state machine, Urgent cap, email body and subject rendering
  - retention.rs - the schedule
  - schemas exported to schema/ with a drift test
---

## Intent
Put every rule of the switchboard in one pure, tested place: what a valid Message is, what intake asks for, how a model's suggestion becomes a Priority that can't exceed what the facts allow, when and how Stephen is told, and when a Message is deleted. A stranger's words can change what a Message says about itself, never how fast it reaches him.

## Notes
- Time, randomness and config are passed in (architecture: pure crates read no clock).
- The fixed intake questions and acknowledgement are addressed to the person, never to a model (B6).
- The Vocabulary's example set for tests is synthetic and generic.

## Out of scope
The Worker, storage, the model call and email sending (ANT-0002 to ANT-0005).
