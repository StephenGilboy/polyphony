# ANT: Antiphon

The contact Motif (bounded context **Contact**, D-90). Not a contact form: a switchboard. A visitor, or the agent working for them, says what they want; Antiphon asks back for what's missing, the visitor confirms, and the Message is delivered with a reference. Antiphon then works out what kind of Message it is, tags it, gives it a Priority, and tells Stephen at the pace that Priority deserves. An antiphon is a call and its response, sung by two sides in turn.

It is the first Motif a Visitor can write to (D-91), the first that runs a model of its own (D-93), and the first that sends email to the Owner about other people's words (D-94). Every story is at a trust boundary (B13, B14).

## Shape (D-90 to D-99)

- **Intake that fits the reason (D-92, D-100).** `antiphon.intake` first asks why; once the Category is known it returns that Category's Intake form (its Fields, the gaps still open, its Closing line), so a speaking request is asked about the event and a collaboration about the project. Forms are the Owner's data in a closed set of Field kinds checked in Rust; nobody else can add a Field. The visitor's agent asks its person. `antiphon.send` asks the person to review, edit and accept the Message in their own client (MCP elicitation form mode, when the client and Cadence support it), checks what they accepted again, stores it, and returns a fixed acknowledgement with a reference. Nothing a visitor sends is echoed back with any judgement on it.
- **Only your own Message (D-91).** `antiphon:send` is in the Public scope set and allows exactly one write: append a Message owned by the caller's Subject. `antiphon.my_messages` shows the sender's own Messages as received, read or handled, and nothing else.
- **Triage by a model with nothing to reach (D-93).** A Queue consumer asks one Workers AI model, in JSON mode with a closed schema and no Tools, for a Category, Tags, a suggested Priority, a spam flag and a one-line summary. `antiphon-core` turns the suggestion into the Priority in effect under caps the model can't move: Urgent only for Known senders, High only for Known or Recognised senders (someone whose earlier Message Stephen handled), Normal for every first-time and chat sender. Confirmation never lifts a cap: a scripted client can accept every form. A daily cap bounds the spend; past it, Messages wait untriaged at Normal.
- **Told at the right pace (D-94).** Email through Cloudflare Email Service on a binding that can reach only Stephen's address. Urgent and High at once, Normal in a daily Digest, Low in the inbox only, spam never. Plain text, links defanged, subjects from fixed wording. Flood mode collapses everything into one alert and Digests (D-97).
- **No outbound to senders (D-95).** Antiphon never emails a sender and has no reply Tool for the Owner's model. Stephen replies himself, to whatever contact the sender chose to share.
- **The Owner's switchboard (D-96).** Private scopes `antiphon:read_private` and `antiphon:write`: list the inbox (metadata and machine summaries only), read one Message in full (in a view where the host supports it), re-tag, change Priority or Category, mark read or handled, mark senders Known or Blocked, set the Vocabulary. Stored text is always data; every write names its Message explicitly.
- **Fit hints (D-101).** The Owner's own rules on Field answers (a money range at least X, a date before Y) tag a Message `fits` and may raise its suggested Priority, never above its cap. Thresholds are never shown to anyone.
- **His vocabulary, not the repo's (D-98).** Categories (each with a default Priority suggestion) and Tags are set through his Tools in production. The repo has a synthetic example set only.
- **Personal data, kept briefly (D-99).** Retention by state, a daily purge, logs without text, and Forget me reaching Antiphon.
- **The rules are pure Rust (D-24).** `antiphon-core` holds Message validation, the intake checklist, the triage output check, the priority policy and caps, the notification plan, duplicate and flood detection and the retention schedule, reaching the Worker as WASM through `antiphon-wasm`.

## How a Message flows

```
visitor's agent ──antiphon.intake──▶ which reason? ──▶ that reason's Intake form ──▶ ask the person ──▶ antiphon.send
   ──(elicitation: person reviews and accepts)──▶ stored (own Subject, limits, duplicates)
   ──▶ fixed acknowledgement + reference
Queue ──▶ Fit hints (Owner's rules) + Triage (Workers AI, JSON mode, no Tools; cap) ──▶ antiphon-core: Priority in effect
   ──▶ Notification plan: now (Urgent, High) | daily Digest (Normal) | inbox only (Low) | none (Spam)
   ──▶ Email Service binding locked to the Owner ──▶ Stephen
Stephen's client ──antiphon:read_private / write──▶ inbox, re-tag, handled, Known, Blocked
```

## Stories

| Id | Title | Tier | Depends on |
| --- | --- | --- | --- |
| ANT-0001 | Contact core: Message validation, intake, triage check, priority policy, notification plan, flood mode, retention | top | CTR-0001, ARP-0001 (both change `Cargo.lock`) |
| ANT-0002 | `antiphon-wasm` and the TS binding the Worker uses | mid (top plan review) | ANT-0001, CTR-0003, MOT-0001 |
| ANT-0003 | Antiphon Worker: intake, send and my_messages under `antiphon:send` | top | ANT-0002, MOT-0001 |
| ANT-0004 | Triage: the Queue consumer, Workers AI in JSON mode, the daily cap | top | ANT-0003 |
| ANT-0005 | Notifications: the Owner's email, Digests and flood mode | top | ANT-0004 |
| ANT-0006 | The Owner's switchboard Tools and the Vocabulary | top | ANT-0003, CTR-0005 |
| ANT-0007 | Retention, the daily purge and Antiphon's side of Forget me | top | ANT-0003, ANT-0006 |
| ANT-0008 | Antiphon behind Cadence on staging, deployed by the pipeline, with live checks | top | ANT-0005, ANT-0006, ANT-0007, CAD-0003, OPS-0003, FER-0007 |
| ANT-0009 | Antiphon on production, once Forget me reaches it (FU-093) | top | ANT-0008 |

ANT-0001 touches only its own crate and `Cargo.lock`, so it starts once ARP-0001, which also adds a crate, has merged. Production is ANT-0009, and the Owner's Tools need FER-0007 (his second factor) live. The real Vocabulary is set through his Tools in production after that.

## Tools (best guess; the plans settle them)

Public, `antiphon:send`:

| Tool | Arguments | Returns |
| --- | --- | --- |
| `antiphon.intake` | a partial Message | without a Category: the Categories to pick from; with one: its Intake form, the open Fields and its Closing line; stores nothing |
| `antiphon.send` | a Message with its Category's Answers | (after the person confirms the form, where supported) the acknowledgement with the Category's Closing line and the Message reference |
| `antiphon.my_messages` | none | the caller's own Messages: reference, sent, state (received, read, handled); refused for the shared chat Subject |

Every public answer carries Arpeggio's Source line and repository link (D-75's mechanics, reused).

Private (Owner only, D-96):

| Tool | Scope | Does |
| --- | --- | --- |
| `antiphon.inbox` | `antiphon:read_private` | Messages by Priority, Category, Tag and state, with stated sender, machine summary and why the Priority; never a Message's own text |
| `antiphon.message` | `antiphon:read_private` | one Message in full, labelled as the sender's words, with its Triage and Notifications; changes nothing; app-only once it has a view (FU-094) |
| `antiphon.senders` | `antiphon:read_private` | Known and Blocked senders by reference, with how many sends each block dropped |
| `antiphon.triage_set` | `antiphon:write` | set a Message's Category, Tags or Priority (by reference) |
| `antiphon.state_set` | `antiphon:write` | mark a Message read or handled (by reference) |
| `antiphon.sender_set` | `antiphon:write` | mark a Message's sender Known, Blocked or neither (by reference; the SubjectId never leaves Antiphon) |
| `antiphon.vocabulary`, `antiphon.vocabulary_set` | read_private, write | read or replace the Vocabulary (Categories with their Intake forms, Closing lines and Fit hints; Tags), with the revision it expects; the labels, help, options and Closing lines are public (D-446) |

## Trust boundaries

B13 (sender to Antiphon) and B14 (Antiphon to the Owner), both added to `development/threat-model.md` with this epic. The new abuse family is **Attention flooding and faked urgency**.

## Research behind the plan (2026-12-07; each story's plan refreshes it, D-42)

- MCP elicitation, spec 2026-07-28: form mode returns an `InputRequiredResult` the client answers on a retried request; clients must show which server asks and let the person review, change, decline or cancel; servers must bind the request to the user and must not ask for secrets in form mode. https://modelcontextprotocol.io/specification/2026-07-28/client/elicitation
- Cloudflare Email Service send bindings: `destination_address` limits a binding to one recipient, `allowed_destination_addresses` to a list; a recipient outside fails with `E_RECIPIENT_NOT_ALLOWED`; senders must be on an onboarded domain. https://developers.cloudflare.com/email-service/configuration/send-bindings/
- Workers AI JSON mode: `response_format` with `json_schema`; not guaranteed, fails with "JSON Mode couldn't be met", no streaming, a fixed list of supported models. https://developers.cloudflare.com/workers-ai/json-mode/
- OWASP Top 10 for LLM Applications (prompt injection, excessive agency, improper output handling) and the MCP security best practices: the reason Triage gets no Tools and Antiphon gets no outbound path to senders.

## Not in this epic

- A web contact page. Agents first (D-62): chat visitors send through Overture's send card (FU-091); a page only if that proves not enough.
- Replies sent by Antiphon, or any email to a sender (D-95; a relayed reply is FU-095).
- Attachments, files or links fetched from a Message. Antiphon fetches nothing.
- An inbox view in the Owner's client (MCP Apps): builds on the MUI epic (FU-094).
- Notification channels other than email until OQ-16 is answered.
- Routing rules beyond a Category's default suggestion (FU-097), and a weekly Digest for Low.
- What anyone has written, or Stephen's real Vocabulary. Data in production D1, never the repo (D-06, D-98, D-99).

## Contract needs

Elicitation passing through Cadence to a Motif and back (FU-090). The chat model Scope set and a narrow send method on `PublicChat` (FU-091). Fermata's signed `forget(subject)` request (FU-093). The Public scope set gains `antiphon:send`; `antiphon:read_private` and `antiphon:write` are Private (FU-092, CTR-0005). Tool annotations as in FU-011 (`readOnlyHint` on intake and my_messages; `destructiveHint: false`, `idempotentHint: false` on send).
