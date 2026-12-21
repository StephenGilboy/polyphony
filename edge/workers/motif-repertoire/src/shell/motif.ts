// Repertoire's call pipeline: the Motif template's (MOT-0001), with an
// async Tool runner, its D1 store and the Library config (REP-0003; one
// shared shell is FU-333). It reads the configuration, the clock and the
// call, and writes one log line; every decision is a domain function's,
// Counterpoint's or repertoire-core's (D-24, D-30).
//
// Order, for each call (`now` read once):
//   1. the call's shape: three strings, arguments within 64 KiB, else
//      invalid_arguments (needs no claims, reveals only the bound);
//   2. the environment (local, staging and production) and the
//      configuration (issuer, verifying keys, the Library config the core
//      checks), else refused;
//   3. Counterpoint verifies the claims for this Motif, else refused;
//   4. Counterpoint authorizes the Tool, else not_found for UnknownTool
//      (only ever after valid claims) or refused;
//   5. the Tool's arguments, else invalid_arguments; then the Tool runs.
// The optional _meta, requestState and inputResponses (CTR-0010) are shape
// checked with the call (step 1) and read only by the Tool that asks a form.
// Nothing before step 5 reads D1. The Owner SubjectId is read from the
// Worker's own OWNER_SUBJECT_ID only, and judged by the core when a Tool
// needs it: an unset, unfilled or malformed value answers unavailable.
import {
  type AnyToolResult,
  CONTRACT_VERSION,
  type ParsedManifest,
  type ToolManifest,
  type VerifiedClaims,
  type VerifyingKeys,
  authorizeCall,
  createVerifyingKeys,
  isVerifiedClaims,
  parseManifest,
  verifyClaims,
} from "@polyphony/counterpoint";
import { logger } from "@polyphony/logging";
import { checkConfig } from "@polyphony/repertoire";
import {
  type CallAnswer,
  INVALID,
  type Outcome,
  REFUSAL,
  type ParsedArgs,
  callShapeOk,
  authorizationRefusal,
  claimsRefusal,
  isListedTool,
  refusedFor,
  toolAnswer,
} from "../domain/call.ts";
import { type CallInput, callInput } from "../domain/input.ts";
import { type Served, environmentOf, ownerValue, parseIssuer, parseKeyConfig, parseRepertoireConfig } from "../domain/config.ts";
import { type Counts, NO_COUNTS, type ToolOutcome } from "../domain/tools.ts";
import type { ToolContext } from "./reading.ts";
import { type D1Database, RepertoireStore } from "./storage.ts";

const OUTCOMES: readonly Outcome[] = ["ok", "invalid_arguments", "not_found", "refused", "unavailable", "internal"];

/** What Repertoire reads from its environment. The issuer, keys and Library config are deploy config (D-104), never committed. */
export interface Env {
  readonly POLYPHONY_ENVIRONMENT?: string;
  readonly CADENCE_ISSUER?: string;
  readonly CADENCE_VERIFYING_KEYS?: string;
  /** The Owner's Library config (Themes, Source labels, licence): repertoire-core checks it. */
  readonly REPERTOIRE_CONFIG?: string;
  /** The Owner's SubjectId, the plain deploy variable `{{owner-subject-id}}` (as Fermata reads it). */
  readonly OWNER_SUBJECT_ID?: string;
  readonly DB: D1Database;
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
  readonly environment: Served;
  readonly config: string;
  readonly store: RepertoireStore;
};
type Config = Ready | { readonly ok: false; readonly reason: string };

// Built once per isolate for each env object; a failure is kept too, since
// configuration doesn't change within an isolate. The store belongs to the
// env object, never to the module.
const configs = new WeakMap<object, Promise<Config>>();

async function buildConfig<A>(domain: MotifDomain<A>, env: Env, environment: Served): Promise<Config> {
  const manifest = parseManifest(JSON.stringify(domain.manifest(CONTRACT_VERSION)));
  if (!manifest.ok) return { ok: false, reason: `manifest:${manifest.error.type}` };
  const issuer = parseIssuer(env.CADENCE_ISSUER);
  if (!issuer.ok) return { ok: false, reason: `config:${issuer.problem}` };
  const entries = parseKeyConfig(env.CADENCE_VERIFYING_KEYS);
  if (!entries.ok) return { ok: false, reason: `config:${entries.problem}` };
  const keys = await createVerifyingKeys(issuer.value, entries.value);
  if (!keys.ok) return { ok: false, reason: `config:${keys.error.type}` };
  // Repertoire's own: the Library config, which the core checks for this
  // environment (a synthetic one is refused in production). Named in the
  // log by its problem only, never its value.
  const configText = parseRepertoireConfig(env.REPERTOIRE_CONFIG);
  if (!configText.ok) return { ok: false, reason: `config:${configText.problem}` };
  const checked = checkConfig(configText.value, environment);
  if (!checked.ok) return { ok: false, reason: `config:repertoire-config:${checked.error.type}` };
  return { ok: true, manifest: manifest.value, keys: keys.value, environment, config: configText.value, store: new RepertoireStore(env.DB) };
}

function configFor<A>(domain: MotifDomain<A>, env: Env, environment: Served): Promise<Config> {
  let config = configs.get(env);
  if (config === undefined) {
    config = buildConfig(domain, env, environment).catch(() => ({ ok: false, reason: "config:exception" }) as const);
    configs.set(env, config);
  }
  return config;
}

/** The Motif's Tool manifest, as JSON text. */
export function manifestJson<A>(domain: MotifDomain<A>): string {
  return JSON.stringify(domain.manifest(CONTRACT_VERSION));
}

type Who = { claims: VerifiedClaims | null };
/** A call's answer, a Tool's input-required form included (CTR-0010): the template's CallAnswer with any Tool result. */
type MotifAnswer = Omit<CallAnswer, "result"> & { readonly result: AnyToolResult };
type Answered = { answer: MotifAnswer; counts: Counts };

async function answer<A>(domain: MotifDomain<A>, env: Env, signed: unknown, tool: unknown, argsJson: unknown, extra: readonly unknown[], now: number, who: Who): Promise<Answered> {
  const plain = (answer: CallAnswer): Answered => ({ answer, counts: NO_COUNTS });
  if (!callShapeOk(signed, tool, argsJson)) return plain(INVALID);
  const input: CallInput | undefined = callInput(extra[0], extra[1], extra[2]);
  if (input === undefined) return plain(INVALID);
  const s = signed as string;
  const t = tool as string;
  const environment = environmentOf(env.POLYPHONY_ENVIRONMENT);
  if (environment === undefined) return plain(refusedFor("environment"));
  const config = await configFor(domain, env, environment);
  if (!config.ok) return plain(refusedFor(config.reason));
  const verified = await verifyClaims(s, config.keys, domain.motif, now);
  if (!verified.ok) return plain(claimsRefusal(verified.error));
  who.claims = verified.value;
  const allowed = authorizeCall(config.manifest, t, verified.value);
  if (!allowed.ok) return plain(authorizationRefusal(allowed.error));
  const args = domain.parseArgs(t, argsJson as string);
  if (!args.ok) return plain(INVALID);
  const ctx: ToolContext = {
    now,
    environment: config.environment,
    config: config.config,
    // The caller: the verified Subject, the Worker's own Owner value, and no
    // Groups until REP-0011. Never anything from the arguments.
    caller: { subject: verified.value.claims.subject, owner: ownerValue(env.OWNER_SUBJECT_ID), groups: [] },
    // Who the verified claims name, for Repertoire's Audit log and the
    // client label (REP-0005): never anything from the arguments.
    who: { subject: verified.value.claims.subject, grant: verified.value.claims.grant, request: verified.value.claims.request },
    store: config.store,
    // The call's _meta, requestState and inputResponses, exactly as passed:
    // only Counterpoint reads them, and the Tool trusts none of them.
    input,
  };
  const ran = await domain.runTool(args.value, ctx);
  // A Tool's own refusal (a curation call from anyone but the Owner) is the
  // same fixed "refused" as Counterpoint's, and logged as refused.
  // An input-required form (approve, widening) is an ok call in the log.
  const result = ran.result;
  const answered: MotifAnswer =
    result === REFUSAL
      ? refusedFor(ran.reason ?? "refused")
      : result.kind === "input_required"
        ? { result, outcome: "ok", reason: ran.reason, kid: null }
        : { ...toolAnswer(result), reason: ran.reason };
  return { answer: answered, counts: ran.counts };
}

/**
 * Answers one call with a ToolResult as JSON text, and logs exactly one JSON
 * line through the shared logger (OPS-0004): request_id, worker,
 * environment, outcome, subject, grant_id, motif, tool, reason, kid,
 * duration_ms and counts (Lessons answered, Records given to the core). Never
 * the claims, the arguments, an id asked for, Lesson text or a key, nor a
 * form, its answers or its requestState. An
 * exception is a refusal to the caller and an "error" line with only its
 * class.
 */
export async function handleCall<A>(domain: MotifDomain<A>, env: Env, signed: unknown, tool: unknown, argsJson: unknown, ...extra: unknown[]): Promise<string> {
  const started = Date.now();
  const now = Math.floor(started / 1000);
  const manifest = domain.manifest(CONTRACT_VERSION);
  const log = logger({ worker: `motif-${domain.motif}`, environment: env.POLYPHONY_ENVIRONMENT, outcomes: OUTCOMES, names: [domain.motif, ...manifest.tools.map((t) => t.name)], verified: isVerifiedClaims });
  const who: Who = { claims: null };
  let a: Answered;
  let thrown: { readonly e: unknown } | undefined;
  try {
    a = await answer(domain, env, signed, tool, argsJson, extra, now, who);
  } catch (e) {
    a = { answer: refusedFor("exception"), counts: NO_COUNTS };
    thrown = { e };
  }
  const fields = {
    claims: who.claims,
    motif: domain.motif,
    tool: isListedTool(manifest, tool) ? tool : "unknown",
    reason: a.answer.reason,
    kid: a.answer.kid,
    duration_ms: Date.now() - started,
    counts: a.counts,
  };
  if (thrown === undefined) log.event(a.answer.outcome, fields);
  else log.error(thrown.e, fields);
  return JSON.stringify(a.answer.result);
}
