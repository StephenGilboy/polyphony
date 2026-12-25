// Antiphon's call pipeline: the Motif template's (MOT-0001), with an async
// Tool runner and its D1 store (ANT-0003; one shared shell is FU-333). It
// reads the configuration, the clock and the call, and writes one log
// line; every decision is a domain function's, Counterpoint's or
// antiphon-core's (D-24, D-30).
//
// Order, for each call (`now` read once):
//   1. the call's shape: three strings, arguments within 64 KiB, else
//      invalid_arguments (needs no claims, reveals only the bound);
//   2. the environment (only local and staging are served) and the
//      configuration (issuer and verifying keys), else refused;
//   3. Counterpoint verifies the claims for this Motif, else refused;
//   4. Counterpoint authorizes the Tool, else not_found for UnknownTool
//      (only ever after valid claims) or refused;
//   5. unless the Tool is public, Counterpoint says whether the Subject is
//      the Owner's (OWNER_SUBJECT_ID), else refused (D-96, D-445);
//   6. the Tool's arguments, else invalid_arguments; then the Tool runs.
// Nothing before step 6 reads D1 or the Queue.
import {
  CONTRACT_VERSION,
  type ParsedManifest,
  type ReceivedCall,
  type ToolManifest,
  type VerifiedClaims,
  type VerifyingKeys,
  authorizeCall,
  createVerifyingKeys,
  isOwner,
  isVerifiedClaims,
  parseManifest,
  verifyClaims,
} from "@polyphony/counterpoint";
import { logger } from "@polyphony/logging";
import {
  type CallAnswer,
  INVALID,
  type Outcome,
  type ParsedArgs,
  callShapeOk,
  authorizationRefusal,
  claimsRefusal,
  isListedTool,
  refusedFor,
  toolAnswer,
} from "../domain/call.ts";
import { parseIssuer, parseKeyConfig, serves } from "../domain/config.ts";
import { isPublicTool, ownerRefusal } from "../domain/owner.ts";
import { type ToolOutcome, callerOf } from "../domain/tools.ts";
import { type SendLimits, parseSendLimits } from "../domain/limits.ts";
import { SPAM_MINUTES, cutoffsAt } from "./retention.ts";
import { AntiphonStore, type D1Database, type Queue } from "./storage.ts";
import type { ToolContext } from "./tools.ts";

// The template's outcomes, plus refused_chat (drift 2): the chat Subject
// turned away by send or my_messages, logged apart so it shows up.
// And send_not_queued: a stored Message whose Queue step failed after the answer.
type LogOutcome = Outcome | "refused_chat" | "send_not_queued";
const OUTCOMES: readonly LogOutcome[] = ["ok", "invalid_arguments", "not_found", "refused", "unavailable", "internal", "refused_chat", "send_not_queued"];

/** What Antiphon reads from its environment. The issuer and keys are deploy config (D-104), never committed. */
export interface Env {
  readonly POLYPHONY_ENVIRONMENT?: string;
  readonly CADENCE_ISSUER?: string;
  readonly CADENCE_VERIFYING_KEYS?: string;
  /** The Owner's SubjectId, a plain deploy variable (D-445) ANT-0008 adds. Unset, every Owner Tool is refused. */
  readonly OWNER_SUBJECT_ID?: string;
  readonly DB: D1Database;
  readonly TRIAGE: Queue;
  /** The send limits (D-97), filled at deploy by ANT-0008; until then only the tests supply it, and every send is refused. */
  readonly ANTIPHON_SEND_LIMITS?: string;
  /** The burst guard (a Rate Limiting binding), added at every level by ANT-0008; the tests fake it. */
  readonly SEND_BURST_LIMIT?: BurstLimiter;
}

/** The part of a Rate Limiting binding Antiphon uses: the port the tests fake. */
export interface BurstLimiter {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

/** A Motif's own domain: its id, its manifest, its argument check and its Tools. */
export interface MotifDomain<A> {
  readonly motif: string;
  manifest(contract: string): ToolManifest;
  parseArgs(tool: string, argsJson: string): ParsedArgs<A>;
  runTool(args: A, ctx: ToolContext): Promise<ToolOutcome>;
}

type Ready = {
  readonly ok: true;
  readonly manifest: ParsedManifest;
  readonly keys: VerifyingKeys;
  readonly store: AntiphonStore;
  /** Null when not configured or invalid: every send is refused (limits_unset). */
  readonly limits: SendLimits | null;
};
type Config = Ready | { readonly ok: false; readonly reason: string };

// Built once per isolate for each env object; a failure is kept too, since
// configuration doesn't change within an isolate.
const configs = new WeakMap<object, Promise<Config>>();

async function buildConfig<A>(domain: MotifDomain<A>, env: Env): Promise<Config> {
  const manifest = parseManifest(JSON.stringify(domain.manifest(CONTRACT_VERSION)));
  if (!manifest.ok) return { ok: false, reason: `manifest:${manifest.error.type}` };
  const issuer = parseIssuer(env.CADENCE_ISSUER);
  if (!issuer.ok) return { ok: false, reason: `config:${issuer.problem}` };
  const entries = parseKeyConfig(env.CADENCE_VERIFYING_KEYS);
  if (!entries.ok) return { ok: false, reason: `config:${entries.problem}` };
  const keys = await createVerifyingKeys(issuer.value, entries.value);
  if (!keys.ok) return { ok: false, reason: `config:${keys.error.type}` };
  return { ok: true, manifest: manifest.value, keys: keys.value, store: new AntiphonStore(env.DB), limits: parseSendLimits(env.ANTIPHON_SEND_LIMITS, SPAM_MINUTES) };
}

function configFor<A>(domain: MotifDomain<A>, env: Env): Promise<Config> {
  let config = configs.get(env);
  if (config === undefined) {
    config = buildConfig(domain, env).catch(() => ({ ok: false, reason: "config:exception" }) as const);
    configs.set(env, config);
  }
  return config;
}

/** The Motif's Tool manifest, as JSON text. */
export function manifestJson<A>(domain: MotifDomain<A>): string {
  return JSON.stringify(domain.manifest(CONTRACT_VERSION));
}

type Who = { claims: VerifiedClaims | null };
/** A call's answer, with what only the log line carries. */
type Answered = CallAnswer & { readonly count?: number | undefined; readonly refusedChat?: true | undefined; readonly later?: (() => Promise<void>) | undefined };

async function answer<A>(domain: MotifDomain<A>, env: Env, signed: unknown, call: ReceivedCall, now: number, who: Who): Promise<Answered> {
  if (!callShapeOk(signed, call.tool, call.argsJson)) return INVALID;
  const s = signed as string;
  const t = call.tool as string;
  if (!serves(env.POLYPHONY_ENVIRONMENT)) return refusedFor("environment");
  const config = await configFor(domain, env);
  if (!config.ok) return refusedFor(config.reason);
  const verified = await verifyClaims(s, config.keys, domain.motif, now);
  if (!verified.ok) return claimsRefusal(verified.error);
  who.claims = verified.value;
  const allowed = authorizeCall(config.manifest, call, verified.value);
  if (!allowed.ok) return authorizationRefusal(allowed.error);
  if (!isPublicTool(t)) {
    const refused = ownerRefusal(isOwner(verified.value.claims.subject, env.OWNER_SUBJECT_ID));
    if (refused !== null) return refused;
  }
  const args = domain.parseArgs(t, call.argsJson as string);
  if (!args.ok) return INVALID;
  const ran = await domain.runTool(args.value, {
    now,
    caller: callerOf(verified.value.claims.subject),
    grant: verified.value.claims.grant,
    store: config.store,
    cutoffs: cutoffsAt(now),
    limits: config.limits,
    burst: env.SEND_BURST_LIMIT ?? null,
    queue: env.TRIAGE,
  });
  return { ...toolAnswer(ran.result), reason: ran.reason, count: ran.count, refusedChat: ran.refusedChat, later: ran.later };
}

/**
 * Answers one call with a ToolResult as JSON text, and logs exactly one JSON
 * line through the shared logger (OPS-0004): request_id, worker,
 * environment, outcome (refused_chat for the chat Subject turned away),
 * subject, grant_id, motif, tool, reason, kid, duration_ms and count: for
 * intake and send, how many keys the caller sent; for my_messages, how
 * many Messages it answered; for the Owner's reads, how many rows. Never the claims,
 * the arguments, a key, or an antiphon-core sample (FU-098). An exception is
 * a refusal to the caller and an "error" line with only its class.
 *
 * What a Tool leaves for later goes to `waitUntil`, so the answer doesn't
 * wait for it; if it fails, that is one more line, send_not_queued.
 */
export async function handleCall<A>(domain: MotifDomain<A>, env: Env, signed: unknown, call: ReceivedCall, waitUntil: (work: Promise<unknown>) => void): Promise<string> {
  const started = Date.now();
  const now = Math.floor(started / 1000);
  const manifest = domain.manifest(CONTRACT_VERSION);
  const log = logger({ worker: `motif-${domain.motif}`, environment: env.POLYPHONY_ENVIRONMENT, outcomes: OUTCOMES, names: [domain.motif, ...manifest.tools.map((t) => t.name)], verified: isVerifiedClaims });
  const who: Who = { claims: null };
  let a: Answered;
  let thrown: { readonly e: unknown } | undefined;
  try {
    a = await answer(domain, env, signed, call, now, who);
  } catch (e) {
    a = refusedFor("exception");
    thrown = { e };
  }
  const fields = {
    claims: who.claims,
    motif: domain.motif,
    tool: isListedTool(manifest, call.tool) ? call.tool : "unknown",
    reason: a.reason,
    kid: a.kid,
    duration_ms: Date.now() - started,
    ...(a.count === undefined ? {} : { count: a.count }),
  };
  if (thrown === undefined) log.event(a.refusedChat === true ? "refused_chat" : a.outcome, fields);
  else log.error(thrown.e, fields);
  if (a.later !== undefined) waitUntil(a.later().catch(() => log.event("send_not_queued", { claims: who.claims, motif: domain.motif, tool: fields.tool })));
  return JSON.stringify(a.result);
}
