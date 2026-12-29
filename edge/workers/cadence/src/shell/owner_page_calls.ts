// OwnerPageCalls (CAD-0014, D-429): how the site's own pages read and change
// the Owner's things for the signed-in Owner. A page names a call from
// Counterpoint's closed list and hands over the Owner session's cookie alone,
// `__Host-fermata-owner=<id>`. No argument names a Tool, a Scope, a Grant or
// a person. It has no route, and no Worker binds it yet.
//
// In order, all within one deadline (the page's, or MOTIF_TIMEOUT_MS if that
// is less):
//   1. the cookie's shape: signed_out, before anything else is looked at;
//   2. the call's name, the arguments and the deadline: refused;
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
// The breaker /mcp shares gets an answer or a thrown call, and never a
// timeout (D-394). One log line a call: the door, the call's name from the
// list, the outcome and the Motif. Never the cookie, the arguments, the
// answer, a name that isn't in the list, or an error that repeats one.
import { WorkerEntrypoint } from "cloudflare:workers";
import { type CallFailure, type OwnerPageCallFacts, isOwner, ownerPageCall, parseOwnerSubject } from "@polyphony/counterpoint";
import { chatRequestId } from "../domain/chat.ts";
import { isFormResult, mapAnswer } from "../domain/elicitation/answer.ts";
import { MOTIF_TIMEOUT_MS } from "../domain/limits.ts";
import { NOT_CALLABLE, OWNER_PAGE_COUNT, type OwnerPageAnswer, type OwnerPageRefusal, answerFits, isOwnerCookie, isPlainCall, noAnswer, ownerPageArgs, sessionSubject } from "../domain/owner_page.ts";
import { isDeadline } from "../domain/page_read.ts";
import { breakersFor, recordCall } from "./breakers.ts";
import { sendCall } from "./call_motif.ts";
import { checkGrantLimit } from "./grant_limit.ts";
import type { LateEnd } from "./held_write.ts";
import { keysFor } from "./keys.ts";
import { type CadenceOutcome, type RequestLog, newRequestLog, writeLateLine, writeRequestLog } from "./log.ts";
import { type WaitUntil, configFor } from "./mcp.ts";
import { snapshotFor } from "./registry/snapshot.ts";
import { within } from "./within.ts";

type Env = Record<string, unknown>;

/** What a page sent beside its cookie. Checked here: it comes from another Worker. */
export type OwnerPageRequest = { readonly name: unknown; readonly argsJson: unknown; readonly deadlineMs: unknown; readonly requestId: unknown };

export type OwnerPageCallsOptions = {
  /** The longest a call may take, whatever the page asks for; MOTIF_TIMEOUT_MS otherwise. Tests shorten it. */
  readonly ceilingMs?: number;
};

/** OwnerPageCalls' methods over an explicit env (the entrypoint passes its own). */
export type OwnerPageCallsCore = {
  /** Any call of the list but those that open or carry out a Confirmation: OwnerPageAnswer as JSON in UTF-8. */
  call(env: Env, ctx: WaitUntil, cookie: unknown, request: OwnerPageRequest): Promise<Uint8Array>;
};

/** Ends a call: what the page is told, and why on the log line. */
type End = (answer: OwnerPageRefusal, reason: string, outcome?: CadenceOutcome) => OwnerPageAnswer;

/** What Fermata says of the browser's session. A missing binding, a throw and no answer in time are all undefined. */
async function askSession(env: Env, cookie: string, timeoutMs: number): Promise<unknown> {
  const pages = env["FERMATA_OWNER_PAGES"] as { session?: unknown } | null | undefined;
  if (pages === null || pages === undefined || typeof pages.session !== "function") return undefined;
  // Called as a method on the binding: an RPC stub turns any other property access into a remote path.
  const binding = pages as { session(cookie: string): Promise<unknown> };
  try {
    return await within(Promise.resolve().then(() => binding.session(cookie)), timeoutMs, "owner session");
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

export function createOwnerPageCalls(options: OwnerPageCallsOptions = {}): OwnerPageCallsCore {
  const ceilingMs = options.ceilingMs ?? MOTIF_TIMEOUT_MS;

  /** Steps 1 to 8. `sent` is told the call once it is on its way, so that a fault after that is never told as "nothing changed". */
  async function run(env: Env, ctx: WaitUntil, cookie: unknown, request: OwnerPageRequest, log: RequestLog, end: End, sent: (facts: OwnerPageCallFacts) => void): Promise<OwnerPageAnswer> {
    const started = Date.now();
    if (!isOwnerCookie(cookie)) return end("signed_out", "cookie");
    const listed = typeof request.name === "string" ? ownerPageCall(request.name) : null;
    // Counterpoint's error repeats the name it was given, so it is dropped here.
    if (!listed?.ok) return end("refused", "unknown_call");
    const facts = listed.value;
    log.method = facts.call;
    log.motif = facts.motif;
    log.tool = facts.tool;
    if (!isPlainCall(facts)) return end("refused", "needs_confirmation");
    const args = ownerPageArgs(request.argsJson);
    if (args === null) return end("refused", "arguments");
    if (!isDeadline(request.deadlineMs)) return end("refused", "deadline");
    const endsAt = started + Math.min(request.deadlineMs, ceilingMs);
    const left = () => Math.max(0, endsAt - Date.now());

    const environment = env["POLYPHONY_ENVIRONMENT"];
    if (environment !== "local" && environment !== "staging" && environment !== "production") return end("unavailable", "environment");
    const config = configFor(env);
    const owner = ownerOf(env);
    if (!config.ok || owner === null) return end("unavailable", "config");

    const answered = await askSession(env, cookie, left());
    if (answered === undefined) return end("signed_out", "fermata_unavailable");
    const subject = sessionSubject(answered);
    if (subject === null) return end("signed_out", "session");
    const owns = isOwner(subject, owner);
    if (!owns.ok || !owns.value) return end("signed_out", "not_owner");

    const limit = await within(checkGrantLimit(env, OWNER_PAGE_COUNT), left(), "owner page limit").catch(() => null);
    if (limit === null || "unavailable" in limit) return end("unavailable", "grant_limit", "limit_unavailable");
    if (!limit.allowed) return end("busy", "grant_limit", "limited");

    const keys = await keysFor(env, config.value);
    if (!keys.ok) return end("unavailable", keys.reason);
    // A read of the registry this call starts outlives it, for whoever joined.
    const view = await snapshotFor(env, Date.now(), undefined, { waitMs: left(), onRead: (read) => ctx.waitUntil(read) });
    if (!view.ok) return end("unavailable", view.reason);
    const { snapshot, routing, policy } = view;
    const now = Math.floor(Date.now() / 1000);
    // Fermata's session refuses in Lockdown, so the gate holds it off.
    const gate = { lockedDown: false, snapshot: snapshot ?? undefined, breakers: breakersFor(env) };
    const could = routing.motifs.couldCall(facts.call, now, gate, policy);
    if (!could.ok) return end("unavailable", "could_call", "internal");
    if (could.value !== "yes") return end(NOT_CALLABLE[could.value], could.value);
    const context = { issuer: config.value.issuer, subject, owner: owner ?? null, request: log.request_id };
    const allowed = routing.motifs.ownerPageCheckCall(context, facts.call, now, gate, policy);
    if (!allowed.ok) return end("unavailable", `claims:${allowed.error.type}`, "internal");
    const binding = routing.bindingOf.get(facts.motif);
    if (binding === undefined || snapshot === null) return end("unavailable", "binding", "internal");
    const time = left();
    // Nothing was sent, so this is no "maybe", for a write either.
    if (time === 0) return end("slow", "deadline");

    const sentAt = Date.now();
    const late = (e: LateEnd) => writeLateLine(env, log, e.ended === "answered" ? mapAnswer(e.text, false).outcome : e.ended, Date.now() - sentAt);
    sent(facts);
    const got = await sendCall(env, binding, allowed.value, args, keys.signer, time, null, null, null, facts.writes ? { execution: ctx, late } : null);
    if (got.got === "not_sendable" || got.got === "not_signed" || got.got === "not_noticed") return end("unavailable", got.got, "internal");
    const record = (failure: CallFailure | null) => recordCall(env, facts.motif, failure, Math.floor(Date.now() / 1000), snapshot.registry.version, policy);
    if (got.got === "failure") {
      if (got.failure === "Transport") record("Transport");
      return end(noAnswer(facts.writes, got.failure), got.failure === "Timeout" ? "deadline" : "transport", got.failure === "Timeout" ? "motif_timeout" : "motif_error");
    }
    record(null);
    if (!answerFits(got.text)) return end("failed", "answer_size", "bad_answer");
    const { result, outcome, reason } = mapAnswer(got.text, false);
    if (outcome !== "ok" || isFormResult(result)) return end("failed", reason ?? "answer", outcome);
    return { answer: "ok", content: result.content };
  }

  return {
    async call(env, ctx, cookie, request) {
      const started = Date.now();
      const log = newRequestLog(chatRequestId(request.requestId, () => crypto.randomUUID()), "owner-page");
      const end: End = (answer, reason, outcome = "refused") => {
        log.outcome = outcome;
        log.reason = reason;
        return { answer };
      };
      let sent: OwnerPageCallFacts | null = null;
      let answer: OwnerPageAnswer;
      try {
        answer = await run(env, ctx, cookie, request, log, end, (facts) => (sent = facts));
      } catch (e) {
        log.error = e;
        const facts = sent as OwnerPageCallFacts | null;
        answer = end(facts === null ? "unavailable" : noAnswer(facts.writes, "Transport"), "exception", "internal");
      }
      log.outcome ??= "ok";
      log.duration_ms = Date.now() - started;
      writeRequestLog(env, log);
      // Bytes, as PublicChat's are: a string with any character past Latin-1 crosses a binding at two bytes a character.
      return new TextEncoder().encode(JSON.stringify(answer));
    },
  };
}

const core = createOwnerPageCalls();

/** The entrypoint for Overture alone (CAD-0014). */
export class OwnerPageCalls extends WorkerEntrypoint<Env> {
  async call(cookie: string, name: string, argsJson: string, deadlineMs: number, requestId: string): Promise<Uint8Array> {
    return core.call(this.env, this.ctx, cookie, { name, argsJson, deadlineMs, requestId });
  }
}
