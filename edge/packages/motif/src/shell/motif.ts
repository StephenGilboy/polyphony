// The call pipeline every Motif shares (MOT-0001, KIT-0002). It reads the
// configuration, the clock and the call, and writes one log line; every
// decision is a domain function's or Counterpoint's (D-24, D-30).
//
// Order, for each call (`now` read once):
//   1. the call's shape: three strings, arguments within 64 KiB, else
//      invalid_arguments (needs no claims, reveals only the bound);
//   2. the environment (only those the Motif lists) and the configuration
//      (issuer and verifying keys), else refused;
//   3. Counterpoint verifies the claims for this Motif, else refused;
//   4. Counterpoint authorizes the Tool, else not_found for UnknownTool
//      (only ever after valid claims) or refused;
//   5. the Tool's arguments, else invalid_arguments; then the Tool runs.
// A Motif's parseArgs and runTool are called in step 5 and nowhere else.
import {
  CONTRACT_VERSION,
  type CounterpointError,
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
import { type Environments, environmentOf, parseIssuer, parseKeyConfig } from "../domain/config.ts";

const OUTCOMES: readonly Outcome[] = ["ok", "invalid_arguments", "not_found", "refused", "unavailable", "internal"];

/** What a Motif reads from its environment. The issuer and keys are deploy config (D-104), never committed. */
export interface MotifEnv {
  readonly POLYPHONY_ENVIRONMENT?: string;
  readonly CADENCE_ISSUER?: string;
  readonly CADENCE_VERIFYING_KEYS?: string;
}

/** What a Tool came to. */
export interface Ran {
  readonly result: ToolResult;
}

/** What a Motif is: its id, where it runs, its manifest, its argument check and its Tools. */
export interface MotifDefinition<A> {
  readonly motif: string;
  /** The environments it answers in, with no default: every call in any other is refused. */
  readonly environments: Environments;
  manifest(contract: string): ToolManifest;
  parseArgs(tool: string, argsJson: string): ParsedArgs<A>;
  /** Runs only for claims, a Tool and a Scope that Counterpoint accepted. */
  runTool(args: A): Ran | Promise<Ran>;
}

type Ready = { readonly ok: true; readonly manifest: ParsedManifest; readonly keys: VerifyingKeys };
type Config = Ready | { readonly ok: false; readonly reason: string; readonly mayPass: boolean };

// Built once per isolate for each env object and definition. A lasting
// problem is kept too, since configuration doesn't change within an isolate.
// One that may pass (an exception, or Counterpoint's Internal) is built again
// on the next call. By definition and not by id, so that two definitions can
// never share a manifest.
const configs = new WeakMap<object, WeakMap<object, Promise<Config>>>();

function refusedBy(where: string, error: CounterpointError): Config {
  return { ok: false, reason: `${where}:${error.type}`, mayPass: error.type === "Internal" };
}

async function buildConfig<A>(definition: MotifDefinition<A>, env: MotifEnv): Promise<Config> {
  const manifest = parseManifest(JSON.stringify(definition.manifest(CONTRACT_VERSION)));
  if (!manifest.ok) return refusedBy("manifest", manifest.error);
  const issuer = parseIssuer(env.CADENCE_ISSUER);
  if (!issuer.ok) return { ok: false, reason: `config:${issuer.problem}`, mayPass: false };
  const entries = parseKeyConfig(env.CADENCE_VERIFYING_KEYS);
  if (!entries.ok) return { ok: false, reason: `config:${entries.problem}`, mayPass: false };
  const keys = await createVerifyingKeys(issuer.value, entries.value);
  if (!keys.ok) return refusedBy("config", keys.error);
  return { ok: true, manifest: manifest.value, keys: keys.value };
}

function configFor<A>(definition: MotifDefinition<A>, env: MotifEnv): Promise<Config> {
  let kept = configs.get(env);
  if (kept === undefined) configs.set(env, (kept = new WeakMap()));
  const held = kept;
  const config = held.get(definition);
  if (config !== undefined) return config;
  const built = buildConfig(definition, env).catch((): Config => ({ ok: false, reason: "config:exception", mayPass: true }));
  held.set(definition, built);
  void built.then((c) => {
    if (!c.ok && c.mayPass && held.get(definition) === built) held.delete(definition);
  });
  return built;
}

/** The Motif's Tool manifest, as JSON text. What a binding throws reaches the caller, so a failure says nothing. */
export function manifestJson<A>(definition: MotifDefinition<A>): string {
  try {
    return JSON.stringify(definition.manifest(CONTRACT_VERSION));
  } catch {
    throw new Error("no manifest");
  }
}

type Who = { claims: VerifiedClaims | null };

async function answer<A>(definition: MotifDefinition<A>, env: MotifEnv, signed: unknown, call: ReceivedCall, now: number, who: Who): Promise<CallAnswer> {
  if (!callShapeOk(signed, call.tool, call.argsJson)) return INVALID;
  const s = signed as string;
  const t = call.tool as string;
  if (environmentOf(definition.environments, env.POLYPHONY_ENVIRONMENT) === undefined) return refusedFor("environment");
  const config = await configFor(definition, env);
  if (!config.ok) return refusedFor(config.reason);
  const verified = await verifyClaims(s, config.keys, definition.motif, now);
  if (!verified.ok) return claimsRefusal(verified.error);
  who.claims = verified.value;
  const allowed = authorizeCall(config.manifest, call, verified.value);
  if (!allowed.ok) return authorizationRefusal(allowed.error);
  const args = definition.parseArgs(t, call.argsJson as string);
  if (!args.ok) return INVALID;
  return toolAnswer((await definition.runTool(args.value)).result);
}

/**
 * Answers one call with a ToolResult as JSON text, and logs exactly one JSON
 * line through the shared logger (OPS-0004): request_id, worker,
 * environment, outcome, subject, grant_id, motif, tool, reason, kid and
 * duration_ms. Never the claims, the arguments or a key. An exception,
 * whichever of the Motif's functions it comes from, is a refusal to the
 * caller and an "error" line with only its class.
 */
export async function handleCall<A>(definition: MotifDefinition<A>, env: MotifEnv, signed: unknown, call: ReceivedCall): Promise<string> {
  const started = Date.now();
  const now = Math.floor(started / 1000);
  const who: Who = { claims: null };
  let manifest: ToolManifest | undefined;
  let a: CallAnswer;
  let text: string;
  let thrown: { readonly e: unknown } | undefined;
  try {
    manifest = definition.manifest(CONTRACT_VERSION);
    a = await answer(definition, env, signed, call, now, who);
    text = JSON.stringify(a.result);
  } catch (e) {
    a = refusedFor("exception");
    text = JSON.stringify(a.result);
    thrown = { e };
  }
  const tools = manifest?.tools.map((t) => t.name) ?? [];
  const log = logger({ worker: `motif-${definition.motif}`, environment: env.POLYPHONY_ENVIRONMENT, outcomes: OUTCOMES, names: [definition.motif, ...tools], verified: isVerifiedClaims });
  const fields = {
    claims: who.claims,
    motif: definition.motif,
    tool: manifest !== undefined && isListedTool(manifest, call.tool) ? call.tool : "unknown",
    reason: a.reason,
    kid: a.kid,
    duration_ms: Date.now() - started,
  };
  if (thrown === undefined) log.event(a.outcome, fields);
  else log.error(thrown.e, fields);
  return text;
}
