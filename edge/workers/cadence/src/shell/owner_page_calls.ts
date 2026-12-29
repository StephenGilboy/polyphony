// OwnerPageCalls (CAD-0014, D-429): how the site's own pages read and change
// the Owner's things for the signed-in Owner. A page names a call from
// Counterpoint's closed list and hands over the Owner session's cookie alone,
// `__Host-fermata-owner=<id>`. No argument names a Tool, a Scope, a Grant or
// a person. It has no route, and no Worker binds it yet.
//
// Three doors: `call` for every call of the list but two; `confirm` for the
// one that fixes a list and opens a Confirmation of it; `finish` for the one
// that carries out a Confirmation the Owner's code confirmed.
//
// In order, all within one deadline (the page's, or MOTIF_TIMEOUT_MS if that
// is less):
//   1. the cookie's shape: signed_out, before anything else is looked at;
//   2. the call's name or the Confirmation's kind, the arguments or the
//      reference, and the deadline: refused;
//   3. the environment and Cadence's config: unavailable;
//   4. Fermata's session(cookie), which also refuses in Lockdown, and that its
//      Subject is the configured Owner: signed_out, for a fault or a missing
//      binding too;
//   5. the per-Grant limit, on one count for these calls: busy;
//   6. the claim keys and this isolate's registry snapshot: unavailable;
//   7. couldCall: disabled, offline or unavailable. The state is told only
//      here, once the session is known good;
//   8. ownerPageCheckCall, then the Motif through sendCall, a write held to
//      its end (CAD-0013). No client is behind a page, so no forms.
//
// `confirm` then opens the Confirmation with Fermata from the Motif's own
// digest and counts, or passes on why the Motif couldn't fix the list.
//
// `finish` uses the Confirmation after step 7, so that nothing it could have
// known costs the Owner a code. Then, with what is left of the deadline:
// Lockdown is asked again, the registry's view is taken again, and
// carryOutCheckCall makes the call from Fermata's one answer. Until that is
// sent the answer is not_done, or the Motif's state. A fault of Fermata's
// looks like a refusal, so no answer says that a Confirmation wasn't used.
//
// The breaker /mcp shares gets an answer or a thrown call, and never a
// timeout (D-394). One log line a call: the door, the call's name from the
// list, the outcome and the Motif. Never the cookie, a reference, a digest,
// the arguments, the answer, a name that isn't in the list, or an error that
// repeats one.
import { WorkerEntrypoint } from "cloudflare:workers";
import { type AllowedCall, type CallFailure, type OwnerPageCallFacts, type OwnerPageContext, carryOutCall, confirmationWanted, isOwner, ownerPageCall, parseOwnerSubject } from "@polyphony/counterpoint";
import { chatRequestId } from "../domain/chat.ts";
import { isFormResult, mapAnswer } from "../domain/elicitation/answer.ts";
import { MIN_CARRY_OUT_MS, MOTIF_TIMEOUT_MS } from "../domain/limits.ts";
import { NOT_CALLABLE, OWNER_PAGE_COUNT, type OwnerPageAnswer, type OwnerPageConfirmAnswer, type OwnerPageRefusal, answerFits, isConfirmationReference, isOwnerCookie, isPlainCall, noAnswer, openedReference, ownerPageArgs, sessionSubject, usedAs } from "../domain/owner_page.ts";
import { isDeadline, lockdownAnswer } from "../domain/page_read.ts";
import type { McpCallResult } from "../domain/result.ts";
import { breakersFor, recordCall } from "./breakers.ts";
import { sendCall } from "./call_motif.ts";
import { checkGrantLimit } from "./grant_limit.ts";
import type { LateEnd } from "./held_write.ts";
import { keysFor } from "./keys.ts";
import { askLockdown } from "./lockdown.ts";
import { type CadenceOutcome, type RequestLog, newRequestLog, writeLateLine, writeRequestLog } from "./log.ts";
import { type WaitUntil, configFor } from "./mcp.ts";
import { type SnapshotView, snapshotFor } from "./registry/snapshot.ts";
import { within } from "./within.ts";

type Env = Record<string, unknown>;

/** What a page sent beside its cookie. Checked here: it comes from another Worker. */
export type OwnerPageRequest = { readonly name: unknown; readonly argsJson: unknown; readonly deadlineMs: unknown; readonly requestId: unknown };
/** The same for `finish`: the page's own kind of Confirmation, and the reference it came back with. */
export type OwnerPageFinish = { readonly kind: unknown; readonly reference: unknown; readonly deadlineMs: unknown; readonly requestId: unknown };

export type OwnerPageCallsOptions = {
  /** The longest a call may take, whatever the page asks for; MOTIF_TIMEOUT_MS otherwise. Tests shorten it. */
  readonly ceilingMs?: number;
  /** The least time left with which `finish` uses a Confirmation; MIN_CARRY_OUT_MS otherwise. Tests shorten it. */
  readonly minCarryOutMs?: number;
};

/** OwnerPageCalls' methods over an explicit env (the entrypoint passes its own). Each answers JSON in UTF-8. */
export type OwnerPageCallsCore = {
  /** Any call of the list but those that open or carry out a Confirmation: an OwnerPageAnswer. */
  call(env: Env, ctx: WaitUntil, cookie: unknown, request: OwnerPageRequest): Promise<Uint8Array>;
  /** A call that opens a Confirmation, and nothing else: an OwnerPageConfirmAnswer. */
  confirm(env: Env, ctx: WaitUntil, cookie: unknown, request: OwnerPageRequest): Promise<Uint8Array>;
  /** Uses a confirmed Confirmation, once, and carries out what it was opened for: an OwnerPageAnswer. */
  finish(env: Env, ctx: WaitUntil, cookie: unknown, request: OwnerPageFinish): Promise<Uint8Array>;
};

type Refused = { readonly answer: OwnerPageRefusal };

/** One call of a page's, from its start to its answer. */
type Visit = {
  readonly env: Env;
  readonly ctx: WaitUntil;
  readonly log: RequestLog;
  /** Ends it: what the page is told, and why on the log line. */
  readonly end: (answer: OwnerPageRefusal, reason: string, outcome?: CadenceOutcome) => Refused;
  /** Milliseconds left of the deadline: 0 until startClock took one. */
  readonly left: () => number;
  /** Takes the page's deadline, counted from the call's start; false for one that can't be a deadline. */
  readonly startClock: (deadlineMs: unknown) => boolean;
  /** How far it got, so that a fault is never told as "nothing changed" once something may have. */
  reached: "asking" | "using" | { readonly sent: OwnerPageCallFacts };
};

/** Asks Fermata's OwnerPages. A missing binding, a throw and no answer in time are all undefined. */
async function askFermata(env: Env, method: "session" | "openConfirmation" | "useConfirmation", args: readonly unknown[], timeoutMs: number): Promise<unknown> {
  const pages = env["FERMATA_OWNER_PAGES"] as Record<string, unknown> | null | undefined;
  if (pages === null || pages === undefined || typeof pages[method] !== "function") return undefined;
  // Called as a method on the binding: an RPC stub turns any other property access into a remote path.
  const binding = pages as Record<string, (...args: readonly unknown[]) => Promise<unknown>>;
  try {
    return await within(Promise.resolve().then(() => binding[method]?.(...args)), timeoutMs, "owner pages");
  } catch {
    return undefined;
  }
}

/** The configured Owner; undefined when there is none, and null for a setting that is no SubjectId, which is never read as "none". */
function ownerOf(env: Env): string | undefined | null {
  const setting = env["CADENCE_OWNER_SUBJECT_ID"];
  if (setting === undefined) return undefined;
  const owner = typeof setting === "string" ? parseOwnerSubject(setting) : null;
  return owner?.ok ? owner.value : null;
}

/** Names the call on the log line, from Counterpoint's list and never as it was sent. */
function nameCall(log: RequestLog, facts: OwnerPageCallFacts): void {
  log.method = facts.call;
  log.motif = facts.motif;
  log.tool = facts.tool;
}

/** The listed call a page named, or null. Counterpoint's error repeats the name it was given, so it is dropped here. */
function listedCall(log: RequestLog, name: unknown): OwnerPageCallFacts | null {
  const listed = typeof name === "string" ? ownerPageCall(name) : null;
  if (!listed?.ok) return null;
  nameCall(log, listed.value);
  return listed.value;
}

type Signer = Parameters<typeof sendCall>[4];
/** The Owner, known good for this call, and what Cadence signs with. */
type Admitted = { readonly context: OwnerPageContext; readonly signer: Signer };

/** Steps 3 to 6 but the registry: Cadence's config, the Owner's session, the limit and the keys. */
async function admit(v: Visit, cookie: string): Promise<Admitted | Refused> {
  const { env, end } = v;
  const environment = env["POLYPHONY_ENVIRONMENT"];
  if (environment !== "local" && environment !== "staging" && environment !== "production") return end("unavailable", "environment");
  const config = configFor(env);
  const owner = ownerOf(env);
  if (!config.ok || owner === null) return end("unavailable", "config");

  const answered = await askFermata(env, "session", [cookie], v.left());
  if (answered === undefined) return end("signed_out", "fermata_unavailable");
  const subject = sessionSubject(answered);
  if (subject === null) return end("signed_out", "session");
  const owns = isOwner(subject, owner);
  if (!owns.ok || !owns.value) return end("signed_out", "not_owner");

  const limit = await within(checkGrantLimit(env, OWNER_PAGE_COUNT), v.left(), "owner page limit").catch(() => null);
  if (limit === null || "unavailable" in limit) return end("unavailable", "grant_limit", "limit_unavailable");
  if (!limit.allowed) return end("busy", "grant_limit", "limited");

  const keys = await keysFor(env, config.value);
  if (!keys.ok) return end("unavailable", keys.reason);
  return { context: { issuer: config.value.issuer, subject, owner: owner ?? null, request: v.log.request_id }, signer: keys.signer };
}

type View = Extract<SnapshotView, { ok: true }>;
/** A Motif that a call could be made to at `now`, and all that Counterpoint's check of it reads. */
type Reachable = {
  readonly now: number;
  readonly motifs: View["routing"]["motifs"];
  readonly gate: Parameters<View["routing"]["motifs"]["couldCall"]>[2];
  readonly policy: View["policy"];
  readonly binding: string;
  readonly registryVersion: number;
};

/** The registry's view as it is now, and step 7: whether the call could be made. Fermata said just before that Lockdown is off, so the gate holds it off. */
async function reach(v: Visit, facts: OwnerPageCallFacts): Promise<Reachable | Refused> {
  const { env, end } = v;
  // A read of the registry this call starts outlives it, for whoever joined.
  const view = await snapshotFor(env, Date.now(), undefined, { waitMs: v.left(), onRead: (read) => v.ctx.waitUntil(read) });
  if (!view.ok) return end("unavailable", view.reason);
  const { snapshot, routing, policy } = view;
  const now = Math.floor(Date.now() / 1000);
  const gate = { lockedDown: false, snapshot: snapshot ?? undefined, breakers: breakersFor(env) };
  const could = routing.motifs.couldCall(facts.call, now, gate, policy);
  if (!could.ok) return end("unavailable", "could_call", "internal");
  if (could.value !== "yes") return end(NOT_CALLABLE[could.value], could.value);
  const binding = routing.bindingOf.get(facts.motif);
  if (binding === undefined || snapshot === null) return end("unavailable", "binding", "internal");
  return { now, motifs: routing.motifs, gate, policy, binding, registryVersion: snapshot.registry.version };
}

type Content = { readonly content: McpCallResult["content"] };

/** Sends the allowed call, and reads its answer. From here on a write may have been done. */
async function send(v: Visit, facts: OwnerPageCallFacts, to: Reachable, allowed: AllowedCall, args: unknown, signer: Signer, timeMs: number): Promise<Content | Refused> {
  const { env, ctx, log, end } = v;
  const sentAt = Date.now();
  const late = (e: LateEnd) => writeLateLine(env, log, e.ended === "answered" ? mapAnswer(e.text, false).outcome : e.ended, Date.now() - sentAt);
  const before = v.reached;
  v.reached = { sent: facts };
  const got = await sendCall(env, to.binding, allowed, args, signer, timeMs, null, null, null, facts.writes ? { execution: ctx, late } : null);
  if (got.got === "not_sendable" || got.got === "not_signed") return end(before === "using" ? "not_done" : "unavailable", got.got, "internal");
  const record = (failure: CallFailure | null) => recordCall(env, facts.motif, failure, Math.floor(Date.now() / 1000), to.registryVersion, to.policy);
  if (got.got === "failure") {
    if (got.failure === "Transport") record("Transport");
    return end(noAnswer(facts.writes, got.failure), got.failure === "Timeout" ? "deadline" : "transport", got.failure === "Timeout" ? "motif_timeout" : "motif_error");
  }
  record(null);
  if (!answerFits(got.text)) return end("failed", "answer_size", "bad_answer");
  const { result, outcome, reason } = mapAnswer(got.text, false);
  if (outcome !== "ok" || isFormResult(result)) return end("failed", reason ?? "answer", outcome);
  return { content: result.content };
}

/** Steps 3 to 8 for a call from the list, whose arguments are the page's. */
async function askMotif(v: Visit, cookie: string, facts: OwnerPageCallFacts, args: unknown): Promise<Content | Refused> {
  const admitted = await admit(v, cookie);
  if ("answer" in admitted) return admitted;
  const to = await reach(v, facts);
  if ("answer" in to) return to;
  const allowed = to.motifs.ownerPageCheckCall(admitted.context, facts.call, to.now, to.gate, to.policy);
  if (!allowed.ok) return v.end("unavailable", `claims:${allowed.error.type}`, "internal");
  const time = v.left();
  // Nothing was sent, so this is no "maybe", for a write either.
  if (time === 0) return v.end("slow", "deadline");
  return send(v, facts, to, allowed.value, args, admitted.signer, time);
}

async function runCall(v: Visit, cookie: unknown, request: OwnerPageRequest): Promise<OwnerPageAnswer> {
  if (!isOwnerCookie(cookie)) return v.end("signed_out", "cookie");
  const facts = listedCall(v.log, request.name);
  if (facts === null) return v.end("refused", "unknown_call");
  if (!isPlainCall(facts)) return v.end("refused", "needs_confirmation");
  const args = ownerPageArgs(request.argsJson);
  if (args === null) return v.end("refused", "arguments");
  if (!v.startClock(request.deadlineMs)) return v.end("refused", "deadline");
  const got = await askMotif(v, cookie, facts, args);
  return "answer" in got ? got : { answer: "ok", content: got.content };
}

async function runConfirm(v: Visit, cookie: unknown, request: OwnerPageRequest): Promise<OwnerPageConfirmAnswer> {
  if (!isOwnerCookie(cookie)) return v.end("signed_out", "cookie");
  const facts = listedCall(v.log, request.name);
  if (facts === null) return v.end("refused", "unknown_call");
  const kind = facts.opens ?? null;
  if (kind === null) return v.end("refused", "opens_nothing");
  const args = ownerPageArgs(request.argsJson);
  if (args === null) return v.end("refused", "arguments");
  if (!v.startClock(request.deadlineMs)) return v.end("refused", "deadline");
  const got = await askMotif(v, cookie, facts, args);
  if ("answer" in got) return got;

  // Its size was checked in `send`. Counterpoint reads it, and refuses a list that Fermata would.
  const [item, ...more] = got.content;
  const wanted = item !== undefined && more.length === 0 ? confirmationWanted(kind, item.text) : null;
  if (!wanted?.ok) return v.end("failed", "confirmation_wanted", "bad_answer");
  if (wanted.value.outcome === "not_fixed") {
    v.log.reason = "not_fixed";
    return { answer: "not_fixed", content: got.content };
  }
  const { digest, counts } = wanted.value;
  const opened = await askFermata(v.env, "openConfirmation", [cookie, kind, digest, counts], v.left());
  const reference = openedReference(opened);
  if (reference === null) return v.end("signed_out", opened === undefined ? "open_unanswered" : "open_refused");
  return { answer: "ok", reference, counts };
}

async function runFinish(v: Visit, cookie: unknown, request: OwnerPageFinish, minCarryOutMs: number): Promise<OwnerPageAnswer> {
  if (!isOwnerCookie(cookie)) return v.end("signed_out", "cookie");
  const { kind, reference } = request;
  const listed = typeof kind === "string" ? carryOutCall(kind) : null;
  if (typeof kind !== "string" || !listed?.ok) return v.end("refused", "unknown_kind");
  const facts = listed.value;
  nameCall(v.log, facts);
  if (!isConfirmationReference(reference)) return v.end("refused", "reference");
  if (!v.startClock(request.deadlineMs)) return v.end("refused", "deadline");

  const admitted = await admit(v, cookie);
  if ("answer" in admitted) return admitted;
  const before = await reach(v, facts);
  if ("answer" in before) return before;
  if (v.left() < minCarryOutMs) return v.end("slow", "deadline");

  // From here on the Confirmation may be used up, and nothing has been sent.
  v.reached = "using";
  const said = usedAs(kind, await askFermata(v.env, "useConfirmation", [cookie, kind, reference], v.left()));
  if (said === "refused") return v.end("refused", "use_refused");
  if (said === "unknown") return v.end("not_done", "use_unanswered");
  if (lockdownAnswer(await askLockdown(v.env, v.left())) !== "off") return v.end("not_done", "lockdown", "lockdown");
  const to = await reach(v, facts);
  const time = v.left();
  if (time === 0) return v.end("not_done", "deadline");
  if ("answer" in to) return to;
  const carry = to.motifs.carryOutCheckCall(admitted.context, said.used, to.now, to.gate, to.policy);
  if (!carry.ok) return v.end("not_done", `carry_out:${carry.error.type}`, "internal");
  const got = await send(v, facts, to, carry.value.call, JSON.parse(carry.value.argsJson), admitted.signer, time);
  return "answer" in got ? got : { answer: "ok", content: got.content };
}

/** What a page is told of a fault of Cadence's own, by how far the call got. */
function faultAnswer(reached: Visit["reached"]): OwnerPageRefusal {
  if (reached === "asking") return "unavailable";
  return reached === "using" ? "not_done" : noAnswer(reached.sent.writes, "Transport");
}

export function createOwnerPageCalls(options: OwnerPageCallsOptions = {}): OwnerPageCallsCore {
  const ceilingMs = options.ceilingMs ?? MOTIF_TIMEOUT_MS;
  const minCarryOutMs = options.minCarryOutMs ?? MIN_CARRY_OUT_MS;

  /** One call through any door: its clock, its answer as bytes, and its one log line. */
  async function visit(env: Env, ctx: WaitUntil, requestId: unknown, run: (v: Visit) => Promise<OwnerPageAnswer | OwnerPageConfirmAnswer>): Promise<Uint8Array> {
    const started = Date.now();
    let endsAt = started;
    const log = newRequestLog(chatRequestId(requestId, () => crypto.randomUUID()), "owner-page");
    const v: Visit = {
      env,
      ctx,
      log,
      end: (answer, reason, outcome = "refused") => {
        log.outcome = outcome;
        log.reason = reason;
        return { answer };
      },
      left: () => Math.max(0, endsAt - Date.now()),
      startClock: (deadlineMs) => {
        if (!isDeadline(deadlineMs)) return false;
        endsAt = started + Math.min(deadlineMs, ceilingMs);
        return true;
      },
      reached: "asking",
    };
    let answer: OwnerPageAnswer | OwnerPageConfirmAnswer;
    try {
      answer = await run(v);
    } catch (e) {
      log.error = e;
      answer = v.end(faultAnswer(v.reached), "exception", "internal");
    }
    log.outcome ??= "ok";
    log.duration_ms = Date.now() - started;
    writeRequestLog(env, log);
    // Bytes, as PublicChat's are: a string with any character past Latin-1 crosses a binding at two bytes a character.
    return new TextEncoder().encode(JSON.stringify(answer));
  }

  return {
    call: (env, ctx, cookie, request) => visit(env, ctx, request.requestId, (v) => runCall(v, cookie, request)),
    confirm: (env, ctx, cookie, request) => visit(env, ctx, request.requestId, (v) => runConfirm(v, cookie, request)),
    finish: (env, ctx, cookie, request) => visit(env, ctx, request.requestId, (v) => runFinish(v, cookie, request, minCarryOutMs)),
  };
}

const core = createOwnerPageCalls();

/** The entrypoint for Overture alone (CAD-0014). */
export class OwnerPageCalls extends WorkerEntrypoint<Env> {
  async call(cookie: string, name: string, argsJson: string, deadlineMs: number, requestId: string): Promise<Uint8Array> {
    return core.call(this.env, this.ctx, cookie, { name, argsJson, deadlineMs, requestId });
  }

  async confirm(cookie: string, name: string, argsJson: string, deadlineMs: number, requestId: string): Promise<Uint8Array> {
    return core.confirm(this.env, this.ctx, cookie, { name, argsJson, deadlineMs, requestId });
  }

  async finish(cookie: string, kind: string, reference: string, deadlineMs: number, requestId: string): Promise<Uint8Array> {
    return core.finish(this.env, this.ctx, cookie, { kind, reference, deadlineMs, requestId });
  }
}
