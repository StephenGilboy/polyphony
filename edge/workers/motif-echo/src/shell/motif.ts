// The call pipeline every Motif shares (MOT-0001, generic: the Motif
// template carries this file unchanged). It reads the configuration, the
// clock and the call, and writes one log line; every decision is a domain
// function's or Counterpoint's (D-24, D-30).
//
// Order, for each call (`now` read once):
//   1. the call's shape: three strings, arguments within 64 KiB, else
//      invalid_arguments (needs no claims, reveals only the bound);
//   2. the environment (only local and staging are served) and the
//      configuration (issuer and verifying keys), else refused;
//   3. Counterpoint verifies the claims for this Motif, else refused;
//   4. Counterpoint authorizes the Tool, else not_found for UnknownTool
//      (only ever after valid claims) or refused;
//   5. the Tool's arguments, else invalid_arguments; then the Tool runs.
import {
  CONTRACT_VERSION,
  type ParsedManifest,
  type ReceivedCall,
  type ToolManifest,
  type ToolResult,
  type VerifiedClaims,
  type VerifyingKeys,
  authorizeCall,
  createVerifyingKeys,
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

const OUTCOMES: readonly Outcome[] = ["ok", "invalid_arguments", "not_found", "refused", "unavailable", "internal"];

/** What a Motif reads from its environment. The issuer and keys are deploy config (D-104), never committed. */
export interface Env {
  readonly POLYPHONY_ENVIRONMENT?: string;
  readonly CADENCE_ISSUER?: string;
  readonly CADENCE_VERIFYING_KEYS?: string;
}

/** A Motif's own domain: its id, its manifest, its argument check and its Tools. */
export interface MotifDomain<A> {
  readonly motif: string;
  manifest(contract: string): ToolManifest;
  parseArgs(tool: string, argsJson: string): ParsedArgs<A>;
  runTool(args: A): ToolResult;
}

type Ready = { readonly ok: true; readonly manifest: ParsedManifest; readonly keys: VerifyingKeys };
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
  return { ok: true, manifest: manifest.value, keys: keys.value };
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

async function answer<A>(domain: MotifDomain<A>, env: Env, signed: unknown, call: ReceivedCall, now: number, who: Who): Promise<CallAnswer> {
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
  const args = domain.parseArgs(t, call.argsJson as string);
  if (!args.ok) return INVALID;
  return toolAnswer(domain.runTool(args.value));
}

/**
 * Answers one call with a ToolResult as JSON text, and logs exactly one JSON
 * line through the shared logger (OPS-0004): request_id, worker,
 * environment, outcome, subject, grant_id, motif, tool, reason, kid and
 * duration_ms. Never the claims, the arguments or a key. An exception is
 * a refusal to the caller and an "error" line with only its class.
 */
export async function handleCall<A>(domain: MotifDomain<A>, env: Env, signed: unknown, call: ReceivedCall): Promise<string> {
  const started = Date.now();
  const now = Math.floor(started / 1000);
  const manifest = domain.manifest(CONTRACT_VERSION);
  const log = logger({ worker: `motif-${domain.motif}`, environment: env.POLYPHONY_ENVIRONMENT, outcomes: OUTCOMES, names: [domain.motif, ...manifest.tools.map((t) => t.name)], verified: isVerifiedClaims });
  const who: Who = { claims: null };
  let a: CallAnswer;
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
  };
  if (thrown === undefined) log.event(a.outcome, fields);
  else log.error(thrown.e, fields);
  return JSON.stringify(a.result);
}
