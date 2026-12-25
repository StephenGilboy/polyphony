# @polyphony/antiphon

Antiphon's switchboard rules for the Antiphon Worker (ANT-0002). Every rule is `antiphon-core`'s Rust, compiled to WASM (`crates/antiphon-wasm`, D-24, D-93); this package checks what it copies in, calls, and hands back frozen values. The Worker reads, calls these and writes. It never builds a value a rule depends on: no Priority, no Decision, no sender standing it didn't count from its own rows.

Import it by name, in the Worker only:

```ts
import { acceptMessage, triage, notify } from "@polyphony/antiphon";
```

Its `exports` has the `workerd` and `worker` conditions only; there is no Node entry. The raw bindings (`wasm/`, built by the gate's `edge-wasm` step and git-ignored) are never imported by path: the edge lint refuses it.

Every function returns `Result<T>`: `{ ok: true, value }` or `{ ok: false, error }`, where `error` is the binding's `BindingError` (generated from its JSON Schema) or `MalformedInput` (a wrong JS type or a lone surrogate) or `Internal` (the module trapped; it was reset and the next call works). Nothing throws and nothing logs.

## Call order, per Tool

**Send** (`antiphon.send`, ANT-0003):
1. `intake(vocabulary, partial)` while the visitor fills the form. Stores nothing.
2. `acceptMessage(vocabulary, message, sender)` with the request text unchanged. Store `stored` **exactly as answered** (it is the Stored Message's canonical text) beside `hash` and `duplicate_key`.
3. `acknowledgement(vocabulary, category, reference)` for the answer.

**Confirm** (when FU-090 lands): `confirmRequest(..)` gives a claim to sign with Web Crypto (D-25); on the retried call, verify the signature, insert the claim's nonce if absent, then `acceptConfirmed(vocabulary, verifiedClaim, message, reply, sender, now, nonceUsed)` with `nonceUsed` true when the nonce was already there (FU-098: insert-if-absent, never check-then-insert).

**Triage** (queue consumer, ANT-0004):
1. `triageSchema(vocabulary)` is the model's output schema.
2. `triage(vocabulary, stored, model, facts, policy)` with `model` as `{ output }` (the model's text, as it gave it) or `{ not_run: true }`. An output over `limits().model_output` bytes is never copied into WASM: this package sends `{ too_large: true }` for it, and the Message is Untriaged at Normal. `facts` is `{ standing, today }` for a verified sender and `{ today }` for a chat one. Store `stored_triage` exactly as answered; `decision` is for display and filtering columns only.

**Notify** (ANT-0005): `floodStep(state, arrivals, notify)` per window; `notify(vocabulary, stored, triage, reference, state, notify, now)` per triaged Message, sending `email` only when the plan is Immediate; `ownerEmail(..)` for each Digest line.

**Read back** (`my_message`, ANT-0003): `myMessage(stored, caller)` answers `NotYours` unless the caller is the stored sender.

**The Owner's Corrections and Marks** (ANT-0006): `correct(vocabulary, stored, previous, change)` answers the Stored correction to keep as given; `inEffect(stored, triage, correction)` says what a Message has now, with null for a record that isn't there. `standing(mark, handled)` gives `triage`'s facts. `markedSender(stored)` gives the SubjectId to keep a Mark under, for the store only, or `ChatSender`.

**What the Owner sees** (ANT-0006): `inboxEntry(stored, triage, correction)` is a row of the inbox, with no field for the request, the Answers or the Reply contact. `ownerView(vocabulary, stored, triage, correction)` is the whole Message for one opened Message: everything the sender typed is under `sender_words`, and `vocabulary` must be the version whose form it was answered on, or its Answers come back without labels.

**What a new Vocabulary publishes** (D-446): `publicChanges(previous, vocabulary)` checks the new one and answers `published`, everything `intake` shows that changed with its old and new text, and `forms`, each Category's form revision.

**Retention** (ANT-0007): `retentionCutoffs(today)` gives the minutes SQL deletes and hides by, and `deletionDay(arrived, handled, isHandled, spam)` the day one Message is due. Both take minutes the Worker stored, never a record, and are one schedule.

## Rules for the Worker

- **A verified sender comes only from Counterpoint's `Subject::verified()`** (FU-320). A chat call is always `{ chat: <session id> }`, never `verified`.
- **Keep stored values exactly as answered.** `stored` and `stored_triage` are read back by strict readers bound to their Message; any other spelling is `StoredInvalid`.
- **Never log a `sample`** (D-99). A `Refused` error's problems carry short, escaped fragments of the input; they go back to the sender about their own input and nowhere else.
- **Read the clock once per request.** `now` is minutes and `today` days since the Unix epoch, as JS numbers; Rust refuses anything that isn't a whole day or minute in range (`InvalidNumber`).
- Config text (the Vocabulary, the policy and notification configs) and request text go in as the bytes the Worker was given, never parsed and re-stringified (FU-075).

## Generated types

`src/generated/` comes from `crates/antiphon-core/schema/` and `crates/antiphon-wasm/schema/`. After a schema change: `pnpm run gen`. The gate's `edge-gen` step fails on any difference.

## Tests

`test/parity.test.ts` runs antiphon-wasm's shared fixture (`crates/antiphon-wasm/tests/fixtures/antiphon_parity.json`) in place inside workerd: the same envelope text from the raw build, and the same value or error from this package's function.
