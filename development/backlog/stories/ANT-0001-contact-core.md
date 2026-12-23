---
id: ANT-0001
context: Contact
epic: ANT
title: Contact core - Message validation, intake, triage check, priority policy, notification plan, flood mode and retention
status: done
type: domain
wave: 4
branch: story/ANT-0001-contact-core
model_tier: top
paths:
  - crates/antiphon-core/**
  - Cargo.lock
depends_on: [CTR-0001, ARP-0001]   # ARP-0001 first: both add a crate to Cargo.lock
decisions: [D-06, D-24, D-30, D-31, D-32, D-35, D-90, D-91, D-92, D-93, D-94, D-95, D-96, D-97, D-98, D-99, D-100, D-101, D-102]
blocked_by_oq: []
acceptance:
  - "Given a partial Message with no Category, when intake checks it, then it returns the Vocabulary's Categories to choose from and nothing else"
  - "Given a partial Message with a Category, when intake checks it, then it returns that Category's Intake form, every open gap (each required Field unanswered, the request text, a reply contact that is neither an email address nor an https link) in the form's order, and the Category's Closing line; an empty gap list for a complete Message"
  - "Given a Vocabulary, when checked, then every Category's Intake form has unique canonical Field ids, at most the limit of Fields, every Field of a kind from the closed set (short text, long text, whole number, money range, date, choice, several choices, https link, yes or no) with its own limits and options within theirs, option ids canonical and unique, every Category label, Tag label, Field label, Field help text, option label and Closing line single-line plain text within limits without a link, email address or refused character, and Fit hints that name only that form's Fields with a condition matching the Field's kind and a Tag in the Vocabulary; every problem is returned with its path"
  - "Given a Category's Intake form, when rendered for elicitation, then the result is a flat object schema of primitive properties only (strings with maxLength or format date, integers with minimum and maximum, enums, booleans), a money range as two integers and a currency enum, several choices as an array of enum options (MCP multi-select), Link Fields as plain strings (never format uri or email), with no URL in any title or description and no Category property"
  - "Given Answers for a Category, when checked against its form, then each value is checked by its Field kind (length, range, option, date, https link) and the Answers keep the form revision they were checked against"
  - "Given Fit hints and checked Answers, when evaluated, then each met hint adds its Tag and its suggested Priority; the hints of the visitor's chosen Category apply, whatever Category the model picks and also when Untriaged; the Priority in effect is still at most the cap and a hint never lifts a Message out of Spam"
  - "Given a complete Message, when it is checked, then it returns the canonical Message (fields trimmed, text kept exactly otherwise; only the duplicate key trims, collapses whitespace and lowercases) and a duplicate key computed from the sender (for a chat send, the hashed chat session id passed in instead of the shared chat Subject) and the normalised text"
  - "Given the same text from two chat sessions, when checked, then their duplicate keys differ"
  - "Stated name, organisation and role are typed as Stated values, so no function can treat them as verified"
  - "Given a Triage suggestion as JSON, when checked against the Vocabulary, then a Category or Tag not in it, a suggested Priority outside Low to Urgent (Spam comes only from the spam flag), more Tags than the limit, an unknown field or a summary over its limit makes the whole suggestion invalid and the Message Untriaged"
  - "Given a suggestion or none and the facts (a Known, Recognised, first-time or Blocked verified sender, or a chat sender, which carries no standing), when the Priority in effect is decided, then it is: the valid suggestion's Priority, or Normal when Untriaged; raised to the highest met Fit hint; lowered to the Priority cap; Spam if the spam flag is set; Spam for a Blocked sender; and the reasons list each cap that applied and each other step that changed it (D-102)"
  - "The default caps are: Urgent only for a Known sender; High only for a Known or Recognised sender; Normal for every other sender, first-time and chat alike, and every chat Message is at most Normal whatever the config; a Blocked sender's Message is always Spam. The first-time cap is config and may be raised to High, never Urgent"
  - "Given a confirmed Message, when its cap is decided, then confirmation changes nothing"
  - "Given a Vocabulary Category with a default Priority suggestion above the sender's cap, when decided, then the Priority in effect is still at most the cap"
  - "Given the spam flag, when the Priority is decided, then it can lower the Priority to Spam and never raise it"
  - "Given an Untriaged Message, when the Priority is decided, then it is Normal, raised by any met Fit hint, at most the cap"
  - "Given a Priority in effect, the current minute, the Digest minute from config, the Message's prior Notification record and the flood state, when the notification plan runs, then a Message already notified gets nothing; otherwise Urgent and High give one immediate Notification, Normal joins the next daily Digest, Low none (inbox only) and Spam none; flood mode and the Urgent daily cap only move an immediate Notification into the Digest"
  - "Given arrivals across all senders over the flood threshold in the window, when the plan runs, then flood mode is on: no immediate Notifications, one flood alert per flood, Digests only, until the rate falls below the release threshold"
  - "Given the daily cap on immediate Urgent Notifications is reached, when another Urgent Message arrives, then it goes into the next Digest and the plan says why; the cap never demotes High, and a demoted Urgent doesn't count toward it"
  - "Given a Message's state and its dates (whole UTC days), when the retention schedule runs, then it says delete for handled Messages past 180 days, unhandled past 365 days and Spam past 30 days (Spam wins over handled), and keep otherwise"
  - "Given a Vocabulary document, when checked, then it is accepted only with 1 to the limit of Categories, unique lower-case ids, labels within their limits and a default Priority suggestion per Category; every problem is returned with its path"
  - "Given a Message accepted through elicitation, possibly edited by the person, when checked, then it goes through check_message again exactly like a direct send"
  - "Given a requestState, when issued and checked, then it binds the sender, the Category, the form revision, the hash of the canonical Message as originally asked about, a nonce and an expiry; one for another sender, Category or Message, a changed form revision, a used nonce, issued after now, past its expiry or with a lifetime over the configured maximum is refused; an edited reply to the same request is accepted and goes through check_message (the shell verifies the HMAC in constant time and records nonces, ANT-0003)"
  - "Given text for an email body, when rendered for the Owner, then email addresses and URLs are defanged (dots and scheme broken), control characters removed, and the length capped, and the subject line is built from fixed wording and the Category label only"
  - "Every threshold, cap and window is a value passed in from config, never a constant in code (D-06), and the config is checked (release threshold not above the flood threshold, Digest minute within the day); the retention periods are constants (D-99)"
  - "Property: the Priority in effect never exceeds the Priority cap, whatever the suggestion, the Vocabulary, the Fit hints, the confirmation or the config"
  - "Property: for every Vocabulary and every Answers, check_message accepts only Field ids the chosen form defines"
  - "Property: no sequence of suggestions from Messages of non-Known senders produces an Urgent Notification"
  - "Property: over any sequence of calls, retries included, the notification plan never schedules two Notifications for the same Message, plans at most one flood alert per flood, and plans nothing for Spam"
  - "Property: no Fit hint threshold appears in any serialised visitor-facing output, for any Vocabulary"
  - "Given a Category and a Message ref, when the acknowledgement is built, then it depends on nothing else (not standing, Priority, hints or Triage)"
  - "Property: duplicate keys never depend on field order or whitespace outside text"
security:
  - "Given a Message with an unknown field at any depth, or a __proto__, constructor or prototype key, when parsed, then it is rejected naming the path"
  - "Given any field over its limit, or a Message over its byte limit, when parsed, then it is rejected before any other work"
  - "Given text with control, zero-width, bidirectional-override or tag characters, when parsed, then it is rejected using Counterpoint's refused-character table"
  - "Given a suggestion whose summary contains a URL, an email address, markup or text addressed to a reader ('Stephen, click'), when rendered for the Owner, then it is plain, defanged and labelled as a machine summary"
  - "Given a suggestion claiming Urgent from a first-time sender with words like URGENT or 'from the CEO', when decided, then the Priority is at most Normal"
  - "Given a client that auto-accepts every elicitation form, used by many freshly verified Subjects, when their Messages are decided, then each is at most Normal and none is emailed at once"
  - "Given more Subjects than the flood threshold each sending one Message within the window, when the plan runs, then flood mode turns on and at most one flood alert is planned"
  - "Given a Blocked sender, when their Message is decided, then it is Spam and the acknowledgement for it is identical to any other's"
  - "Given any rejected input, when the error is rendered, then it names the path and rule and echoes at most the first 64 characters of the value"
  - "Given Answers naming a Field the chosen form doesn't define, a Field from another Category's form, or a value of the wrong kind, when checked, then they are refused naming the path, so a visitor can't add or reshape a Field"
  - "Given a Fit hint's thresholds, when any visitor-facing value (intake, elicitation schema, acknowledgement, refusal) is built, then no threshold appears in it"
  - "Given a Vocabulary whose Closing line, Field label, help text, option label or Tag label holds a link, an email address or a refused character, or whose Category label holds a newline, when checked, then it is refused naming the path"
  - "Given the first-time cap set to High, when a chat Message suggested Urgent is decided, then it is Normal"
  - "Given the spam flag and a met Fit hint suggesting High, when decided, then Spam; given a Blocked sender whose Answers meet every hint, then Spam"
  - "Given a suggestion naming Spam as its Priority, when checked, then it is refused (Untriaged) and the reason says why"
  - "Given a used requestState, when presented again, then it is refused; given a requestState for a form that changed since, then the reply is refused, never reinterpreted"
  - "Given a Blocked sender and a plain sender whose Answers meet a Fit hint, when their acknowledgements are built for the same Category, then they are identical"
  - "Given flood mode, when a Spam or Low Message is planned, then it gets none or inbox only, never a Digest"
tasks:
  - crates/antiphon-core with workspace dependencies only (serde, serde_json, schemars, thiserror, sha2, proptest for tests) and a path dependency on counterpoint
  - message.rs - Message, MessageRef (passed in), Stated<T>, ReplyContact, Category and Tag ids, limits, check_message, duplicate key
  - intake.rs - Intake and Gap, the two-step intake answer, the elicitation schema, the acknowledgement
  - form.rs - IntakeForm, Field, FieldKind, Answers and the answers check (run by check_message); Fit hints in hints.rs
  - vocabulary.rs - Vocabulary, check_vocabulary
  - confirm.rs - requestState contents and checks
  - triage.rs - Suggestion check (check_suggestion returning Triage), Priority and SuggestedPriority (Low to Urgent), Facts (chat carries no standing), priority_cap, decide_priority with reasons
  - notify.rs - notification plan, Digest windows, flood mode state machine, Urgent cap, email body and subject rendering
  - retention.rs - the schedule
  - schemas exported to schema/ with a drift test
---

## Intent
Put every rule of the switchboard in one pure, tested place: what a valid Message is, what intake asks for and how each reason's form is shaped and filled, how a model's suggestion becomes a Priority that can't exceed what the facts allow, when and how Stephen is told, and when a Message is deleted. A stranger's words can change what a Message says about itself, never how fast it reaches him.

## Notes
- Time, randomness and config are passed in (architecture: pure crates read no clock).
- The fixed intake questions and acknowledgement are addressed to the person, never to a model (B6).
- The Vocabulary's example set for tests is synthetic and generic.

## Out of scope
The Worker, storage, the model call and email sending (ANT-0002 to ANT-0005).
