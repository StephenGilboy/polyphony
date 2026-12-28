// @polyphony/counterpoint (CTR-0003): Counterpoint's rules for Workers.
// Every decision is made in WASM by Counterpoint's own Rust (D-24); Web
// Crypto signs and verifies (D-25). The raw bindings are never exported:
// the package's `exports` lists only this file.
//
// `now` is a parameter everywhere, in Unix seconds. Read it once per request
// (a deployed Worker's clock moves only after I/O) and pass the same value to
// every call for that request (FU-111).
//
// Signing keys are a private JWK (kty OKP, crv Ed25519, d and x) plus a key
// id, held in a secret: Web Crypto can't import a raw Ed25519 private key.
import * as raw from "../wasm/counterpoint_wasm.js";
import wasmModule from "../wasm/counterpoint_wasm_bg.wasm";
import type { AccessIdentity } from "./generated/access_identity.ts";
import type { CallContext } from "./generated/call_context.ts";
import type { ChatCallContext } from "./generated/chat_call_context.ts";
import type { PageCallContext } from "./generated/page_call_context.ts";
import type { MotifHealth } from "./generated/motif_health.ts";
import type { IsolateBreakers } from "./generated/motif_health_breakers.ts";
import type { SnapshotUse } from "./generated/motif_health_snapshot_use.ts";
import type { CallFailure } from "./generated/motif_health_call_failure.ts";
import type { HealthEvent, ProbeOutcome } from "./generated/motif_health_event.ts";
import type { HealthPolicy } from "./generated/motif_health_policy.ts";
import type { Lifetimes } from "./generated/lifetimes.ts";
import type { LinkState } from "./generated/link_state.ts";
import type { ConfirmationPage } from "./generated/confirmation_page.ts";
import type { ConfirmationWanted } from "./generated/confirmation_wanted.ts";
import type { CouldCall } from "./generated/could_call.ts";
import type { OwnerPageCallFacts } from "./generated/owner_page_call_facts.ts";
import type { OwnerPageContext } from "./generated/owner_page_context.ts";
import type { ConfirmationStep } from "./generated/confirmation_step.ts";
import type { LockdownRequest } from "./generated/lockdown_request.ts";
import type { LockdownState } from "./generated/lockdown_state.ts";
import type { LockdownSwitch } from "./generated/lockdown_switch.ts";
import type { LockdownVerdict } from "./generated/lockdown_verdict.ts";
import type { CodeDecision } from "./generated/owner_code_decision.ts";
import type { OwnerAttempt } from "./generated/owner_attempt.ts";
import type { OwnerTotpSource } from "./generated/owner_totp_source.ts";
import type { HeldRequestState } from "./generated/held_request_state.ts";
import type { InboxTry } from "./generated/inbox_try.ts";
import type { OwnerCodeUse } from "./generated/owner_code_use.ts";
import type { OwnerProof } from "./generated/owner_proof.ts";
import type { RequestBegan } from "./generated/request_began.ts";
import type { PanelAnswerCheck } from "./generated/panel_answer.ts";
import type { PanelOutcome } from "./generated/panel_outcome.ts";
import type { PanelOutcomeInput } from "./generated/panel_outcome_input.ts";
import type { PanelPolicy } from "./generated/panel_policy.ts";
import type { PageBlocks } from "./generated/panel_page_blocks.ts";
import type { PagePlan, PanelArgs, PanelRead } from "./generated/panel_page_plan.ts";
import type { ViewerTier } from "./generated/panel_viewer_tier.ts";
import type { BackupDecision } from "./generated/owner_backup_decision.ts";
import type { BackupFound } from "./generated/owner_backup_found.ts";
import type { OwnerCodeKind } from "./generated/owner_code_kind.ts";
import type { SubjectKind } from "./generated/subject_kind.ts";
import type { SubjectRetention } from "./generated/subject_retention.ts";
import type { ForgetAllowed } from "./generated/forget_allowed.ts";
import type { RetentionRecord } from "./generated/retention_record.ts";
import type { ProbeAnswer } from "./generated/motif_health_probe_answer.ts";
import type { Registry, Transition } from "./generated/motif_health_registry.ts";
import type { MotifStatus } from "./generated/motif_health_status.ts";
import type { Release } from "./generated/release.ts";
import type { ScopeClaims } from "./generated/scope_claims.ts";
import type { ScopeRequest } from "./generated/scope_request.ts";
import type { ScopeSet } from "./generated/scope_set.ts";
import type { ToolManifest, ToolSpec, ViewSpec } from "./generated/tool_manifest.ts";
import type { ToolResult as AnyToolResult } from "./generated/tool_result.ts";
import type { FormRequest, InputRequired } from "./generated/input_required.ts";
import type { Answers } from "./generated/elicit_answers.ts";
import type { ElicitResponse } from "./generated/elicit_response.ts";
import type { RetryInput } from "./generated/elicit_retry_input.ts";
import type { UiResource } from "./generated/ui_resource.ts";
import { utf8Length } from "@polyphony/wasm-runtime";
import { type CounterpointError, Live, MALFORMED, type Result, Runtime, deepFreeze, fail } from "./runtime.ts";

export type { AccessIdentity } from "./generated/access_identity.ts";
export type { CallContext } from "./generated/call_context.ts";
export type { ChatCallContext } from "./generated/chat_call_context.ts";
export type { OwnerPageContext } from "./generated/owner_page_context.ts";
export type { OwnerPageCallFacts } from "./generated/owner_page_call_facts.ts";
export type { ConfirmationWanted } from "./generated/confirmation_wanted.ts";
export type { CouldCall } from "./generated/could_call.ts";
export type { PageCallContext } from "./generated/page_call_context.ts";
export type { ScopeRequest } from "./generated/scope_request.ts";
export type { ScopeClaims } from "./generated/scope_claims.ts";
export type { Scope, ScopeSet } from "./generated/scope_set.ts";
export type { ToolAnnotations, ToolManifest, ToolSpec, ToolUi, ViewSpec } from "./generated/tool_manifest.ts";
export type { Release } from "./generated/release.ts";
export type { UiResource } from "./generated/ui_resource.ts";
export type { ToolName } from "./generated/tool_name.ts";
export type { AnyToolResult };
/**
 * What a Motif returns for a Tool call that completes: `ok` or `err`. Every
 * Motif's handlers answer with this; one that asks the person for input
 * (CTR-0010, MCP 2026-07-28 input-required results) answers with
 * AnyToolResult, whose third kind is `input_required`.
 */
export type ToolResult = Exclude<AnyToolResult, { kind: "input_required" }>;
export type { InputRequired, FormRequest, FormField, ChoiceOption } from "./generated/input_required.ts";
export type { Answers, AnswerValue } from "./generated/elicit_answers.ts";
export type { ElicitResponse } from "./generated/elicit_response.ts";
export type { RetryInput } from "./generated/elicit_retry_input.ts";
export type { CounterpointError, Result } from "./runtime.ts";
export type { MotifHealth, MotifState, Reason } from "./generated/motif_health.ts";
export type { IsolateBreaker, IsolateBreakers, OpenBreaker } from "./generated/motif_health_breakers.ts";
export type { SnapshotUse } from "./generated/motif_health_snapshot_use.ts";
/** How usable an isolate's registry snapshot is (CAD-0007). */
export type SnapshotFreshness = SnapshotUse["freshness"];
export type { CallFailure } from "./generated/motif_health_call_failure.ts";
export type { HealthEvent, ProbeOutcome } from "./generated/motif_health_event.ts";
export type { HealthPolicy } from "./generated/motif_health_policy.ts";
export type { Lifetimes } from "./generated/lifetimes.ts";
export type { LinkState } from "./generated/link_state.ts";
export type { ConfirmationKind } from "./generated/confirmation_kind.ts";
export type { ConfirmationPage } from "./generated/confirmation_page.ts";
export type { ConfirmationStep } from "./generated/confirmation_step.ts";
export type { LockdownRequest } from "./generated/lockdown_request.ts";
export type { LockdownState } from "./generated/lockdown_state.ts";
export type { LockdownSwitch } from "./generated/lockdown_switch.ts";
export type { LockdownVerdict } from "./generated/lockdown_verdict.ts";
export type { CodeDecision } from "./generated/owner_code_decision.ts";
export type { OwnerAttempt } from "./generated/owner_attempt.ts";
export type { OwnerTotpSource } from "./generated/owner_totp_source.ts";
export type { HeldRequestState } from "./generated/held_request_state.ts";
export type { InboxTry } from "./generated/inbox_try.ts";
export type { OwnerCodeUse } from "./generated/owner_code_use.ts";
export type { OwnerProof } from "./generated/owner_proof.ts";
export type { RequestBegan } from "./generated/request_began.ts";
export type { BackupDecision } from "./generated/owner_backup_decision.ts";
export type { BackupFound } from "./generated/owner_backup_found.ts";
export type { OwnerCodeKind } from "./generated/owner_code_kind.ts";
export type { SubjectKind } from "./generated/subject_kind.ts";
export type { SubjectRetention } from "./generated/subject_retention.ts";
export type { ForgetAllowed } from "./generated/forget_allowed.ts";
export type { RetentionRecord } from "./generated/retention_record.ts";
export type { ProbeAnswer } from "./generated/motif_health_probe_answer.ts";
export type { HistoryEntry, OwnerVia, Registry, Transition } from "./generated/motif_health_registry.ts";
export type { MotifStatus, StatusDetail } from "./generated/motif_health_status.ts";
export type { PageBlock, PageBlocks } from "./generated/panel_page_blocks.ts";
export type { ArgValue, PagePlan, PanelArgs, PanelRead, PlanItem } from "./generated/panel_page_plan.ts";
export type { ViewerTier } from "./generated/panel_viewer_tier.ts";
export type { PanelAnswer, PanelAnswerCheck, PanelAnswerRefusal } from "./generated/panel_answer.ts";
export type { PanelOutcome } from "./generated/panel_outcome.ts";
export type { CopyAge, PanelOutcomeInput } from "./generated/panel_outcome_input.ts";
export type { PanelPolicy } from "./generated/panel_policy.ts";
/** What the page read got for a Panel (CTR-0009): Answered, Refused, Opaque, Failed or NotRead. */
export type ReadResult = PanelOutcomeInput["read"];
/** Where a Panel is shown: on a composed page or its kind's own page. */
export type PanelOn = PanelOutcomeInput["on"];

raw.initSync({ module: wasmModule });
const rt = new Runtime(raw);

/** The Contract version this build of Counterpoint speaks. */
export const CONTRACT_VERSION: string = rt.limits.contract_version;
/** Failed Owner codes in an hour that lock every release (D-34), for a storage guard that must hold the same limit. */
export const MAX_FAILED_CODES: number = rt.limits.max_failed_codes;
/** How long a Pending owner grant waits for a code, in seconds (D-34): its cookie's Max-Age and the storage guard's cutoff. */
export const PENDING_LIFETIME_SECS: number = rt.limits.pending_lifetime_secs;
/** The longest an Owner session lives, in seconds (D-426), for the privacy page and the storage guard. */
export const OWNER_SESSION_SECS: number = rt.limits.owner_session_secs;
/** How long an Owner session may go unused, in seconds (D-426). */
export const OWNER_SESSION_IDLE_SECS: number = rt.limits.owner_session_idle_secs;
/** Codes in a backup set (D-36), for the shell that makes them. */
export const BACKUP_SET_SIZE: number = rt.limits.backup_set_size;
/** Characters in a backup code (D-36): 16 base32 characters, 80 bits. */
export const BACKUP_CODE_CHARS: number = rt.limits.backup_code_chars;
/** Characters in the code mailed before a new authenticator or new backup codes (D-441), for the shell that draws it. */
export const INBOX_CODE_CHARS: number = rt.limits.inbox_code_chars;
/** Inbox codes tried for one Held owner request (D-441), for the storage guard that counts them. */
export const MAX_INBOX_TRIES: number = rt.limits.max_inbox_tries;
/** Mails sent for one Held owner request, the first included (D-441), for the storage guard that counts them. */
export const MAX_INBOX_MAILS: number = rt.limits.max_inbox_mails;
/** The most bytes of Page Blocks' JSON checkPageBlocks, checkPageBlocksText and planPage read, and of a Panel's arguments copyKey reads (CTR-0009). */
export const MAX_PAGE_BLOCKS_BYTES: number = rt.limits.max_page_blocks_bytes;
/** The largest byte cap of any Panel kind's answer (CTR-0009): checkPanelAnswer replaces a longer text before copying it into WASM. */
export const MAX_PANEL_ANSWER_BYTES: number = rt.limits.max_panel_answer_bytes;
/** The longest probe timeout a Health policy may set, in milliseconds: half of Cadence's one-minute Cron Trigger (CAD-0006, D-390). HealthPolicy validation refuses more. */
export const MAX_PROBE_TIMEOUT_MS: number = rt.limits.max_probe_timeout_ms;
/** The most bytes of an input-required Tool result's JSON (CTR-0010): checkInputRequired and mcpInputRequired refuse a longer text before copying it into WASM. */
export const MAX_INPUT_REQUIRED_BYTES: number = rt.limits.max_input_required_bytes;
/** The most bytes of a retried call's inputResponses as JSON (CTR-0010), and of one response or a request's _meta handed to checkAnswers or formElicitationDeclared. */
export const MAX_RETRY_BYTES: number = rt.limits.max_retry_bytes;

/** The longest Release file checkRelease reads, in bytes (KIT-0001). */
export const MAX_RELEASE_BYTES: number = rt.limits.max_release_bytes;

const encoder = new TextEncoder();

function ok<T>(value: T): Result<T> {
  return Object.freeze({ ok: true, value });
}

function firstProblem(...problems: (CounterpointError | undefined)[]): CounterpointError | undefined {
  return problems.find((p) => p !== undefined);
}

function isTime(x: unknown): x is number {
  return typeof x === "number";
}

/** JSON text of a plain value whose strings are all well-formed, or undefined. */
function json(value: unknown): string | undefined {
  let bad = false;
  const text = JSON.stringify(value, (_k, v: unknown) => {
    if (typeof v === "string" && !v.isWellFormed()) bad = true;
    return v;
  });
  return bad || typeof text !== "string" ? undefined : text;
}

// ----------------------------------------------------------- manifests

// The values this package returns (parsed manifests, key sets, signers,
// verified claims) are plain frozen objects made by module-private factories.
// Their state lives in module-private WeakMaps keyed by the object, and the
// brand check is membership there. So there is no class to reach: a returned
// value's prototype is Object.prototype, whose constructor makes only unbranded
// objects, and there is no static, constructor or subclass that could make or
// read a branded one (Reflect.construct, `class extends` and Symbol.species
// have nothing of ours to work on). Object.create from a returned value, or a
// copy of one, is not in the map either. No raw WASM handle (nor the Live that
// holds it) is reachable from a returned value.

/** The brand: an object is ours only if the factory put it in `map`. */
function stateOf<S>(map: WeakMap<object, S>, o: unknown): S | undefined {
  return o !== null && typeof o === "object" ? map.get(o) : undefined;
}

const manifests = new WeakMap<object, Live<raw.Manifest>>();

function makeParsedManifest(manifest: ToolManifest, live: Live<raw.Manifest>): ParsedManifest {
  const o: ParsedManifest = Object.freeze({ manifest: deepFreeze(manifest) });
  manifests.set(o, live);
  return o;
}

/** A Tool manifest Counterpoint accepted (`parseManifest`). */
export type ParsedManifest = { readonly manifest: ToolManifest };

/** Parses a Tool manifest with Counterpoint's `ToolManifest::from_json` (size and depth limits included). */
export function parseManifest(manifestJson: string): Result<ParsedManifest> {
  const problem = rt.check(manifestJson, "manifest");
  if (problem) return fail(problem);
  const live = rt.live(() => new raw.Manifest(manifestJson));
  const r = rt.call<ToolManifest>(() => live.get().status());
  return r.ok ? ok(makeParsedManifest(r.value, live)) : r;
}

/** The Tools of `manifests` (JSON text each) that the OAuth scope string `scopes` allows. */
export function visibleTools(manifests: readonly string[], scopes: string): Result<ToolSpec[]> {
  if (!Array.isArray(manifests)) return fail(MALFORMED);
  const copy = [...manifests] as unknown[];
  const problem = firstProblem(...copy.map((m) => rt.check(m, "manifest")), rt.check(scopes));
  if (problem) return fail(problem);
  return rt.call(() => raw.visible_tools(copy as string[], scopes));
}

// ------------------------------------------------------ Release files

/**
 * Checks a Release file, what a Motif from another repository asks for
 * (D-406), and answers the checked Release with its fingerprint, the SHA-256
 * of these exact bytes, or the first rule it breaks and where. Pass the
 * file's bytes as they were fetched, never text: decoding may drop a byte
 * order mark or replace a broken character, and then another file would be
 * judged. The words in it are its author's: escape them where they are shown.
 */
export function checkRelease(bytes: Uint8Array): Result<Release> {
  const problem = rt.checkRelease(bytes);
  if (problem) return fail(problem);
  const copy = new Uint8Array(bytes);
  return rt.call(() => raw.check_release(copy));
}

// --------------------------------------------------------- call rules

/** The Motif id a binding name stands for (`MOTIF_ECHO` is `echo`). */
export function motifForBinding(name: string): Result<string> {
  const problem = rt.check(name);
  return problem ? fail(problem) : rt.call(() => raw.motif_for_binding(name));
}

/** D-09's interval in seconds: a Grant's last use is written at most this often (Counterpoint's own constant). */
export const LAST_USED_INTERVAL_SECS: number = raw.last_used_interval_secs();

/** Whether last-used is due again (at most once a minute, D-09). */
export function lastUsedDue(lastWritten: number | undefined, now: number): Result<boolean> {
  if ((lastWritten !== undefined && !isTime(lastWritten)) || !isTime(now)) return fail(MALFORMED);
  return rt.call(() => raw.last_used_due(lastWritten, now));
}

/**
 * A Tool call Counterpoint allowed (its `AllowedCall`, D-409): which Motif,
 * which Tool, and when its claims will expire, in Unix seconds. It isn't
 * claims and signClaims refuses it: claimsFor makes them from the texts the
 * call is sent with. Only checkCall and its siblings give one.
 */
export type AllowedCall = { readonly motif: string; readonly tool: string; readonly expiresAt: number };

/** What is read of an allowed call here; the rest is claimsFor's to hand back to Counterpoint. */
type AllowedState = { readonly audience: string; readonly tool: string; readonly expires_at: number };
/** Each allowed call as Counterpoint wrote it, for claimsFor. */
const allowedCalls = new WeakMap<object, string>();

function allowed(r: Result<AllowedState>): Result<AllowedCall> {
  if (!r.ok) return r;
  const { audience, tool, expires_at } = r.value;
  const o: AllowedCall = Object.freeze({ motif: audience, tool, expiresAt: expires_at });
  allowedCalls.set(o, JSON.stringify(r.value));
  return ok(o);
}

/** Bound Motifs at the Gateway: one accepted manifest per Motif binding. */
export class BoundMotifs {
  readonly #accepted: [string, string][] = [];
  /** The snapshot this table was built from (fromSnapshot), replayed after a reset. */
  #snapshot: [string, string, string] | undefined;
  readonly #live: Live<raw.Bound>;

  /** This instance's handle, or undefined for a receiver the constructor didn't make. */
  static #of(o: unknown): Live<raw.Bound> | undefined {
    return o !== null && typeof o === "object" && #live in o ? (o as BoundMotifs).#live : undefined;
  }

  constructor() {
    this.#live = rt.live(() => {
      const bound = new raw.Bound();
      const snap = this.#snapshot;
      if (snap !== undefined) bound.from_snapshot(snap[0], snap[1], snap[2]);
      for (const [binding, manifest] of this.#accepted) bound.accept_manifest(binding, manifest);
      return bound;
    });
  }

  /**
   * The routing table an isolate builds from its registry snapshot
   * (CAD-0007, D-392): for each Motif id in `bound` (the Motifs the env
   * binds), the stored text in `manifests` (Motif id to text) is accepted
   * only when its digest equals the registry's and Counterpoint accepts it.
   * Counterpoint decides; `leftOut` names the Motifs it left out, for the
   * log. A Motif the registry holds no digest for is simply absent.
   */
  static fromSnapshot(registry: Registry, manifests: Readonly<Record<string, string>>, bound: readonly string[]): Result<{ motifs: BoundMotifs; leftOut: string[] }> {
    const r = objectText(registry);
    if (r === undefined || manifests === null || typeof manifests !== "object" || Array.isArray(manifests) || !Array.isArray(bound)) return fail(MALFORMED);
    const entries = Object.entries(manifests) as [string, unknown][];
    const ids = [...bound] as unknown[];
    const problem = firstProblem(...entries.map(([m]) => rt.check(m)), ...ids.map((m) => rt.check(m)));
    if (problem) return fail(problem);
    // A text that can't go to Rust (over the manifest limit, not well-formed) counts as missing,
    // so Rust leaves out only that Motif, as it would any text it can't accept.
    const texts = entries.filter(([, t]) => !rt.check(t, "manifest"));
    const m = json(Object.fromEntries(texts));
    const b = json(ids);
    if (m === undefined || b === undefined) return fail(MALFORMED);
    const out = new BoundMotifs();
    const built = rt.call<{ left_out: string[] }>(() => out.#live.get().from_snapshot(r, m, b));
    if (!built.ok) return built;
    out.#snapshot = [r, m, b];
    return ok({ motifs: out, leftOut: built.value.left_out });
  }

  /** Binds a Tool manifest to the Motif its binding name stands for. A refusal binds nothing. */
  acceptManifest(binding: string, manifestJson: string): Result<null> {
    const live = BoundMotifs.#of(this);
    if (live === undefined) return fail(MALFORMED);
    const problem = firstProblem(rt.check(binding), rt.check(manifestJson, "manifest"));
    if (problem) return fail(problem);
    const r = rt.call<null>(() => live.get().accept_manifest(binding, manifestJson));
    if (r.ok) this.#accepted.push([binding, manifestJson]);
    return r;
  }

  /** The Tools of every bound Motif that the OAuth scope string allows. */
  visibleTools(scopes: string): Result<ToolSpec[]> {
    const live = BoundMotifs.#of(this);
    if (live === undefined) return fail(MALFORMED);
    const problem = rt.check(scopes);
    return problem ? fail(problem) : rt.call(() => live.get().visible_tools(scopes));
  }

  /** The Motif and spec a Tool name routes to, and whether calling the Tool may change something (D-404; never an access rule). */
  route(toolName: string): Result<{ motif: string; tool: ToolSpec; may_write: boolean }> {
    const live = BoundMotifs.#of(this);
    if (live === undefined) return fail(MALFORMED);
    const problem = rt.check(toolName);
    return problem ? fail(problem) : rt.call(() => live.get().route(toolName));
  }

  /** The allowed call for calling `toolName` (a name, never a spec) in this call context at `now`; claimsFor makes its claims. */
  claimsForCall(ctx: CallContext, toolName: string, now: number): Result<AllowedCall> {
    const live = BoundMotifs.#of(this);
    const ctxJson = ctx !== null && typeof ctx === "object" ? json(ctx) : undefined;
    if (live === undefined || ctxJson === undefined || !isTime(now)) return fail(MALFORMED);
    const problem = firstProblem(rt.check(toolName), rt.check(ctxJson));
    if (problem) return fail(problem);
    return allowed(rt.call<AllowedState>(() => live.get().claims_for_call(ctxJson, toolName, now)));
  }

  /**
   * The allowed call for calling `toolName` from the public chat
   * (D-198): the Subject is the chat Subject, and a context holding a Scope
   * the chat Subject may not hold (anything beyond the Public scope set) is
   * refused before routing.
   */
  chatClaimsForCall(ctx: ChatCallContext, toolName: string, now: number): Result<AllowedCall> {
    const live = BoundMotifs.#of(this);
    const ctxJson = ctx !== null && typeof ctx === "object" ? json(ctx) : undefined;
    if (live === undefined || ctxJson === undefined || !isTime(now)) return fail(MALFORMED);
    const problem = firstProblem(rt.check(toolName), rt.check(ctxJson));
    if (problem) return fail(problem);
    return allowed(rt.call<AllowedState>(() => live.get().chat_claims_for_call(ctxJson, toolName, now)));
  }

  /**
   * The one call check (CTR-0007, D-60) for calling `toolName` in this call
   * context at `now`: Lockdown, routing, Scope, then availability (the
   * registry snapshot and when it was read, and this isolate's breakers),
   * under `policy`. The allowed call, when it passes, is claimsForCall's.
   */
  checkCall(ctx: CallContext, toolName: string, now: number, gate: CallGate, policy: HealthPolicy): Result<AllowedCall> {
    const live = BoundMotifs.#of(this);
    const ctxJson = ctx !== null && typeof ctx === "object" ? json(ctx) : undefined;
    const gateJson = gateText(gate);
    const policyJson = objectText(policy);
    if (live === undefined || ctxJson === undefined || gateJson === undefined || policyJson === undefined || !isTime(now)) return fail(MALFORMED);
    const problem = rt.check(toolName);
    if (problem) return fail(problem);
    return allowed(rt.call<AllowedState>(() => live.get().check_call(ctxJson, toolName, now, gateJson, policyJson)));
  }

  /** checkCall for a call from the public chat (D-198), with the chat call context. */
  chatCheckCall(ctx: ChatCallContext, toolName: string, now: number, gate: CallGate, policy: HealthPolicy): Result<AllowedCall> {
    const live = BoundMotifs.#of(this);
    const ctxJson = ctx !== null && typeof ctx === "object" ? json(ctx) : undefined;
    const gateJson = gateText(gate);
    const policyJson = objectText(policy);
    if (live === undefined || ctxJson === undefined || gateJson === undefined || policyJson === undefined || !isTime(now)) return fail(MALFORMED);
    const problem = rt.check(toolName);
    if (problem) return fail(problem);
    return allowed(rt.call<AllowedState>(() => live.get().chat_check_call(ctxJson, toolName, now, gateJson, policyJson)));
  }

  /** checkCall for an open page's call under one Scope of the Reach `Page` (D-463), never one of the Owner's pages (D-429). It proves nothing about who is looking at the page. */
  pageCheckCall(ctx: PageCallContext, toolName: string, now: number, gate: CallGate, policy: HealthPolicy): Result<AllowedCall> {
    const live = BoundMotifs.#of(this);
    const ctxJson = ctx !== null && typeof ctx === "object" ? json(ctx) : undefined;
    const gateJson = gateText(gate);
    const policyJson = objectText(policy);
    if (live === undefined || ctxJson === undefined || gateJson === undefined || policyJson === undefined || !isTime(now)) return fail(MALFORMED);
    const problem = rt.check(toolName);
    if (problem) return fail(problem);
    return allowed(rt.call<AllowedState>(() => live.get().page_check_call(ctxJson, toolName, now, gateJson, policyJson)));
  }

  /**
   * Whether the Owner page call `name` could be made at `now`, or why not
   * (CAD-0014): `yes` exactly when ownerPageCheckCall or carryOutCheckCall
   * would allow it. It gives no claims, so it can be asked before a
   * Confirmation is used up, and it tells the Motif's state, so ask it only
   * for a session that is known good.
   */
  couldCall(name: string, now: number, gate: CallGate, policy: HealthPolicy): Result<CouldCall> {
    const live = BoundMotifs.#of(this);
    const gateJson = gateText(gate);
    const policyJson = objectText(policy);
    if (live === undefined || gateJson === undefined || policyJson === undefined || !isTime(now)) return fail(MALFORMED);
    const problem = rt.check(name);
    return problem ? fail(problem) : rt.call(() => live.get().could_call(name, now, gateJson, policyJson));
  }

  /**
   * checkCall for the Owner page call `name` (CAD-0014, D-429). The closed
   * list gives its Tool and its one Scope. Refused unless `ctx.subject` is
   * `ctx.owner`, and for a call that needs a used Confirmation.
   */
  ownerPageCheckCall(ctx: OwnerPageContext, name: string, now: number, gate: CallGate, policy: HealthPolicy): Result<AllowedCall> {
    const live = BoundMotifs.#of(this);
    const ctxJson = objectText(ctx);
    const gateJson = gateText(gate);
    const policyJson = objectText(policy);
    if (live === undefined || ctxJson === undefined || gateJson === undefined || policyJson === undefined || !isTime(now)) return fail(MALFORMED);
    const problem = rt.check(name);
    if (problem) return fail(problem);
    return allowed(rt.call<AllowedState>(() => live.get().owner_page_check_call(ctxJson, name, now, gateJson, policyJson)));
  }

  /**
   * checkCall for the call that `used` stands for: Fermata's own answer to
   * useConfirmation, handed on untouched (CAD-0014). Its kind names the call.
   * `argsJson` holds its digest: send exactly that, and nothing a page sent.
   */
  carryOutCheckCall(ctx: OwnerPageContext, used: object, now: number, gate: CallGate, policy: HealthPolicy): Result<{ readonly call: AllowedCall; readonly argsJson: string }> {
    const live = BoundMotifs.#of(this);
    const ctxJson = objectText(ctx);
    const usedJson = objectText(used);
    const gateJson = gateText(gate);
    const policyJson = objectText(policy);
    if (live === undefined || ctxJson === undefined || usedJson === undefined || gateJson === undefined || policyJson === undefined || !isTime(now)) return fail(MALFORMED);
    const r = rt.call<{ allowed: AllowedState; arguments: string }>(() => live.get().carry_out_check_call(ctxJson, usedJson, now, gateJson, policyJson));
    if (!r.ok) return r;
    const call = allowed(ok(r.value.allowed));
    return call.ok ? ok(Object.freeze({ call: call.value, argsJson: r.value.arguments })) : call;
  }
}

// --------------------------------------------------------- motif health
//
// CTR-0007: every health value goes in as JSON and is judged by
// Counterpoint (the policy's checks, the registry's bounds); nothing here
// decides. A snapshot that doesn't load counts as none, so checkCall
// refuses the call as RegistryUnavailable.

/**
 * What checkCall needs besides the call: whether Lockdown is on, the
 * registry snapshot this isolate holds and when it read it (in Unix
 * seconds; leave it out when there is none), and this isolate's breakers.
 */
export type CallGate = {
  readonly lockedDown: boolean;
  readonly snapshot?: { readonly registry: Registry; readonly readAt: number } | undefined;
  readonly breakers: IsolateBreakers;
};

/** JSON text of a plain object whose strings are well-formed, or undefined. */
function objectText(o: unknown): string | undefined {
  return o !== null && typeof o === "object" ? json(o) : undefined;
}

function gateText(gate: CallGate): string | undefined {
  if (gate === null || typeof gate !== "object" || typeof gate.lockedDown !== "boolean") return undefined;
  const snap = gate.snapshot;
  if (snap !== undefined && (snap === null || typeof snap !== "object")) return undefined;
  return objectText({
    locked_down: gate.lockedDown,
    snapshot: snap === undefined ? null : { registry: snap.registry, read_at: snap.readAt },
    breakers: gate.breakers,
  });
}

// ------------------------------------------------------ Cadence's own Tools

const ownTools = new WeakMap<object, string>();

/** Cadence's own Tools (`parseOwnTools`): the Tools it answers itself, under the reserved Motif `cadence` (CAD-0008). */
export type OwnTools = { readonly manifest: ToolManifest };

/** Reads Cadence's own Tool manifest with Counterpoint's `OwnTools::from_json`, which refuses another Motif's. */
export function parseOwnTools(manifestJson: string): Result<OwnTools> {
  const problem = rt.check(manifestJson, "manifest");
  if (problem) return fail(problem);
  const r = rt.call<ToolManifest>(() => raw.own_tools(manifestJson));
  if (!r.ok) return r;
  const o: OwnTools = Object.freeze({ manifest: deepFreeze(r.value) });
  ownTools.set(o, manifestJson);
  return ok(o);
}

/** The own Tools that the OAuth scope string `scopes` allows, by the filter `visibleTools` uses. */
export function ownToolsVisible(own: OwnTools, scopes: string): Result<ToolSpec[]> {
  const text = stateOf(ownTools, own);
  if (text === undefined) return fail(MALFORMED);
  const problem = rt.check(scopes);
  return problem ? fail(problem) : rt.call(() => raw.own_tools_visible(text, scopes));
}

/**
 * The check on calling `toolName` as one of Cadence's own Tools, in
 * `BoundMotifs.checkCall`'s order: the Tool's spec when it passes, or `null`
 * when the Tool isn't Cadence's own, so `BoundMotifs.checkCall` must judge it.
 * It gives no claims, since nothing is signed.
 */
export function checkOwnCall(own: OwnTools, ctx: CallContext, toolName: string, now: number, gate: CallGate, policy: HealthPolicy): Result<ToolSpec | null> {
  const text = stateOf(ownTools, own);
  const ctxJson = objectText(ctx);
  const gateJson = gateText(gate);
  const policyJson = objectText(policy);
  if (text === undefined || ctxJson === undefined || gateJson === undefined || policyJson === undefined || !isTime(now)) return fail(MALFORMED);
  const problem = rt.check(toolName);
  return problem ? fail(problem) : rt.call(() => raw.own_tools_check_call(text, ctxJson, toolName, now, gateJson, policyJson));
}

/** How usable an isolate's registry snapshot read at `readAt` is at `now`, and whether a read is due, given the last read attempted at `lastAttemptAt` (CAD-0007). Pass null or undefined for a time there isn't. */
export function snapshotUse(readAt: number | null | undefined, lastAttemptAt: number | null | undefined, now: number, policy: HealthPolicy): Result<SnapshotUse> {
  const p = objectText(policy);
  const time = (t: number | null | undefined) => t === null || t === undefined || isTime(t);
  if (p === undefined || !time(readAt) || !time(lastAttemptAt) || !isTime(now)) return fail(MALFORMED);
  return rt.call(() => raw.snapshot_use(readAt ?? undefined, lastAttemptAt ?? undefined, now, p));
}

/** Folds one event into a Motif's health at `now`: its new health and the transition it made, if any. */
export function fold(health: MotifHealth, event: HealthEvent, now: number, policy: HealthPolicy): Result<{ health: MotifHealth; transition: Transition | null }> {
  const [h, e, p] = [objectText(health), objectText(event), objectText(policy)];
  if (h === undefined || e === undefined || p === undefined || !isTime(now)) return fail(MALFORMED);
  return rt.call(() => raw.fold(h, e, now, p));
}

// A Motif's manifest() answer can reach the shell at up to the RPC ceiling
// (tens of MiB). Encoding it as JSON and copying it into WASM would hold it
// twice more before Rust refuses it by length (CAD-0006, security 1). So a
// well-formed text over the manifest limit is replaced, before any encoding,
// by a stand-in exactly one byte over that limit: Rust still decides in its
// own order (timeout, reserved binding, then ManifestTooLarge), on a bounded
// copy. Text that isn't well-formed UTF-16 can't be encoded for Rust at all,
// so it gets a short fixed stand-in that isn't JSON: Rust refuses it as
// ManifestMalformed after the same timeout and reserved-binding checks, and
// the probe counts as failed rather than as input nobody judged (PR 1 review
// note 1).
let standIn: string | undefined;
const MALFORMED_STAND_IN = "\u{FFFD}";

/** `answer` with an oversized or ill-formed text replaced by its fixed stand-in; otherwise `answer` itself. */
export function boundProbeAnswer(answer: ProbeAnswer): ProbeAnswer {
  if (answer === null || typeof answer !== "object" || !("Answered" in answer)) return answer;
  const a = answer.Answered as { text?: unknown; latency_ms?: unknown } | null;
  if (a === null || typeof a !== "object" || typeof a.text !== "string") return answer;
  const problem = rt.check(a.text, "manifest");
  if (problem === undefined) return answer;
  let text: string;
  if (problem.type === "ManifestTooLarge") text = standIn ??= "x".repeat(rt.limits.max_manifest_bytes + 1);
  else if (problem.type === "MalformedInput") text = MALFORMED_STAND_IN;
  else return answer;
  // Every other field is kept, so Rust refuses or accepts the shape as before.
  return { ...answer, Answered: { ...a, text } } as ProbeAnswer;
}

/** Judges a probe's raw answer from the Motif bound as `binding` (a Motif id): accepted with its digest, or a reason code. */
export function judgeProbe(binding: string, answer: ProbeAnswer, policy: HealthPolicy): Result<ProbeOutcome> {
  answer = boundProbeAnswer(answer);
  const [a, p] = [answer === "TimedOut" || answer === "TransportFailed" ? JSON.stringify(answer) : objectText(answer), objectText(policy)];
  if (a === undefined || p === undefined) return fail(MALFORMED);
  const problem = rt.check(binding);
  return problem ? fail(problem) : rt.call(() => raw.judge_probe(binding, a, p));
}

/** Applies one event to `motif` in the registry at `now`: the new registry and the transition, if any. */
export function registryApply(
  registry: Registry,
  motif: string,
  event: HealthEvent,
  now: number,
  policy: HealthPolicy,
): Result<{ registry: Registry; transition: Transition | null }> {
  const [r, e, p] = [objectText(registry), objectText(event), objectText(policy)];
  if (r === undefined || e === undefined || p === undefined || !isTime(now)) return fail(MALFORMED);
  const problem = rt.check(motif);
  return problem ? fail(problem) : rt.call(() => raw.registry_apply(r, motif, e, now, p));
}

/** This isolate's breakers after a call to `motif` at `now`: `failure` is null for an answered call (a Tool error included). */
export function breakerStep(
  breakers: IsolateBreakers,
  motif: string,
  failure: CallFailure | null,
  now: number,
  snapshotVersion: number,
  policy: HealthPolicy,
): Result<IsolateBreakers> {
  const [b, p] = [objectText(breakers), objectText(policy)];
  if (b === undefined || p === undefined || (failure !== null && typeof failure !== "string") || !isTime(now) || !isTime(snapshotVersion)) {
    return fail(MALFORMED);
  }
  const problem = firstProblem(rt.check(motif), failure === null ? undefined : rt.check(failure));
  const f = JSON.stringify(failure);
  return problem ? fail(problem) : rt.call(() => raw.breaker_step(b, motif, f, now, snapshotVersion, p));
}

/** Whether this isolate's breakers let a call to `motif` through at `now`. */
export function breakerAllows(breakers: IsolateBreakers, motif: string, now: number, snapshotVersion: number, policy: HealthPolicy): Result<boolean> {
  const [b, p] = [objectText(breakers), objectText(policy)];
  if (b === undefined || p === undefined || !isTime(now) || !isTime(snapshotVersion)) return fail(MALFORMED);
  const problem = rt.check(motif);
  return problem ? fail(problem) : rt.call(() => raw.breaker_allows(b, motif, now, snapshotVersion, p));
}

/** The Tools of `manifests` (JSON text each) that the OAuth scope string `scopes` allows and whose Motif is routable in the registry. */
export function visibleToolsAvailable(manifests: readonly string[], registry: Registry, scopes: string): Result<ToolSpec[]> {
  const r = objectText(registry);
  if (!Array.isArray(manifests) || r === undefined) return fail(MALFORMED);
  const copy = [...manifests] as unknown[];
  const problem = firstProblem(...copy.map((m) => rt.check(m, "manifest")), rt.check(scopes));
  if (problem) return fail(problem);
  return rt.call(() => raw.visible_tools_available(copy as string[], r, scopes));
}

/** The status answer for the OAuth scope string `scopes`: visible Motifs only, or every Motif with detail for Cadence's admin Scope (D-160). */
export function motifStatusFor(registry: Registry, manifests: readonly string[], scopes: string): Result<MotifStatus[]> {
  const r = objectText(registry);
  if (!Array.isArray(manifests) || r === undefined) return fail(MALFORMED);
  const copy = [...manifests] as unknown[];
  const problem = firstProblem(...copy.map((m) => rt.check(m, "manifest")), rt.check(scopes));
  if (problem) return fail(problem);
  return rt.call(() => raw.motif_status_for(r, copy as string[], scopes));
}

// --------------------------------------------------------- Motif views
//
// CTR-0008: the UI resource check (D-63), resolving a view for a token's
// Scopes (D-62) and the View digest. Manifests go in as JSON text; every
// decision is Counterpoint's.

/**
 * Checks the UI resource a Motif returned (`resourceJson`, its
 * `resources/read` contents) for a read of the View URI `requested`, against
 * that Motif's Tool manifest (JSON text). The checked resource is what
 * Cadence may pass on.
 */
export function checkUiResource(resourceJson: string, manifestJson: string, requested: string): Result<UiResource> {
  const problem = firstProblem(rt.check(resourceJson, "uiResource"), rt.check(manifestJson, "manifest"), rt.check(requested));
  if (problem) return fail(problem);
  return rt.call(() => raw.check_ui_resource(resourceJson, manifestJson, requested));
}

/** The view `uri` names, if the OAuth scope string `scopes` may read it; `UnknownView` for every miss. */
export function resolveView(manifests: readonly string[], scopes: string, uri: string): Result<ViewSpec> {
  if (!Array.isArray(manifests)) return fail(MALFORMED);
  const copy = [...manifests] as unknown[];
  const problem = firstProblem(...copy.map((m) => rt.check(m, "manifest")), rt.check(scopes), rt.check(uri));
  if (problem) return fail(problem);
  return rt.call(() => raw.resolve_view(copy as string[], scopes, uri));
}

/** The View digest of `html`: the SHA-256 (64 lower-case hex) a manifest pins. */
export function viewDigest(html: string): Result<string> {
  const problem = rt.check(html);
  return problem ? fail(problem) : rt.call(() => raw.view_digest(html));
}

// ------------------------------------------------------- access policy
//
// CTR-0005: who may hold which Scopes, scope requests, email normalisation
// and SubjectIds. Subjects are a SubjectId or `chat`; `owner` is the
// configured Owner's SubjectId, or undefined when none is configured (any
// string, empty included, is parsed and refused if malformed). Scopes go in
// as the OAuth scope string and come back as Scope sets. Every decision is
// Counterpoint's.

/** `undefined`, or a string fit to copy into WASM. */
function checkOwner(owner: unknown): CounterpointError | undefined {
  return owner === undefined ? undefined : rt.check(owner);
}

/** The Public scope set. */
export function publicScopes(): Result<ScopeSet> {
  return rt.call(() => raw.public_scopes());
}

/** The chat model's Scope set: the Public scope set minus every write Scope (D-91). */
export function chatModelScopes(): Result<ScopeSet> {
  return rt.call(() => raw.chat_model_scopes());
}

/** The Scopes of a page call, an open page's and the Owner's pages' (D-463, D-429): in no token and no Tool list. */
export function pageScopes(): Result<ScopeSet> {
  return rt.call(() => raw.page_scopes());
}

/** The Scopes the Owner's agents hold: the one set an app can get in place of what it asked for (D-345, D-461, D-464). */
export function ownerAgentScopes(): Result<ScopeSet> {
  return rt.call(() => raw.owner_agent_scopes());
}

/** Whether `scope` (the OAuth scope string) is exactly the agents' set: one Scope more or one fewer is not. */
export function isOwnerAgents(scope: string): Result<boolean> {
  const problem = rt.check(scope, "scopeRequest");
  return problem ? fail(problem) : rt.call(() => raw.is_owner_agents(scope));
}

/** Whether `scope` (the OAuth scope string) holds a Scope that can publish in the Owner's name. */
export function canPublish(scope: string): Result<boolean> {
  const problem = rt.check(scope, "scopeRequest");
  return problem ? fail(problem) : rt.call(() => raw.can_publish(scope));
}

/** The Scopes `subject` may be granted: Public, plus every Private Scope for the Owner. */
export function grantableScopes(subject: string, owner: string | undefined): Result<ScopeSet> {
  const problem = firstProblem(rt.check(subject), checkOwner(owner));
  return problem ? fail(problem) : rt.call(() => raw.grantable_scopes(subject, owner));
}

/** The Scopes granted for the OAuth scope string `scope`: what was asked for that `subject` may be granted. */
export function grantScopes(scope: string, subject: string, owner: string | undefined): Result<ScopeSet> {
  const problem = firstProblem(rt.check(scope, "scopeRequest"), rt.check(subject), checkOwner(owner));
  return problem ? fail(problem) : rt.call(() => raw.grant_scopes(scope, subject, owner));
}

/** Refuses held Scopes (the OAuth scope string) that `subject` may not be granted, naming the first. */
export function checkHeldScopes(scope: string, subject: string, owner: string | undefined): Result<null> {
  const problem = firstProblem(rt.check(scope, "scopeRequest"), rt.check(subject), checkOwner(owner));
  return problem ? fail(problem) : rt.call(() => raw.check_held_scopes(scope, subject, owner));
}

/** A list of Motif ids, copied, or a refusal: not an array, or an entry that can't go into WASM. */
function liveList(live: readonly string[]): Result<string[]> {
  if (!Array.isArray(live)) return fail(MALFORMED);
  const copy = [...live] as unknown[];
  const problem = firstProblem(...copy.map((m) => rt.check(m)));
  return problem ? fail(problem) : { ok: true, value: copy as string[] };
}

/** The Scopes of `scope` (the OAuth scope string) whose Motif is in `live`, Motif ids (D-379, FU-746). A malformed Motif id is refused. */
export function liveScopes(scope: string, live: readonly string[]): Result<ScopeSet> {
  const list = liveList(live);
  if (!list.ok) return list;
  const problem = rt.check(scope, "scopeRequest");
  return problem ? fail(problem) : rt.call(() => raw.live_scopes(scope, list.value));
}

/** Refuses held Scopes (the OAuth scope string) of a Motif not in `live`, naming the first (D-379). */
export function checkLiveScopes(scope: string, live: readonly string[]): Result<null> {
  const list = liveList(live);
  if (!list.ok) return list;
  const problem = rt.check(scope, "scopeRequest");
  return problem ? fail(problem) : rt.call(() => raw.check_live_scopes(scope, list.value));
}

/** Whether `subject` is the configured Owner (never the chat Subject, never with no Owner configured). */
export function isOwner(subject: string, owner: string | undefined): Result<boolean> {
  const problem = firstProblem(rt.check(subject), checkOwner(owner));
  return problem ? fail(problem) : rt.call(() => raw.is_owner(subject, owner));
}

/**
 * A client's OAuth `scope` parameter (undefined when absent), split into
 * Scopes and OAuth-level tokens (D-195): a request naming no Scope asks for
 * the Public scope set.
 */
export function splitScopeRequest(scope: string | undefined): Result<ScopeRequest> {
  const problem = scope === undefined ? undefined : rt.check(scope, "scopeRequest");
  return problem ? fail(problem) : rt.call(() => raw.split_scope_request(scope));
}

/** An email address in its one normalised form (D-197); mail, store and derive from this form only. */
export function normaliseEmail(address: string): Result<string> {
  const problem = rt.check(address, "email");
  return problem ? fail(problem) : rt.call(() => raw.normalise_email(address));
}

/**
 * The SubjectId of a 32-byte HMAC-SHA256 digest, computed by the caller in
 * Web Crypto with the Subject pepper as a non-extractable key (D-25): the
 * pepper never reaches WASM.
 */
export function subjectIdFromDigest(digest: Uint8Array): Result<string> {
  if (!(digest instanceof Uint8Array)) return fail(MALFORMED);
  const copy = new Uint8Array(digest);
  return rt.call(() => raw.subject_id_from_digest(copy));
}

/** The configured Owner's SubjectId, checked: the chat Subject, an empty or a malformed value is refused (never read as "no Owner"). */
export function parseOwnerSubject(owner: string): Result<string> {
  const problem = rt.check(owner);
  return problem ? fail(problem) : rt.call(() => raw.owner_subject(owner));
}

/** The kind of the Subject `subjectId` (a SubjectId; `chat` is refused): Owner only when it is the configured Owner. */
export function subjectKind(subjectId: string, owner: string | undefined): Result<SubjectKind> {
  const problem = firstProblem(rt.check(subjectId), checkOwner(owner));
  return problem ? fail(problem) : rt.call(() => raw.subject_kind(subjectId, owner));
}

// ------------------------------------------- the Subject pepper (D-241)
//
// FER-0001: Fermata's SubjectId engine (D-207). The pepper's bytes are
// checked for their one spelling here, imported into Web Crypto as a
// non-extractable HMAC key and wiped; they never enter WASM (D-25).
// Counterpoint normalises the address and encodes the digest.

const B64URL = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const PEPPER_REFUSED: CounterpointError = Object.freeze({ type: "InvalidSubjectPepper" });

/** 32 bytes from canonical unpadded base64url (43 characters, unused bits zero), or undefined. */
function pepperBytes(text: string): Uint8Array<ArrayBuffer> | undefined {
  if (text.length !== 43) return undefined;
  const out = new Uint8Array(33);
  let bits = 0;
  let acc = 0;
  let n = 0;
  for (let i = 0; i < text.length; i++) {
    const v = B64URL.indexOf(text.charAt(i));
    if (v < 0) {
      out.fill(0);
      return undefined;
    }
    acc = (acc << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[n++] = (acc >> bits) & 0xff;
    }
    acc &= (1 << bits) - 1;
  }
  const bytes = out.slice(0, 32);
  out.fill(0);
  if (n !== 32 || acc !== 0) {
    bytes.fill(0);
    return undefined;
  }
  return bytes;
}

/**
 * Imports the Subject pepper (its one spelling: 32 bytes as 43 characters of
 * unpadded base64url) as a non-extractable HMAC-SHA256 key that can only
 * sign. Any other spelling, or anything not a string, is
 * InvalidSubjectPepper, which never holds the input.
 */
export async function importSubjectPepper(text: string): Promise<Result<CryptoKey>> {
  if (typeof text !== "string") return fail(PEPPER_REFUSED);
  const bytes = pepperBytes(text);
  if (bytes === undefined) return fail(PEPPER_REFUSED);
  try {
    return ok(await crypto.subtle.importKey("raw", bytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]));
  } catch {
    return fail({ type: "Internal" });
  } finally {
    bytes.fill(0);
  }
}

/**
 * The SubjectId of `address` under the pepper key (D-207): Counterpoint
 * normalises the address (D-197), Web Crypto computes HMAC-SHA256 over its
 * UTF-8 bytes, and Counterpoint encodes the digest. Answers the normalised
 * address with it: store and mail only that form.
 */
export async function deriveSubjectId(address: string, pepper: CryptoKey): Promise<Result<{ normalised: string; subjectId: string }>> {
  if (!(pepper instanceof CryptoKey)) return fail(MALFORMED);
  const normalised = normaliseEmail(address);
  if (!normalised.ok) return normalised;
  let digest: Uint8Array;
  try {
    digest = new Uint8Array(await crypto.subtle.sign("HMAC", pepper, encoder.encode(normalised.value)));
  } catch {
    return fail({ type: "Internal" });
  }
  const id = subjectIdFromDigest(digest);
  return id.ok ? ok(Object.freeze({ normalised: normalised.value, subjectId: id.value })) : id;
}

// ------------------------------------------------- lifetimes (D-240)
//
// FER-0001: how long a Sign-in link, an Access token and a Grant may live.
// Lifetimes are read from config with parseLifetimes and passed to each rule
// as the object it answered; Counterpoint checks them again on every call.

/** Lifetimes from config (JSON text), checked against D-240's bounds; a refusal names the setting, never its value. */
export function parseLifetimes(text: string): Result<Lifetimes> {
  const problem = rt.check(text);
  return problem ? fail(problem) : rt.call(() => raw.check_lifetimes(text));
}

/** The state of a Sign-in link made at `createdAt` (Unix seconds), at `now`. */
export function signInLinkState(createdAt: number, used: boolean, now: number, lifetimes: Lifetimes): Result<LinkState> {
  const l = objectText(lifetimes);
  if (l === undefined || !isTime(createdAt) || !isTime(now) || typeof used !== "boolean") return fail(MALFORMED);
  return rt.call(() => raw.sign_in_link_state(createdAt, used, now, l));
}

/** How long a Grant for `kind` lives, in seconds. */
export function grantLifetime(kind: SubjectKind, lifetimes: Lifetimes): Result<number> {
  const l = objectText(lifetimes);
  const problem = rt.check(kind);
  if (l === undefined || problem) return fail(problem ?? MALFORMED);
  return rt.call(() => raw.grant_lifetime(kind, l));
}

/** When a Grant made at `grantedAt` for `kind` expires (fixed when it is made). */
export function grantExpiresAt(grantedAt: number, kind: SubjectKind, lifetimes: Lifetimes): Result<number> {
  const l = objectText(lifetimes);
  const problem = rt.check(kind);
  if (l === undefined || problem || !isTime(grantedAt)) return fail(problem ?? MALFORMED);
  return rt.call(() => raw.grant_expires_at(grantedAt, kind, l));
}

/** How long an Access token issued at `now` for a Grant expiring at `expiresAt` lives: never past the Grant; null when none may be issued. */
export function accessTokenLifetime(expiresAt: number, now: number, lifetimes: Lifetimes): Result<number | null> {
  const l = objectText(lifetimes);
  if (l === undefined || !isTime(expiresAt) || !isTime(now)) return fail(MALFORMED);
  return rt.call(() => raw.access_token_lifetime(expiresAt, now, l));
}

/** Whether a Grant expiring at `expiresAt` may be refreshed at `now`: exactly when accessTokenLifetime is not null. */
export function mayRefresh(expiresAt: number, now: number): Result<boolean> {
  if (!isTime(expiresAt) || !isTime(now)) return fail(MALFORMED);
  return rt.call(() => raw.may_refresh(expiresAt, now));
}

// ------------------------------------------------------------- claims

type KeyEntry = { readonly bytes: Uint8Array<ArrayBuffer>; readonly cryptoKey: CryptoKey };

type KeysState = { readonly live: Live<raw.Keys>; readonly byKid: ReadonlyMap<string, KeyEntry> };

const keySets = new WeakMap<object, KeysState>();

function makeVerifyingKeys(live: Live<raw.Keys>, byKid: Map<string, KeyEntry>): VerifyingKeys {
  const state: KeysState = Object.freeze({ live, byKid });
  const o: VerifyingKeys = Object.freeze({
    /** The key ids, in Counterpoint's order. */
    kids: (): string[] => [...byKid.keys()],
    /** The imported Web Crypto keys (non-extractable, verify only). */
    cryptoKeys: (): CryptoKey[] => [...byKid.values()].map((e) => e.cryptoKey),
  });
  keySets.set(o, state);
  return o;
}

/** The keys a Motif trusts for one issuer: Counterpoint's key set and the same bytes in Web Crypto. */
export type VerifyingKeys = { kids(): string[]; cryptoKeys(): CryptoKey[] };

/**
 * Builds the verifying key set once per isolate: Counterpoint's
 * `VerifyingKeySet::from_pairs` judges the keys (weak, mixed-order,
 * non-canonical and duplicate keys are refused, and then none is imported);
 * each accepted key is imported into Web Crypto from the same bytes,
 * non-extractable, for verify only.
 */
export async function createVerifyingKeys(
  issuer: string,
  keys: readonly { kid: string; publicKey: Uint8Array }[],
): Promise<Result<VerifyingKeys>> {
  if (rt.check(issuer) || !Array.isArray(keys)) return fail(MALFORMED);
  const pairs: { kid: string; bytes: Uint8Array<ArrayBuffer> }[] = [];
  for (const k of keys as unknown[]) {
    const { kid, publicKey } = (k ?? {}) as { kid?: unknown; publicKey?: unknown };
    if (rt.check(kid) || !(publicKey instanceof Uint8Array) || publicKey.length !== 32) return fail(MALFORMED);
    pairs.push({ kid: kid as string, bytes: new Uint8Array(publicKey) });
  }
  const pairsJson = JSON.stringify(pairs.map((p) => ({ kid: p.kid, public_key: Array.from(p.bytes) })));
  const live = rt.live(() => new raw.Keys(issuer, pairsJson));
  const status = rt.call<{ issuer: string; kids: string[] }>(() => live.get().status());
  if (!status.ok) return status;
  const byKid = new Map<string, KeyEntry>();
  for (const kid of status.value.kids) {
    const pair = pairs.find((p) => p.kid === kid);
    if (pair === undefined) return fail({ type: "Internal" });
    try {
      const cryptoKey = await crypto.subtle.importKey("raw", pair.bytes, "Ed25519", false, ["verify"]);
      byKid.set(kid, { bytes: pair.bytes, cryptoKey });
    } catch {
      return fail({ type: "Internal" });
    }
  }
  return ok(makeVerifyingKeys(live, byKid));
}

declare const verifiedBrand: unique symbol;

/**
 * Claims verifyClaims checked: both the signature (Web Crypto) and every
 * Counterpoint check after it. Nominal: only verifyClaims makes one, so an
 * object literal doesn't compile as VerifiedClaims, and isVerifiedClaims
 * refuses any object verifyClaims didn't return.
 */
export type VerifiedClaims = { readonly claims: ScopeClaims; readonly [verifiedBrand]: true };

/** What verifyClaims checked, for authorizeCall; never given by a caller. */
type Checked = { signed: string; keys: KeysState; audience: string; now: number };
const checked = new WeakMap<object, Checked>();

declare const loggableKidBrand: unique symbol;

/**
 * A key id as a log may write it (OPS-0004): the shape every kid has
 * (`[a-z0-9-]{1,32}`, ids.rs), which can't hold a token or an address. A
 * refusal's kid is still the caller's text, so only this shape gets out.
 */
export type LoggableKid = string & { readonly [loggableKidBrand]: true };

const LOGGABLE_KID = /^[a-z0-9-]{1,32}$/;

/** `v` as a LoggableKid when it has a kid's shape, else null. */
export function loggableKid(v: unknown): LoggableKid | null {
  return typeof v === "string" && LOGGABLE_KID.test(v) ? (v as LoggableKid) : null;
}

/** Whether `v` is claims verifyClaims returned (not a copy, a literal or a cast). */
export function isVerifiedClaims(v: unknown): v is VerifiedClaims {
  return typeof v === "object" && v !== null && checked.has(v);
}

/**
 * Verifies signed Scope claims for Motif `audience` at `now`: Counterpoint
 * splits them, Web Crypto checks the signature with the key their kid names
 * (imported from the same bytes as Counterpoint's set), and only then
 * Counterpoint's post-signature checks run. Claims come back only when both
 * halves pass.
 */
export async function verifyClaims(signed: string, keySet: VerifyingKeys, audience: string, now: number): Promise<Result<VerifiedClaims>> {
  const keys = stateOf(keySets, keySet);
  if (keys === undefined || !isTime(now)) return fail(MALFORMED);
  const problem = firstProblem(rt.check(signed, "claims"), rt.check(audience));
  if (problem) return fail(problem);
  const parts = rt.call<{ kid: string; signing_input: string; signature: number[] }>(() => raw.split(signed));
  if (!parts.ok) return parts;
  const entry = keys.byKid.get(parts.value.kid);
  if (entry === undefined) {
    // Counterpoint names the refusal (UnknownKey); were it ever to accept a
    // kid Web Crypto has no key for, the call fails closed.
    const r = rt.call<ScopeClaims>(() => keys.live.get().check_signed_payload(signed, audience, now));
    return r.ok ? fail({ type: "Internal" }) : r;
  }
  let good: boolean;
  try {
    good = await crypto.subtle.verify("Ed25519", entry.cryptoKey, Uint8Array.from(parts.value.signature), encoder.encode(parts.value.signing_input));
  } catch {
    return fail({ type: "Internal" });
  }
  if (!good) return fail({ type: "BadSignature" });
  const r = rt.call<ScopeClaims>(() => keys.live.get().check_signed_payload(signed, audience, now));
  if (!r.ok) return r;
  const verified = Object.freeze({ claims: deepFreeze(r.value) }) as VerifiedClaims;
  checked.set(verified, { signed, keys, audience, now });
  return ok(verified);
}

/**
 * A call as it arrived over the service binding, beside its claims: the
 * Tool's name and the call texts (CTR-0011, D-409). A Motif passes on every
 * value it was given, exactly as given: every key is required, so leaving one
 * out doesn't compile, and losing one on the way changes the digest and the
 * call is refused. An absent text is null or undefined, never "".
 */
export type ReceivedCall = {
  readonly tool: unknown;
  readonly argsJson: unknown;
  readonly metaJson: unknown;
  readonly requestState: unknown;
  readonly inputResponsesJson: unknown;
};

/** The four texts sent beside the claims and the Tool's name, each exactly as sent; null or undefined for one that isn't. */
export type CallTexts = Omit<ReceivedCall, "tool">;

type Texts = [argsJson: string, metaJson: string | undefined, requestState: string | undefined, inputResponsesJson: string | undefined];

/**
 * The call texts as Counterpoint takes them, or why they can't be hashed as
 * they are: arguments that aren't text, a text that isn't well-formed
 * (encoding would change it), or too many bytes together (refused before
 * they are copied into WASM).
 */
function textsOf(call: CallTexts): Result<Texts> {
  const { argsJson } = call;
  const [meta, state, responses] = [call.metaJson, call.requestState, call.inputResponsesJson].map((t) => t ?? undefined);
  let len = 0;
  for (const t of [argsJson, ...[meta, state, responses].filter((t) => t !== undefined)]) {
    const problem = rt.check(t);
    if (problem) return fail(problem);
    len += utf8Length(t as string);
  }
  if (!(len <= rt.limits.max_call_text_bytes)) return fail({ type: "CallTextsTooLarge", detail: { len } });
  return ok([argsJson, meta, state, responses] as Texts);
}

/** Counterpoint's digest of the call texts, or undefined when they can't be hashed. What that means for the call is authorize_call's to say. */
function digestOf(call: CallTexts): string | undefined {
  const texts = textsOf(call);
  if (!texts.ok) return undefined;
  const r = rt.call<string>(() => raw.call_digest(...texts.value));
  return r.ok ? r.value : undefined;
}

/**
 * The Scope claims to sign for an allowed call sent with exactly these texts
 * (Counterpoint's `AllowedCall::claims_for`, D-409). They name the call.
 * Texts that can't be hashed are refused.
 */
export function claimsFor(call: AllowedCall, texts: CallTexts): Result<ScopeClaims> {
  const state = stateOf(allowedCalls, call);
  if (state === undefined || texts === null || typeof texts !== "object") return fail(MALFORMED);
  const t = textsOf(texts);
  return t.ok ? rt.call(() => raw.claims_for(state, ...t.value)) : t;
}

/**
 * Whether verified claims let their holder make this call (Counterpoint's
 * `authorize_call`): the claims must name this Tool and these texts
 * (WrongCall), and allow the Scope the Motif's own manifest asks for
 * it. Asked before the Motif parses any of the texts. Only claims
 * verifyClaims returned are accepted; Counterpoint re-derives them from the
 * exact signed text, keys, audience and time verifyClaims used.
 */
export function authorizeCall(manifest: ParsedManifest, call: ReceivedCall, verified: VerifiedClaims): Result<null> {
  const c = stateOf(checked, verified);
  const live = stateOf(manifests, manifest);
  if (live === undefined || c === undefined) return fail(MALFORMED);
  const { tool } = call;
  const problem = rt.check(tool);
  if (problem) return fail(problem);
  const received = digestOf(call);
  return rt.call(() => c.keys.live.get().authorize(c.signed, c.audience, c.now, live.get(), tool as string, received));
}

type SignerState = { readonly kid: string; readonly cryptoKey: CryptoKey };
const signers = new WeakMap<object, SignerState>();

function makeSigner(kid: string, cryptoKey: CryptoKey): Signer {
  // The map keeps its own record: signClaims never reads the returned object.
  const o: Signer = Object.freeze({ kid, cryptoKey });
  signers.set(o, Object.freeze({ kid, cryptoKey }));
  return o;
}

/** A signing key imported by importSigningKey (non-extractable, sign only). */
export type Signer = { readonly kid: string; readonly cryptoKey: CryptoKey };

const PROBE = encoder.encode("counterpoint signing key probe");

function base64url(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

/**
 * Imports Cadence's signing key from its secret (a private Ed25519 JWK)
 * under key id `kid`: non-extractable, sign only. Refused unless the key
 * set holds `kid` (UnknownKey), its public half is that key, and a probe
 * signed with it verifies under the set's key (BadSignature otherwise: the
 * public half alone doesn't prove the private half matches).
 */
export async function importSigningKey(jwk: JsonWebKey, kid: string, keySet: VerifyingKeys): Promise<Result<Signer>> {
  const keys = stateOf(keySets, keySet);
  if (keys === undefined || rt.check(kid) || jwk === null || typeof jwk !== "object") return fail(MALFORMED);
  const entry = keys.byKid.get(kid);
  if (entry === undefined) return fail({ type: "UnknownKey", detail: kid });
  const { kty, crv, d, x } = jwk;
  if (typeof d !== "string" || typeof x !== "string") return fail(MALFORMED);
  if (x !== base64url(entry.bytes)) return fail({ type: "BadSignature" });
  let cryptoKey: CryptoKey;
  try {
    const only: JsonWebKey = { kty: kty ?? "", crv: crv ?? "", d, x };
    cryptoKey = await crypto.subtle.importKey("jwk", only, "Ed25519", false, ["sign"]);
  } catch {
    return fail(MALFORMED);
  }
  try {
    const probe = await crypto.subtle.sign("Ed25519", cryptoKey, PROBE);
    if (!(await crypto.subtle.verify("Ed25519", entry.cryptoKey, probe, PROBE))) return fail({ type: "BadSignature" });
  } catch {
    return fail({ type: "Internal" });
  }
  return ok(makeSigner(kid, cryptoKey));
}

/** Signs Scope claims: Counterpoint gives the bytes, Web Crypto signs them, Counterpoint assembles the result. */
export async function signClaims(claims: ScopeClaims, signerIn: Signer): Promise<Result<string>> {
  const signer = stateOf(signers, signerIn);
  if (signer === undefined || claims === null || typeof claims !== "object") return fail(MALFORMED);
  const claimsJson = json(claims);
  if (claimsJson === undefined) return fail(MALFORMED);
  const problem = rt.check(claimsJson, "claims");
  if (problem) return fail(problem);
  const input = rt.call<string>(() => raw.signing_input(claimsJson, signer.kid));
  if (!input.ok) return input;
  let signature: Uint8Array;
  try {
    signature = new Uint8Array(await crypto.subtle.sign("Ed25519", signer.cryptoKey, encoder.encode(input.value)));
  } catch {
    return fail({ type: "Internal" });
  }
  return rt.call(() => raw.assemble(claimsJson, signer.kid, signature));
}

// ---------------------------------------------------- Access assertions
//
// CAD-0002 (FU-152): a staging Worker checks Cloudflare Access's
// Cf-Access-Jwt-Assertion itself. Counterpoint splits the token, chooses the
// team key its kid names and checks every claim; Web Crypto checks the RS256
// signature in between (D-25). One call runs all three, so no caller can
// skip a half.

/**
 * Verifies a Cloudflare Access assertion for the Access application whose
 * audience tag is `audience`, from the team whose issuer is `issuer`
 * (`https://<team>.cloudflareaccess.com`), against the team's JWK Set
 * (`keysJson`, the text of `<issuer>/cdn-cgi/access/certs`), at `now`.
 * Counterpoint splits it (`alg` exactly RS256) and chooses the one RS256 key
 * its kid names; Web Crypto verifies the signature with that key; only then
 * Counterpoint checks issuer, audience, expiry, not-before and issued-at,
 * and names who Access admitted. Every refusal is Counterpoint's error
 * (`AccessAssertionRefused` with a reason), never a token or claim value.
 */
export async function verifyAccessAssertion(token: string, keysJson: string, issuer: string, audience: string, now: number): Promise<Result<AccessIdentity>> {
  if (!isTime(now)) return fail(MALFORMED);
  const problem = firstProblem(rt.check(token, "accessAssertion"), rt.check(keysJson, "accessKeys"), rt.check(issuer), rt.check(audience));
  if (problem) return fail(problem);
  const parts = rt.call<{ kid: string; signing_input: string; signature: number[] }>(() => raw.split_access_assertion(token));
  if (!parts.ok) return parts;
  const key = rt.call<{ kid: string; n: string; e: string }>(() => raw.access_key_for(keysJson, parts.value.kid));
  if (!key.ok) return key;
  let good: boolean;
  try {
    const algorithm = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };
    const jwk: JsonWebKey = { kty: "RSA", n: key.value.n, e: key.value.e, alg: "RS256", ext: true };
    const cryptoKey = await crypto.subtle.importKey("jwk", jwk, algorithm, false, ["verify"]);
    good = await crypto.subtle.verify(algorithm, cryptoKey, Uint8Array.from(parts.value.signature), encoder.encode(parts.value.signing_input));
  } catch {
    return fail({ type: "AccessAssertionRefused", detail: "BadKey" });
  }
  if (!good) return fail({ type: "AccessAssertionRefused", detail: "BadSignature" });
  return rt.call(() => raw.check_access_assertion(token, issuer, audience, now));
}

/**
 * Whether `answer` is a JWK Set that `verifyAccessAssertion` can look a key up
 * in (FER-0014), so a caller holds nothing else as a team's certs. Rust
 * reads the whole list for a key id no assertion can have (the empty one):
 * "no such key" is its answer for a list it could read.
 */
export function isAccessKeyList(answer: unknown): answer is string {
  if (typeof answer !== "string" || rt.check(answer, "accessKeys") !== undefined) return false;
  const r = rt.call(() => raw.access_key_for(answer, ""));
  return !r.ok && r.error.type === "AccessAssertionRefused" && r.error.detail === "UnknownKey";
}

/** The two settings that name staging's Access: the team (the assertions' issuer, `https://<team>.cloudflareaccess.com`) and the application's audience tag. */
export type AccessFacts = { readonly teamDomain: string; readonly aud: string };
export type AccessFactsProblem = "missing-access-team" | "missing-access-aud";

const TEAM_RE = /^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
const AUD_RE = /^[A-Za-z0-9._-]{1,128}$/;

/**
 * The two values verifyAccessAssertion takes as `issuer` and `audience`, read
 * from a Worker's settings (FER-0014). It checks only how they are written,
 * so an unfilled placeholder is refused, and names the problem without its
 * value. It decides nothing about access, so it isn't in Rust.
 */
export function readAccessFacts(team: unknown, aud: unknown): { readonly ok: true; readonly value: AccessFacts } | { readonly ok: false; readonly problem: AccessFactsProblem } {
  if (typeof team !== "string" || !TEAM_RE.test(team)) return { ok: false, problem: "missing-access-team" };
  if (typeof aud !== "string" || !AUD_RE.test(aud)) return { ok: false, problem: "missing-access-aud" };
  return { ok: true, value: { teamDomain: team, aud } };
}

// --------------------------------------------------------- Owner codes (FER-0007)

/** The TOTP steps a code entered at `now` (Unix seconds) may match: before, current, after. */
export function candidateSteps(now: number): Result<[number, number, number]> {
  if (!isTime(now)) return fail(MALFORMED);
  return rt.call(() => raw.candidate_steps(now));
}

/** Whether a code may be evaluated after `failedThisHour` failed Owner codes (D-34's lockout). */
export function attemptAllowed(failedThisHour: number): Result<OwnerAttempt> {
  if (!isTime(failedThisHour)) return fail(MALFORMED);
  return rt.call(() => raw.attempt_allowed(failedThisHour));
}

/**
 * What a submitted Owner code does: `matched` is the step the shell's
 * constant-time compare found among `candidateSteps` (undefined for none or a
 * malformed code), `lastUsed` the Owner's last consumed step, `failedBefore`
 * the failed codes counted in the last hour before this one.
 */
export function acceptCode(matched: number | undefined, lastUsed: number | undefined, failedBefore: number): Result<CodeDecision> {
  if ((matched !== undefined && !isTime(matched)) || (lastUsed !== undefined && !isTime(lastUsed)) || !isTime(failedBefore)) return fail(MALFORMED);
  return rt.call(() => raw.accept_code(matched, lastUsed, failedBefore));
}

/** Whether `code` is exactly six ASCII digits. */
export function codeWellFormed(code: string): Result<boolean> {
  const problem = rt.check(code);
  return problem ? fail(problem) : rt.call(() => raw.code_well_formed(code));
}

/** The time (Unix seconds) after which an Owner alert window is still open at `now`: the last 24 hours (D-331). */
export function alertWindowSince(now: number): Result<number> {
  if (!isTime(now)) return fail(MALFORMED);
  return rt.call(() => raw.alert_window_since(now));
}

/**
 * Which secret checks Owner codes (FER-0012, D-374): `deployFingerprint` is
 * the SHA-256 fingerprint (64 lower-case hex) of the deploy's
 * OWNER_TOTP_SECRET, undefined when it is absent; `liveReplaces` the one the
 * Live Authenticator enrolment recorded, undefined for none.
 */
export function ownerTotpSource(deployFingerprint: string | undefined, liveReplaces: string | undefined): Result<OwnerTotpSource> {
  for (const v of [deployFingerprint, liveReplaces]) {
    const problem = v === undefined ? undefined : rt.check(v);
    if (problem) return fail(problem);
  }
  return rt.call(() => raw.owner_totp_source(deployFingerprint, liveReplaces));
}

/** Whether a Pending owner grant made at `createdAt` (Unix seconds) has expired at `now`. */
export function pendingExpired(createdAt: number, now: number): Result<boolean> {
  if (!isTime(createdAt) || !isTime(now)) return fail(MALFORMED);
  return rt.call(() => raw.pending_expired(createdAt, now));
}

/** The time (Unix seconds) after which failed Owner codes still count at `now`: the last hour (D-34). */
export function failureWindowStart(now: number): Result<number> {
  if (!isTime(now)) return fail(MALFORMED);
  return rt.call(() => raw.failure_window_start(now));
}

// --------------------------------------------------------- Backup codes (FER-0008)

/** Which kind of Owner code `typed` is: a TOTP code, a backup code in its normal form (for the shell to hash), or malformed. */
export function ownerCodeKind(typed: string): Result<OwnerCodeKind> {
  const problem = rt.check(typed);
  return problem ? fail(problem) : rt.call(() => raw.owner_code_kind(typed));
}

/** A backup code as shown once (`ABCD-EFGH-JKLM-NPQR`), or null when it isn't one. */
export function displayBackupCode(code: string): Result<string | null> {
  const problem = rt.check(code);
  return problem ? fail(problem) : rt.call(() => raw.display_backup_code(code));
}

/**
 * What a backup code does: `found` is what the shell's lookup of its keyed
 * hash in the Owner's live set answered, `failedBefore` the failed Owner
 * codes of any kind counted in the last hour before this one (D-34, D-36).
 */
export function acceptBackup(found: BackupFound, failedBefore: number): Result<BackupDecision> {
  if (!isTime(failedBefore)) return fail(MALFORMED);
  return rt.call(() => raw.accept_backup(found, failedBefore));
}

// ---------------------------------------------------------------- Lockdown (FER-0009)

/**
 * Lockdown's rows as Fermata read them: the newest row's state (null for no
 * rows) and the newest `on` row's D1 time and id (null for none). Whatever
 * isn't a reading (rows that disagree, a number that isn't a whole Unix
 * second or id) reads as `Unknown` in WASM, which fails closed.
 */
export type LockdownRead = { readonly newest: "on" | "off" | null; readonly since: number | null; readonly mark: number | null };

function lockdownArgs(read: LockdownRead): [string, number | undefined, number | undefined] | undefined {
  const newest = read.newest ?? "";
  if (typeof newest !== "string" || rt.check(newest) !== undefined) return undefined;
  const num = (n: number | null): number | undefined => (typeof n === "number" ? n : undefined);
  return [newest, num(read.since), num(read.mark)];
}

/** Lockdown as read from the rows: Never, Off, On (each with its latest start and mark) or Unknown. */
export function lockdownState(read: LockdownRead): Result<LockdownState> {
  const a = lockdownArgs(read);
  return a === undefined ? fail(MALFORMED) : rt.call(() => raw.lockdown_state(...a));
}

/** Whether Lockdown lets `request` through: what issues, or reaches a Motif, is Locked while it is on or can't be read. */
export function lockdownAllows(read: LockdownRead, request: LockdownRequest): Result<LockdownVerdict> {
  const a = lockdownArgs(read);
  if (a === undefined || typeof request !== "string" || rt.check(request) !== undefined) return fail(MALFORMED);
  return rt.call(() => raw.lockdown_allows(...a, request));
}

/** Whether a Grant granted at `grantedAt` (D1's Unix seconds) still works: never if granted at or before the latest Lockdown's start. */
export function grantAlive(read: LockdownRead, grantedAt: number): Result<boolean> {
  const a = lockdownArgs(read);
  if (a === undefined || !isTime(grantedAt)) return fail(MALFORMED);
  return rt.call(() => raw.grant_alive(...a, grantedAt));
}

/** The mark work begun now carries (0 before the first Lockdown), or null while Lockdown is on or can't be read. */
export function lockdownMark(read: LockdownRead): Result<number | null> {
  const a = lockdownArgs(read);
  return a === undefined ? fail(MALFORMED) : rt.call(() => raw.lockdown_mark(...a));
}

/** Whether work begun with mark `seen` may make a Grant now: only while off, and only if no Lockdown began since. */
export function mayGrant(read: LockdownRead, seen: number): Result<boolean> {
  const a = lockdownArgs(read);
  if (a === undefined || !isTime(seen)) return fail(MALFORMED);
  return rt.call(() => raw.may_grant(...a, seen));
}

/** Whether turning Lockdown on (`on`) or off writes a row, or changes nothing. */
export function switchLockdown(read: LockdownRead, on: boolean): Result<LockdownSwitch> {
  const a = lockdownArgs(read);
  if (a === undefined || typeof on !== "boolean") return fail(MALFORMED);
  return rt.call(() => raw.switch_lockdown(...a, on));
}

// ---------------------------------------------------------------- the mailed code (FER-0019)

/** The Owner proof this use of an Owner code would make, which takes a code from the Owner's inbox first, or null for a use that makes none (D-441). A use the list doesn't hold is refused. */
export function needsInbox(use: OwnerCodeUse): Result<OwnerProof | null> {
  const [name, kind] = typeof use === "string" ? [use, undefined] : ["confirm", use?.confirm];
  if (typeof use !== "string" && typeof kind !== "string") return fail(MALFORMED);
  const problem = rt.check(name) ?? (kind === undefined ? undefined : rt.check(kind));
  return problem ? fail(problem) : rt.call(() => raw.needs_inbox(name, kind));
}

/** The Owner proof a stored purpose names; an unknown one is refused. */
export function ownerProof(purpose: string): Result<OwnerProof> {
  const problem = rt.check(purpose);
  return problem ? fail(problem) : rt.call(() => raw.owner_proof(purpose));
}

/** The kind of Owner step that a stored request says began it; an unknown one is refused. */
export function requestBegan(name: string): Result<RequestBegan> {
  const problem = rt.check(name);
  return problem ? fail(problem) : rt.call(() => raw.request_began(name));
}

/** A Held owner request's row: when it was asked, whether it is over, the inbox codes tried, the newest Lockdown press then (0 for none) and the deploy secret's fingerprint then. */
export type HeldRequestRow = { readonly createdAt: number; readonly used: boolean; readonly tries: number; readonly mark: number; readonly fingerprint: string };

/** Where a Held owner request stands at `now`, asked before a try is counted: Open, or why not. `deployFingerprint` is that of the deploy secret in force, undefined for none. A broken row is over. */
export function heldRequestState(row: HeldRequestRow, deployFingerprint: string | undefined, lockdown: LockdownRead, now: number): Result<HeldRequestState> {
  const a = lockdownArgs(lockdown);
  const text = json({ created_at: row.createdAt, used: row.used, tries: row.tries, mark: row.mark, fingerprint: row.fingerprint });
  if (a === undefined || text === undefined || !isTime(now)) return fail(MALFORMED);
  const problem = rt.check(text) ?? (deployFingerprint === undefined ? undefined : rt.check(deployFingerprint));
  return problem ? fail(problem) : rt.call(() => raw.held_request_state(text, deployFingerprint, now, ...a));
}

/** What a typed inbox code does once its try is counted: Make, Wrong with the tries left, or End. `tries` includes this one, so the fifth can still be right. */
export function inboxTry(tries: number, matched: boolean): Result<InboxTry> {
  return isTime(tries) && typeof matched === "boolean" ? rt.call(() => raw.inbox_try(tries, matched)) : fail(MALFORMED);
}

/** A typed inbox code in its normal form, for hashing, or null when it isn't one: that counts no try. */
export function normaliseInboxCode(typed: string): Result<string | null> {
  const problem = rt.check(typed);
  return problem ? fail(problem) : rt.call(() => raw.normalise_inbox_code(typed));
}

/** An inbox code as the mail shows it (`ABCD-EFGH`), or null when it isn't one. */
export function displayInboxCode(code: string): Result<string | null> {
  const problem = rt.check(code);
  return problem ? fail(problem) : rt.call(() => raw.display_inbox_code(code));
}

// ---------------------------------------------------------------- the Owner's browser session (FER-0013)

/** An Owner session's row: D1's Unix seconds of its start and last use, and the Lockdown mark it began with. */
export type OwnerSessionRow = { readonly createdAt: number; readonly lastSeen: number; readonly mark: number };

/** Whether an Owner session still works at `now`: within its life, used within the hour, and no Lockdown on or begun since. A start or a last use more than 5 seconds after `now` is refused. */
export function ownerSessionAlive(row: OwnerSessionRow, lockdown: LockdownRead, now: number): Result<boolean> {
  const a = lockdownArgs(lockdown);
  if (a === undefined || !isTime(row.createdAt) || !isTime(row.lastSeen) || !isTime(row.mark) || !isTime(now)) return fail(MALFORMED);
  return rt.call(() => raw.owner_session_alive(row.createdAt, row.lastSeen, row.mark, now, ...a));
}

/** When an Owner session begun at `createdAt` ends at the latest. */
export function ownerSessionEndsAt(createdAt: number): Result<number> {
  return isTime(createdAt) ? rt.call(() => raw.owner_session_ends_at(createdAt)) : fail(MALFORMED);
}

/** Whether a use at `now` moves the row's last use: at most once a minute, never backwards. */
export function lastSeenDue(lastSeen: number, now: number): Result<boolean> {
  return isTime(lastSeen) && isTime(now) ? rt.call(() => raw.last_seen_due(lastSeen, now)) : fail(MALFORMED);
}

/** A Confirmation's row: the kind it was opened as, and D1's Unix seconds of each step (null for not yet). */
export type ConfirmationRow = { readonly kind: string; readonly openedAt: number; readonly confirmedAt: number | null; readonly usedAt: number | null };

/**
 * What a Confirmation of `kind` says will happen, in fixed words and counts,
 * and where the browser goes once it is confirmed; or why it can't be opened:
 * an unlisted kind, a digest that isn't one, or counts that aren't the kind's.
 */
export function checkConfirmation(kind: string, digest: string, counts: Readonly<Record<string, number>>): Result<ConfirmationPage> {
  const text = json(counts);
  if (text === undefined || typeof kind !== "string" || typeof digest !== "string" || (rt.check(kind) ?? rt.check(digest)) !== undefined) return fail(MALFORMED);
  return rt.call(() => raw.check_confirmation(kind, digest, text));
}

/** What the closed list says of the Owner page call `name`: its Motif and Tool, whether it writes, and the kind of Confirmation it opens or needs used (CAD-0014, D-429). */
export function ownerPageCall(name: string): Result<OwnerPageCallFacts> {
  const problem = rt.check(name);
  return problem ? fail(problem) : rt.call(() => raw.owner_page_call(name));
}

/** What the list says of the call that carries out a Confirmation of `kind`. */
export function carryOutCall(kind: string): Result<OwnerPageCallFacts> {
  const problem = rt.check(kind);
  return problem ? fail(problem) : rt.call(() => raw.carry_out_call(kind));
}

/**
 * Reads the text a Motif answered to a call that opens a Confirmation of
 * `kind`: `fixed` with the digest and counts to open it with, or `not_fixed`,
 * whose reasons are in the same text. An error for anything else, and for a
 * list checkConfirmation refuses. Bound the text's length first.
 */
export function confirmationWanted(kind: string, text: string): Result<ConfirmationWanted> {
  const problem = rt.check(kind) ?? rt.check(text);
  return problem ? fail(problem) : rt.call(() => raw.confirmation_wanted(kind, text));
}

/** The row's times for WASM, or undefined when one isn't a number or null. */
function confirmationArgs(row: ConfirmationRow): [number, number | undefined, number | undefined] | undefined {
  const { openedAt, confirmedAt, usedAt } = row;
  if (!isTime(openedAt) || !(confirmedAt === null || isTime(confirmedAt)) || !(usedAt === null || isTime(usedAt))) return undefined;
  return [openedAt, confirmedAt ?? undefined, usedAt ?? undefined];
}

/** What sending the confirm form does: Go (check the code), Already (confirmed before; check no code) or Refused. `sessionAlive` is ownerSessionAlive's answer for the session it was opened in. */
export function confirmStep(row: ConfirmationRow, sessionAlive: boolean, now: number): Result<ConfirmationStep> {
  const a = confirmationArgs(row);
  if (a === undefined || typeof row.kind !== "string" || rt.check(row.kind) !== undefined || typeof sessionAlive !== "boolean" || !isTime(now)) return fail(MALFORMED);
  return rt.call(() => raw.confirm_step(row.kind, ...a, sessionAlive, now));
}

/** What using the Confirmation as `asked` does: Go, or Refused with nothing used up. */
export function useStep(row: ConfirmationRow, asked: string, sessionAlive: boolean, now: number): Result<ConfirmationStep> {
  const a = confirmationArgs(row);
  if (a === undefined || typeof row.kind !== "string" || typeof asked !== "string" || (rt.check(row.kind) ?? rt.check(asked)) !== undefined) return fail(MALFORMED);
  if (typeof sessionAlive !== "boolean" || !isTime(now)) return fail(MALFORMED);
  return rt.call(() => raw.use_step(row.kind, asked, ...a, sessionAlive, now));
}

// ---------------------------------------------------------------- Retention (FER-0010)
//
// What the scheduled retention run and Forget me may delete (D-39). Every
// `now - period` is worked out in WASM: Fermata reads rows, asks these and
// deletes by key, and never does time arithmetic on a retention period.

/** One Grant of a Subject as its Audit entries show it: D1's Unix seconds of its `granted` entry and of its end entry (null for none). */
export type GrantTimes = { readonly grantedAt: number; readonly endedAt: number | null };

/** The newest time a record of kind `record` may have and be due at `now`; null for the records that go with their Subject (email, SubjectId, last-used). */
export function retentionCutoff(record: RetentionRecord, now: number): Result<number | null> {
  if (typeof record !== "string" || rt.check(record) !== undefined || !isTime(now)) return fail(MALFORMED);
  return rt.call(() => raw.retention_cutoff(record, now));
}

/** For a record that counts from its own Grant's end (a retired refresh token, a Pending owner grant): a Grant granted at or before this time has lapsed long enough for the record to be due, even with no end entry; null for other records. */
export function lapsedGrantCutoff(record: RetentionRecord, now: number): Result<number | null> {
  if (typeof record !== "string" || rt.check(record) !== undefined || !isTime(now)) return fail(MALFORMED);
  return rt.call(() => raw.lapsed_grant_cutoff(record, now));
}

/** The run's Subject candidates have no `granted` entry after this time: a Subject granted since can't be due yet. */
export function subjectCandidateCutoff(now: number): Result<number> {
  return isTime(now) ? rt.call(() => raw.subject_candidate_cutoff(now)) : fail(MALFORMED);
}

/** With subjectCandidateCutoff, the run's exact Subject filter: a Subject with a Grant granted after this time and not ended by the candidate cutoff is not due. */
export function subjectLiveGrantCutoff(now: number): Result<number> {
  return isTime(now) ? rt.call(() => raw.subject_live_grant_cutoff(now)) : fail(MALFORMED);
}

/**
 * Whether the run may delete the Subject `subjectId` (made at `createdAt`,
 * with `grants`) at `now`: Forget once 90 days have passed since its last
 * Grant ended, where a Grant ends at the earlier of its end entry and the
 * longest Grant lifetime. The configured Owner is always Keep, and so is
 * any time WASM can't read.
 */
export function subjectForgettable(subjectId: string, owner: string | undefined, createdAt: number, grants: readonly GrantTimes[], now: number): Result<SubjectRetention> {
  const problem = firstProblem(rt.check(subjectId), checkOwner(owner));
  if (problem) return fail(problem);
  if (!isTime(createdAt) || !isTime(now) || !Array.isArray(grants)) return fail(MALFORMED);
  const granted: number[] = [];
  const ended: number[] = [];
  for (const g of grants) {
    if (typeof g !== "object" || g === null || !isTime(g.grantedAt)) return fail(MALFORMED);
    if (g.endedAt === null) ended.push(-1);
    else if (isTime(g.endedAt) && g.endedAt >= 0) ended.push(g.endedAt);
    else return fail(MALFORMED);
    granted.push(g.grantedAt);
  }
  return rt.call(() => raw.subject_forgettable(subjectId, owner, createdAt, Float64Array.from(granted), Float64Array.from(ended), now));
}

/** Whether Forget me may erase `subjectId`: OwnerRefused for the configured Owner, who is not erased this way. */
export function forgetAllowed(subjectId: string, owner: string | undefined): Result<ForgetAllowed> {
  const problem = firstProblem(rt.check(subjectId), checkOwner(owner));
  return problem ? fail(problem) : rt.call(() => raw.forget_allowed(subjectId, owner));
}

// ----------------------------------------------------------- panels

/**
 * Checks a Page's Panel Blocks against Counterpoint's closed list of Panel
 * kinds (CTR-0009, D-382): null when every Panel Block is a listed kind,
 * byte for byte, with arguments exactly within its bounds; else the first
 * refusal, `InvalidPanelBlock` with the Block's position (from 0) and a
 * fixed reason, never the Page's text. Blocks over MAX_PAGE_BLOCKS_BYTES as
 * JSON are refused before they are copied into WASM.
 */
export function checkPageBlocks(blocks: PageBlocks): Result<null> {
  const text = objectText(blocks);
  if (text === undefined) return fail(MALFORMED);
  const problem = rt.check(text, "pageBlocks");
  return problem ? fail(problem) : rt.call(() => raw.check_page_blocks(text));
}

/**
 * checkPageBlocks for a Page's Blocks as their JSON text, exactly as stored:
 * use this when you hold the text, so a repeated key is refused by Rust
 * rather than collapsed by a JSON.parse here. Text over
 * MAX_PAGE_BLOCKS_BYTES is refused before it is copied into WASM.
 */
export function checkPageBlocksText(text: string): Result<null> {
  const problem = rt.check(text, "pageBlocks");
  return problem ? fail(problem) : rt.call(() => raw.check_page_blocks(text));
}

/**
 * Plans a Page for a Viewer (CTR-0009, D-382), inside Cadence's page read:
 * `blocks` is the Page Blocks' JSON text, exactly as stored (never
 * re-parsed here), `live` the live Motifs (D-379) and `registry` the
 * snapshot. The Viewer is named by its tier only and its Scope set is built
 * in Rust: v1 builds the public Viewer, and any other tier is
 * InvalidViewerTier. A Panel the Viewer can't see, whose Motif isn't live
 * or isn't in the registry, or that isn't a listed kind with arguments in
 * bounds is left out exactly as if it weren't written. Text over
 * MAX_PAGE_BLOCKS_BYTES is refused before it is copied into WASM.
 */
export function planPage(tier: ViewerTier, blocks: string, live: readonly string[], registry: Registry): Result<PagePlan> {
  const list = liveList(live);
  if (!list.ok) return list;
  const r = objectText(registry);
  if (r === undefined) return fail(MALFORMED);
  const problem = firstProblem(rt.check(tier), rt.check(blocks, "pageBlocks"));
  return problem ? fail(problem) : rt.call(() => raw.plan_page(tier, blocks, list.value, r));
}

/**
 * Plans the read of a page source for a Viewer (CAD-0011, D-393), inside
 * Cadence's page read: `kind` is a kind that reads a whole Page, which
 * planPage never keeps, and `args` its arguments' JSON text. The read, or
 * null when the source is hidden, unknown or malformed, text that can't
 * reach Rust included, so all of those are one answer. An error is about
 * the tier, `live` or `registry` only.
 */
export function planPageSource(tier: ViewerTier, kind: string, args: string, live: readonly string[], registry: Registry): Result<PanelRead | null> {
  const list = liveList(live);
  if (!list.ok) return list;
  const r = objectText(registry);
  if (r === undefined) return fail(MALFORMED);
  const problem = rt.check(tier);
  if (problem) return fail(problem);
  if (firstProblem(rt.check(kind), rt.check(args, "pageBlocks"))) return ok(null);
  return rt.call(() => raw.plan_page_source(tier, kind, args, list.value, r));
}

/**
 * The key of the Copy for a Panel of kind `kind` with the checked arguments
 * `args` (a planned Panel's), seen by `tier` (D-384): made from the kind,
 * the arguments and the tier only. null for a kind that reads nothing and
 * for every tier but public. A kind or arguments outside the list are
 * InvalidPanel; arguments over MAX_PAGE_BLOCKS_BYTES as JSON are refused
 * before they are copied into WASM.
 */
export function copyKey(kind: string, args: PanelArgs, tier: ViewerTier): Result<string | null> {
  const text = objectText(args);
  if (text === undefined) return fail(MALFORMED);
  const problem = firstProblem(rt.check(kind), rt.check(tier), rt.check(text, "pageBlocks"));
  return problem ? fail(problem) : rt.call(() => raw.copy_key(kind, text, tier));
}

// A Panel's answer can be as large as its Motif's RPC answer. A text over
// the largest kind's cap can't be accepted, so, as boundProbeAnswer does,
// it is replaced before any encoding by a stand-in one byte over that cap:
// Rust still decides, in its own order (an error result, not one text, then
// TooLarge), on a bounded copy.
let answerStandIn: string | undefined;

/** `result` with every text over MAX_PANEL_ANSWER_BYTES replaced by the fixed stand-in; otherwise `result` itself. */
function boundPanelResult(result: AnyToolResult): AnyToolResult {
  if (result === null || typeof result !== "object" || result.kind !== "ok" || !Array.isArray(result.content)) return result;
  const over = (c: unknown): boolean => {
    const t = c !== null && typeof c === "object" ? (c as { text?: unknown }).text : undefined;
    return typeof t === "string" && t.length > MAX_PANEL_ANSWER_BYTES / 3 && utf8Length(t) > MAX_PANEL_ANSWER_BYTES;
  };
  if (!result.content.some(over)) return result;
  answerStandIn ??= "x".repeat(MAX_PANEL_ANSWER_BYTES + 1);
  const stand = answerStandIn;
  return { ...result, content: result.content.map((c) => (over(c) ? { ...c, text: stand } : c)) };
}

/**
 * Checks a Motif's Tool result as the answer of a Panel of kind `kind`
 * (CTR-0009, D-382), inside Cadence's page read: `{accepted}` with the
 * answer (its items cut to the kind's show count) and how many items it
 * kept, or `{refused}` with a fixed code, never the answer's text. The
 * kind must be listed byte for byte (else InvalidPanel). A not_found code
 * from the shell's mapping and the refused code `not_found` are both the
 * Motif's authoritative no; every other refusal is a failed read.
 */
export function checkPanelAnswer(kind: string, result: AnyToolResult): Result<PanelAnswerCheck> {
  const text = objectText(boundPanelResult(result));
  if (text === undefined) return fail(MALFORMED);
  const problem = rt.check(kind);
  return problem ? fail(problem) : rt.call(() => raw.check_panel_answer(kind, text));
}

/**
 * A kept Panel's outcome (CTR-0009, D-384) from the read's result, its
 * Copy's age, its Motif's state and Lockdown (both from this request's page
 * read, never from the Copy's time), the Viewer's tier and where it is
 * shown, under `policy` (InvalidPanelPolicy for a zero or inverted time).
 */
export function panelOutcome(input: PanelOutcomeInput, policy: PanelPolicy): Result<PanelOutcome> {
  const [i, p] = [objectText(input), objectText(policy)];
  if (i === undefined || p === undefined) return fail(MALFORMED);
  return rt.call(() => raw.panel_outcome(i, p));
}

// ------------------------------------------------- input-required results

/**
 * MCP 2026-07-28's `InputRequiredResult` body (`resultType`,
 * `inputRequests`, `requestState`) as Counterpoint renders it from a
 * checked form: MCP's shape, not ours, so it is passed on unchanged and
 * never built or edited in TypeScript.
 */
export type McpInputRequired = { readonly [key: string]: unknown };

/**
 * Checks a Motif's Tool result, as the JSON text it answered with, as an
 * input-required result (CTR-0010): the checked form when every rule
 * passes (flat fields only, bounds, no link, control or bidi text, a
 * well-formed request state), else a fixed reason, never the form's text:
 * InputRequiredTooLarge (over MAX_INPUT_REQUIRED_BYTES, before it is copied
 * into WASM), MalformedToolResult (position only), NotInputRequired or
 * InvalidForm. Pass the text as received, so a repeated key is Rust's to
 * refuse, not collapsed by a JSON.parse here.
 */
export function checkInputRequired(text: string): Result<InputRequired> {
  const problem = rt.check(text, "inputRequired");
  return problem ? fail(problem) : rt.call(() => raw.check_input_required(text));
}

/**
 * checkInputRequired, then the checked form rendered as MCP's
 * InputRequiredResult body (CTR-0010), so Cadence returns it inside its
 * answer and never assembles a form schema. The same errors as
 * checkInputRequired.
 */
export function mcpInputRequired(text: string): Result<McpInputRequired> {
  const problem = rt.check(text, "inputRequired");
  return problem ? fail(problem) : rt.call(() => raw.mcp_input_required(text));
}

/**
 * Reads a retried call's requestState and inputResponses (CTR-0010), the
 * latter as the JSON text it arrived in: the form answers by key, keys
 * that aren't input keys and entries that aren't form answers dropped (the
 * spec's "ignore what it does not recognise"). RetryTooLarge over
 * MAX_RETRY_BYTES, before it is copied into WASM; else InvalidRetry with a
 * fixed reason. The request state is attacker-controlled: the Motif finds
 * its own record by it and checks the caller, expiry and single use there.
 */
export function readRetry(requestState: string, inputResponses: string): Result<RetryInput> {
  const problem = firstProblem(rt.check(requestState), rt.check(inputResponses, "retry"));
  return problem ? fail(problem) : rt.call(() => raw.read_retry(requestState, inputResponses));
}

/**
 * Checks one response (as readRetry gave it) against the form it answers
 * (CTR-0010): `accepted` with only the form's fields, each of its type and
 * within its bounds; `declined`; `cancelled`; `missing` (ask again) or
 * `invalid`, naming the fields. A form with no fields is `accepted` only by
 * an accept that holds nothing, under any key (FUG-0018). Pass the form the Motif built from its own
 * stored state, never one rebuilt from the retry. An optional field left
 * out is absent, never its default.
 */
export function checkAnswers(form: FormRequest, response: ElicitResponse): Result<Answers> {
  const [f, r] = [objectText(form), objectText(response)];
  if (f === undefined || r === undefined) return fail(MALFORMED);
  const problem = firstProblem(rt.check(f, "inputRequired"), rt.check(r, "retry"));
  return problem ? fail(problem) : rt.call(() => raw.check_answers(f, r));
}

/**
 * Whether a request's `_meta` declares form-mode elicitation (CTR-0010):
 * its clientCapabilities' elicitation is `{}` or has a `form` object. For
 * Cadence to apply before it passes an input-required result on (CAD-0012).
 */
export function formElicitationDeclared(meta: unknown): Result<boolean> {
  const text = meta === undefined ? "null" : json(meta);
  if (text === undefined) return fail(MALFORMED);
  const problem = rt.check(text, "retry");
  return problem ? fail(problem) : rt.call(() => raw.form_elicitation_declared(text));
}
