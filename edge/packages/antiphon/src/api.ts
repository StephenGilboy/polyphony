// @polyphony/antiphon (ANT-0002): the switchboard's rules for the Antiphon
// Worker. Every decision is made in WASM by antiphon-core's own Rust (D-24,
// D-93); this file only checks what it copies in, calls, and wraps what
// comes back. The raw bindings are never exported: the package's `exports`
// lists only `.`, whose entry (src/worker.ts) loads the WASM and re-exports
// this file.
//
// - Request and config text goes into Rust unchanged: never JSON.parse'd and
//   re-stringified (FU-075). Wire inputs the Worker built from what it
//   counted (a sender, facts, flood and notification state, the model's
//   answer) are stringified once.
// - Stored values (a Stored Message, a Stored triage record) are the exact
//   text an earlier call answered, kept by the Worker and handed back as
//   given; Rust reads them with the core's strict readers.
// - Every string is checked before it is copied in: type, lone surrogates,
//   and its UTF-8 length against the cap Rust gives. Over a cap, the answer
//   is Rust's own (`oversized`), and the raw export is never called.
// - A model output over `limits().model_output` is never copied in: it
//   becomes `{"too_large": true}`, which Rust makes Untriaged at Normal.
// - Numbers (`now`, `today`, ...) must be JS numbers; Rust decides whether
//   each is a whole day or minute in range (`InvalidNumber`).
// - Values come back deep-frozen; nothing here logs.
import * as raw from "../wasm/antiphon_wasm.js";
import type { Accepted } from "./generated/accepted.ts";
import type { Acknowledgement } from "./generated/acknowledgement.ts";
import type { ConfirmRequest } from "./generated/confirm_request.ts";
import type { Corrected } from "./generated/corrected.ts";
import type { FactsWire } from "./generated/facts_wire.ts";
import type { FloodStep } from "./generated/flood_step.ts";
import type { FloodWire } from "./generated/flood_wire.ts";
import type { InboxEntry } from "./generated/inbox_entry.ts";
import type { InEffect } from "./generated/in_effect.ts";
import type { Intake, PublicCategory } from "./generated/intake.ts";
import type { Limits } from "./generated/limits.ts";
import type { Mark } from "./generated/mark.ts";
import type { ModelWire } from "./generated/model_wire.ts";
import type { MyMessage } from "./generated/my_message.ts";
import type { NotifyAnswer } from "./generated/notify_answer.ts";
import type { NotifyConfig } from "./generated/notify_config.ts";
import type { OwnerEmail } from "./generated/owner_email.ts";
import type { OwnerView } from "./generated/owner_view.ts";
import type { PolicyConfig } from "./generated/policy_config.ts";
import type { PublicChanges } from "./generated/public_changes.ts";
import type { RetentionCutoffs } from "./generated/retention_cutoffs.ts";
import type { SenderWire } from "./generated/sender_wire.ts";
import type { StateWire } from "./generated/state_wire.ts";
import type { TriageAnswer } from "./generated/triage_answer.ts";
import type { Vocabulary } from "./generated/vocabulary.ts";
import { MALFORMED, type Result, Runtime, fail, utf8Length } from "./runtime.ts";

export type { Accepted, Acknowledgement, ConfirmRequest, Corrected, FactsWire, FloodStep, FloodWire, InboxEntry, InEffect, Intake, Limits, Mark, ModelWire, MyMessage, OwnerView };
export type { NotifyAnswer, NotifyConfig, OwnerEmail, PolicyConfig, PublicCategory, PublicChanges, RetentionCutoffs, SenderWire, StateWire, TriageAnswer, Vocabulary };
export type { AntiphonError, Result } from "./runtime.ts";

const rt = new Runtime(raw);

/** The closed JSON Schema the Triage model is held to (`triageSchema`). */
export type TriageSchema = { readonly [key: string]: unknown };

/** JSON text of a plain value whose strings are all well-formed, or undefined. */
function json(value: unknown): string | undefined {
  let bad = false;
  let text: string | undefined;
  try {
    text = JSON.stringify(value, (_k, v: unknown) => {
      if (typeof v === "string" && !v.isWellFormed()) bad = true;
      return v;
    });
  } catch {
    return undefined;
  }
  return bad || typeof text !== "string" ? undefined : text;
}

/** A verified sender's standing, as `triage`'s facts take it. */
export type Standing = NonNullable<FactsWire["standing"]>;

/** An argument as it is copied in: text (or null, where it may be missing), a wire value, or a JS number or flag. */
type Arg = { text: unknown } | { maybeText: unknown } | { wire: unknown } | { number: unknown } | { maybeNumber: unknown } | { flag: unknown };

/**
 * Checks `args` (named as `exports.txt` names them) in order and runs
 * `call` with the values to copy in; the first problem is the answer and
 * the raw export is never called.
 */
function run<T>(entry: string, args: readonly (readonly [string, Arg])[], call: (values: readonly unknown[]) => string): Result<T> {
  const values: unknown[] = [];
  for (const [argument, a] of args) {
    if ("text" in a) {
      const problem = rt.check(a.text, entry, argument);
      if (problem) return fail(problem);
      values.push(a.text);
    } else if ("maybeText" in a) {
      const problem = a.maybeText === null ? undefined : rt.check(a.maybeText, entry, argument);
      if (problem) return fail(problem);
      values.push(a.maybeText ?? undefined);
    } else if ("wire" in a) {
      if (a.wire === null || typeof a.wire !== "object") return fail(MALFORMED);
      const text = json(a.wire);
      if (text === undefined) return fail(MALFORMED);
      const problem = rt.check(text, entry, argument);
      if (problem) return fail(problem);
      values.push(text);
    } else if ("number" in a) {
      if (typeof a.number !== "number") return fail(MALFORMED);
      values.push(a.number);
    } else if ("maybeNumber" in a) {
      if (a.maybeNumber !== null && typeof a.maybeNumber !== "number") return fail(MALFORMED);
      values.push(a.maybeNumber ?? undefined);
    } else {
      if (typeof a.flag !== "boolean") return fail(MALFORMED);
      values.push(a.flag);
    }
  }
  return rt.call<T>(() => call(values));
}

const s = (v: unknown): string => v as string;
const n = (v: unknown): number => v as number;
const maybe = (v: unknown): string | undefined => v as string | undefined;

/** Every cap, by raw entry point and argument, and the model output's (plain data). */
export function limits(): Limits {
  return rt.limits;
}

// ------------------------------------------------- the Vocabulary and the send

/** Checks the Owner's Vocabulary: the core's checked Vocabulary, or every problem. */
export function checkVocabulary(vocabulary: string): Result<Vocabulary> {
  return run("check_vocabulary", [["vocabulary", { text: vocabulary }]], (v) => raw.check_vocabulary(s(v[0])));
}

/** The Categories a visitor may choose from. */
export function publicCategories(vocabulary: string): Result<PublicCategory[]> {
  return run("public_categories", [["vocabulary", { text: vocabulary }]], (v) => raw.public_categories(s(v[0])));
}

/**
 * Checks a new Vocabulary and says what it makes public over `previous`, the
 * current one's text (null when none is set), and each form's revision.
 * `StoredInvalid` when `previous` can't be read.
 */
export function publicChanges(previous: string | null, vocabulary: string): Result<PublicChanges> {
  return run(
    "public_changes",
    [
      ["previous", { maybeText: previous }],
      ["vocabulary", { text: vocabulary }],
    ],
    (v) => raw.public_changes(maybe(v[0]), s(v[1])),
  );
}

/** Checks a partial Message (the request text): the next intake step. Stores nothing. */
export function intake(vocabulary: string, partial: string): Result<Intake> {
  return run(
    "intake",
    [
      ["vocabulary", { text: vocabulary }],
      ["partial", { text: partial }],
    ],
    (v) => raw.intake(s(v[0]), s(v[1])),
  );
}

/**
 * Checks a sent Message (the request text) from `sender`: the Stored
 * Message's text to keep exactly as answered, its hash and duplicate key.
 * A verified sender comes only from Counterpoint's `Subject::verified()`
 * (FU-320).
 */
export function acceptMessage(vocabulary: string, message: string, sender: SenderWire): Result<Accepted> {
  return run(
    "accept_message",
    [
      ["vocabulary", { text: vocabulary }],
      ["message", { text: message }],
      ["sender", { wire: sender }],
    ],
    (v) => raw.accept_message(s(v[0]), s(v[1]), s(v[2])),
  );
}

/** The fixed answer to a send of `category` with Message reference `reference`. */
export function acknowledgement(vocabulary: string, category: string, reference: string): Result<Acknowledgement> {
  return run(
    "acknowledgement",
    [
      ["vocabulary", { text: vocabulary }],
      ["category", { text: category }],
      ["reference", { text: reference }],
    ],
    (v) => raw.acknowledgement(s(v[0]), s(v[1]), s(v[2])),
  );
}

// ------------------------------------------------------------ after the send

/**
 * A claim to sign (Web Crypto, D-25) and the prefilled form for confirming
 * a Message. `nonce` is 16 random bytes in lower-case hex; `now` is minutes
 * since the Unix epoch, read once per request; `lifetime` in minutes.
 */
export function confirmRequest(vocabulary: string, message: string, sender: SenderWire, nonce: string, now: number, lifetime: number): Result<ConfirmRequest> {
  return run(
    "confirm_request",
    [
      ["vocabulary", { text: vocabulary }],
      ["message", { text: message }],
      ["sender", { wire: sender }],
      ["nonce", { text: nonce }],
      ["now", { number: now }],
      ["lifetime", { number: lifetime }],
    ],
    (v) => raw.confirm_request(s(v[0]), s(v[1]), s(v[2]), s(v[3]), n(v[4]), n(v[5])),
  );
}

/**
 * Checks a claim whose signature the Worker verified against the retried
 * call and stores the edited reply, Confirmed. `nonceUsed` is the result of
 * the Worker's insert-if-absent of the claim's nonce (FU-098): true when it
 * was already there.
 */
export function acceptConfirmed(
  vocabulary: string,
  verifiedClaim: string,
  message: string,
  reply: string,
  sender: SenderWire,
  now: number,
  nonceUsed: boolean,
): Result<Accepted> {
  return run(
    "accept_confirmed",
    [
      ["vocabulary", { text: vocabulary }],
      ["verified_claim", { text: verifiedClaim }],
      ["message", { text: message }],
      ["reply", { text: reply }],
      ["sender", { wire: sender }],
      ["now", { number: now }],
      ["nonce_used", { flag: nonceUsed }],
    ],
    (v) => raw.accept_confirmed(s(v[0]), s(v[1]), s(v[2]), s(v[3]), s(v[4]), n(v[5]), v[6] as boolean),
  );
}

/** The sender's own view of their Stored Message, or `NotYours`. */
export function myMessage(stored: string, caller: SenderWire): Result<MyMessage> {
  return run(
    "my_message",
    [
      ["stored", { text: stored }],
      ["caller", { wire: caller }],
    ],
    (v) => raw.my_message(s(v[0]), s(v[1])),
  );
}

/**
 * The minutes before which a Message is due on `today` (days since the Unix
 * epoch), for SQL to compare a column with. They need nothing of a Message,
 * so one whose text can't be read goes on its date like any other.
 */
export function retentionCutoffs(today: number): Result<RetentionCutoffs> {
  return run("retention_cutoffs", [["today", { number: today }]], (v) => raw.retention_cutoffs(n(v[0])));
}

/**
 * The day (since the Unix epoch) a Message is due to be deleted, from the
 * minutes it arrived, was last handled (null: never) and became Spam (null:
 * it isn't, or that wasn't recorded).
 */
export function deletionDay(arrived: number, handled: number | null, isHandled: boolean, spam: number | null): Result<number> {
  return run(
    "deletion_day",
    [
      ["arrived", { number: arrived }],
      ["handled", { maybeNumber: handled }],
      ["is_handled", { flag: isHandled }],
      ["spam", { maybeNumber: spam }],
    ],
    (v) => raw.deletion_day(n(v[0]), v[1] as number | undefined, v[2] as boolean, v[3] as number | undefined),
  );
}

// ------------------------------------------------- triage and notification

/** The closed JSON Schema the Triage model is held to, over this Vocabulary. */
export function triageSchema(vocabulary: string): Result<TriageSchema> {
  return run("triage_schema", [["vocabulary", { text: vocabulary }]], (v) => raw.triage_schema(s(v[0])));
}

/**
 * The model wire as it is copied in: an output over `limits().model_output`
 * UTF-8 bytes becomes `{"too_large": true}` and is never copied, and lone
 * surrogates in an output (hostile text, only ever checked) become U+FFFD.
 */
function modelWire(model: ModelWire): unknown {
  if (model === null || typeof model !== "object" || typeof model.output !== "string") return model;
  const output = model.output.toWellFormed();
  const over = utf8Length(output) > rt.limits.model_output;
  // Any key beside the output makes the wire Rust's InvalidWire {model},
  // over the cap or under it; an over-cap output is still never copied in.
  if (Object.keys(model).length !== 1) return { ...model, output: over ? "" : output };
  return over ? { too_large: true } : { output };
}

/**
 * Decides a Stored Message's Priority from the model's answer, once. Store
 * `stored_triage` exactly as answered; `decision` is for display and
 * filtering only.
 */
export function triage(vocabulary: string, stored: string, model: ModelWire, facts: FactsWire, policy: string): Result<TriageAnswer> {
  return run(
    "triage",
    [
      ["vocabulary", { text: vocabulary }],
      ["stored", { text: stored }],
      ["model", { wire: modelWire(model) }],
      ["facts", { wire: facts }],
      ["policy", { text: policy }],
    ],
    (v) => raw.triage(s(v[0]), s(v[1]), s(v[2]), s(v[3]), s(v[4])),
  );
}

/** One step of flood mode for `arrivals` Messages in the window. */
export function floodStep(state: FloodWire, arrivals: number, notify: string): Result<FloodStep> {
  return run(
    "flood_step",
    [
      ["state", { wire: state }],
      ["arrivals", { number: arrivals }],
      ["notify", { text: notify }],
    ],
    (v) => raw.flood_step(s(v[0]), n(v[1]), s(v[2])),
  );
}

/**
 * The notification plan for a Stored triage record, and the Owner's email
 * when it is Immediate. `now` in minutes since the Unix epoch.
 */
export function notify(vocabulary: string, stored: string, triage: string, reference: string, state: StateWire, notify: string, now: number): Result<NotifyAnswer> {
  return run(
    "notify",
    [
      ["vocabulary", { text: vocabulary }],
      ["stored", { text: stored }],
      ["triage", { text: triage }],
      ["reference", { text: reference }],
      ["state", { wire: state }],
      ["notify", { text: notify }],
      ["now", { number: now }],
    ],
    (v) => raw.notify(s(v[0]), s(v[1]), s(v[2]), s(v[3]), s(v[4]), s(v[5]), n(v[6])),
  );
}

/** The Owner's email about one Stored triage record, e.g. a Digest line. */
export function ownerEmail(vocabulary: string, stored: string, triage: string, reference: string): Result<OwnerEmail> {
  return run(
    "owner_email",
    [
      ["vocabulary", { text: vocabulary }],
      ["stored", { text: stored }],
      ["triage", { text: triage }],
      ["reference", { text: reference }],
    ],
    (v) => raw.owner_email(s(v[0]), s(v[1]), s(v[2]), s(v[3])),
  );
}

// ------------------------------------------- the Owner's Corrections and Marks

/**
 * Checks the Owner's change to a Stored Message (JSON text with at least one
 * of `priority`, `category` and `tags`) over an earlier Stored correction, or
 * null. Store `stored_correction` exactly as answered; the same text as
 * `previous` means nothing changed.
 */
export function correct(vocabulary: string, stored: string, previous: string | null, change: string): Result<Corrected> {
  return run(
    "correct",
    [
      ["vocabulary", { text: vocabulary }],
      ["stored", { text: stored }],
      ["previous", { maybeText: previous }],
      ["change", { text: change }],
    ],
    (v) => raw.correct(s(v[0]), s(v[1]), maybe(v[2]), s(v[3])),
  );
}

/**
 * The Priority, Category and Tags a Stored Message has now and who set each,
 * from its Stored triage record and Stored correction (null when there is none).
 */
export function inEffect(stored: string, triage: string | null, correction: string | null): Result<InEffect> {
  return run(
    "in_effect",
    [
      ["stored", { text: stored }],
      ["triage", { maybeText: triage }],
      ["correction", { maybeText: correction }],
    ],
    (v) => raw.in_effect(s(v[0]), maybe(v[1]), maybe(v[2])),
  );
}

/**
 * A Stored Message's row in the Owner's inbox. It has no field for the
 * request, the Answers or the Reply contact (D-96), so a list can show it.
 */
export function inboxEntry(stored: string, triage: string | null, correction: string | null): Result<InboxEntry> {
  return run(
    "inbox_entry",
    [
      ["stored", { text: stored }],
      ["triage", { maybeText: triage }],
      ["correction", { maybeText: correction }],
    ],
    (v) => raw.inbox_entry(s(v[0]), maybe(v[1]), maybe(v[2])),
  );
}

/**
 * A Stored Message in full, for the Owner only. `vocabulary` is the version
 * whose form it was answered on; with another, the Answers have no labels.
 */
export function ownerView(vocabulary: string, stored: string, triage: string | null, correction: string | null): Result<OwnerView> {
  return run(
    "owner_view",
    [
      ["vocabulary", { text: vocabulary }],
      ["stored", { text: stored }],
      ["triage", { maybeText: triage }],
      ["correction", { maybeText: correction }],
    ],
    (v) => raw.owner_view(s(v[0]), s(v[1]), maybe(v[2]), maybe(v[3])),
  );
}

/**
 * A verified sender's standing. `handled` is whether any of their earlier
 * Messages was marked handled while its Priority in effect isn't Spam (D-445).
 */
export function standing(mark: Mark, handled: boolean): Result<Standing> {
  return run(
    "standing",
    [
      ["mark", { text: mark }],
      ["handled", { flag: handled }],
    ],
    (v) => raw.standing(s(v[0]), v[1] as boolean),
  );
}

/**
 * The SubjectId a Mark set through this Stored Message is kept under, or
 * `ChatSender`. For the store only: no answer may show it (D-96).
 */
export function markedSender(stored: string): Result<string> {
  return run("marked_sender", [["stored", { text: stored }]], (v) => raw.marked_sender(s(v[0])));
}

/** Checks the priority policy config. */
export function checkPolicyConfig(policy: string): Result<PolicyConfig> {
  return run("check_policy_config", [["policy", { text: policy }]], (v) => raw.check_policy_config(s(v[0])));
}

/** Checks the notification config. */
export function checkNotifyConfig(notify: string): Result<NotifyConfig> {
  return run("check_notify_config", [["notify", { text: notify }]], (v) => raw.check_notify_config(s(v[0])));
}
