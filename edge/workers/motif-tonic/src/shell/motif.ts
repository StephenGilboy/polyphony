// Tonic's call pipeline (TON-0002): the Motif template's (MOT-0001), as
// Fugue takes it (an async runner and its own configuration, FUG-0003), with
// Tonic's configuration and its ProfileStore. One shared shell is FU-404. It
// reads the configuration, the clock and the call, and writes one log line;
// every decision is a domain function's, Counterpoint's or @polyphony/tonic's
// (D-24, D-30).
//
// Order, for each call (`now` read once):
//   1. the call's shape: three strings, arguments within the bound, else
//      invalid_arguments (needs no claims, reveals only the bound);
//   2. the environment (local, staging and production) and the
//      configuration (issuer, claims keys, frame and publish keys), else
//      refused;
//   3. Counterpoint verifies the claims for `tonic`, else refused;
//   4. Counterpoint authorizes the Tool, else not_found for UnknownTool
//      (only ever after valid claims) or refused;
//   5. the Tool's arguments, else invalid_arguments;
//   6. the current signed Profile version, else Unavailable; then the answer.
//      The Owner's Tools (tonic:write, TON-0007) go to shell/owner.ts instead.
// Nothing before step 6 reads or writes KV. A call's arguments are bound to
// 4 KiB, or 260 KiB for tonic.draft_profile (a whole Profile document).
import {
  CONTRACT_VERSION,
  type ParsedManifest,
  type ReceivedCall,
  type VerifiedClaims,
  type VerifyingKeys,
  authorizeCall,
  createVerifyingKeys,
  isVerifiedClaims,
  parseManifest,
  verifyClaims,
} from "@polyphony/counterpoint";
import { logger } from "@polyphony/logging";
import { MOTIF, type ProfileVersion, type TonicFrame, isOwnerTool, parseArgs, parseOwnerArgs, answer as tonicAnswer, tonicManifest } from "@polyphony/tonic";
import {
  type CallAnswer,
  INVALID,
  type Outcome,
  argsObject,
  authorizationRefusal,
  callShapeOk,
  claimsRefusal,
  isListedTool,
  maxArgsBytes,
  refusedFor,
  toolAnswer,
  unavailableFor,
} from "../domain/call.ts";
import { type Served, environmentOf, parseIssuer, parseKeyConfig, parseTonicFrame } from "../domain/config.ts";
import { type OwnerKv, ownerAnswer } from "./owner.ts";
import { ProfileStore, type StoreHooks } from "./profile-store.ts";

const OUTCOMES: readonly Outcome[] = ["ok", "invalid_arguments", "not_found", "refused", "unavailable", "internal"];

/** What Tonic reads from its environment. Every key and the frame are deploy config (D-104), never committed. */
export interface Env {
  readonly POLYPHONY_ENVIRONMENT?: string;
  readonly CADENCE_ISSUER?: string;
  readonly CADENCE_VERIFYING_KEYS?: string;
  /** Tonic's own pair, tonic-profile (D-351): the public set, a generated secret. */
  readonly PUBLISH_VERIFYING_KEYS?: string;
  /** The pair's private key, a generated secret: signs in the publishing Tools (TON-0007 PR 3); no draft may contain it. */
  readonly TONIC_SIGNING_KEY?: string;
  readonly TONIC_FRAME?: string;
  /** Read by every Tool; written only by the Owner's Tools (shell/owner.ts). */
  readonly PROFILE: OwnerKv;
}

type Ready = {
  readonly ok: true;
  readonly manifest: ParsedManifest;
  readonly keys: VerifyingKeys;
  readonly frame: TonicFrame;
  readonly store: ProfileStore;
};
type Config = Ready | { readonly ok: false; readonly reason: string; readonly transient: boolean };

// Built once per isolate for each env object; a deterministic failure is
// kept too, since configuration doesn't change within an isolate. A
// transient one (an exception, or Counterpoint's Internal) is built again on
// the next call (MOT-0001's review note 3). The store, its publish keys and
// its cache belong to the env object, never to the module.
const configs = new WeakMap<object, Promise<Config>>();

function manifestText(): string {
  return JSON.stringify(tonicManifest(CONTRACT_VERSION));
}

async function buildConfig(env: Env, environment: Served, hooks: StoreHooks): Promise<Config> {
  const manifest = parseManifest(manifestText());
  if (!manifest.ok) return { ok: false, reason: `manifest:${manifest.error.type}`, transient: manifest.error.type === "Internal" };
  const issuer = parseIssuer(env.CADENCE_ISSUER);
  if (!issuer.ok) return { ok: false, reason: `config:${issuer.problem}`, transient: false };
  const entries = parseKeyConfig(env.CADENCE_VERIFYING_KEYS);
  if (!entries.ok) return { ok: false, reason: `config:${entries.problem}`, transient: false };
  const keys = await createVerifyingKeys(issuer.value, entries.value);
  if (!keys.ok) return { ok: false, reason: `config:${keys.error.type}`, transient: keys.error.type === "Internal" };
  const frame = parseTonicFrame(env.TONIC_FRAME);
  if (!frame.ok) return { ok: false, reason: `config:${frame.problem}`, transient: false };
  const publish = parseKeyConfig(env.PUBLISH_VERIFYING_KEYS);
  if (!publish.ok) return { ok: false, reason: `config:publish-keys:${publish.problem}`, transient: false };
  const store = await ProfileStore.create(env.PROFILE, environment, publish.value, hooks);
  if (!store.ok) return { ok: false, reason: store.reason, transient: store.transient };
  return { ok: true, manifest: manifest.value, keys: keys.value, frame: frame.value, store: store.store };
}

function configFor(env: Env, environment: Served, hooks: StoreHooks): Promise<Config> {
  let config = configs.get(env);
  if (config === undefined) {
    const built = buildConfig(env, environment, hooks).catch((): Config => ({ ok: false, reason: "config:exception", transient: true }));
    configs.set(env, built);
    void built.then((c) => {
      if (!c.ok && c.transient && configs.get(env) === built) configs.delete(env);
    });
    config = built;
  }
  return config;
}

/** Tonic's Tool manifest, as JSON text: the one TON-0001's domain builds. */
export function manifestJson(): string {
  return manifestText();
}

/** Tonic's own key material a draft must never contain: the signing key's private part, when it reads as a JWK. */
function credentialsOf(env: Env): string[] {
  try {
    const d = (JSON.parse(env.TONIC_SIGNING_KEY ?? "null") as { d?: unknown } | null)?.d;
    return typeof d === "string" ? [d] : [];
  } catch {
    return [];
  }
}

type Who = { claims: VerifiedClaims | null; profile_version: ProfileVersion | null };

async function answer(env: Env, hooks: StoreHooks, signed: unknown, call: ReceivedCall, now: number, who: Who): Promise<CallAnswer> {
  if (!callShapeOk(signed, call.tool, call.argsJson)) return INVALID;
  const s = signed as string;
  const t = call.tool as string;
  const environment = environmentOf(env.POLYPHONY_ENVIRONMENT);
  if (environment === undefined) return refusedFor("environment");
  const config = await configFor(env, environment, hooks);
  if (!config.ok) return refusedFor(config.reason);
  const verified = await verifyClaims(s, config.keys, MOTIF, now);
  if (!verified.ok) return claimsRefusal(verified.error);
  who.claims = verified.value;
  const allowed = authorizeCall(config.manifest, call, verified.value);
  if (!allowed.ok) return authorizationRefusal(allowed.error);
  const obj = argsObject(call.argsJson as string, maxArgsBytes(t));
  if (isOwnerTool(t)) {
    // Only reached with tonic:write granted (step 4): the Owner's Tools.
    const owner = obj === undefined ? undefined : parseOwnerArgs(t, obj);
    if (owner === undefined || !owner.ok) return INVALID;
    const ctx = { kv: env.PROFILE, store: config.store, credentials: credentialsOf(env), signingKey: env.TONIC_SIGNING_KEY, now: new Date().toISOString() };
    return ownerAnswer(hooks.deadlineMs === undefined ? ctx : { ...ctx, deadlineMs: hooks.deadlineMs }, owner.value, who);
  }
  const args = obj === undefined ? undefined : parseArgs(t, obj);
  if (args === undefined || !args.ok) return INVALID;
  const current = await config.store.current();
  if (!current.ok) {
    who.profile_version = current.version;
    return unavailableFor(current.reason, current.kid);
  }
  who.profile_version = current.version;
  // The store's index for this version (TON-0004), built once per version.
  return toolAnswer(tonicAnswer(args.value, current.document, current.version, config.frame, current.index));
}

/**
 * Answers one call with a ToolResult as JSON text, and logs exactly one JSON
 * line through the shared logger (OPS-0004): request_id, worker,
 * environment, outcome, subject, grant_id, motif, tool, profile_version,
 * reason, kid and duration_ms. Never the claims, the arguments, the pointer
 * or document text, a KV key name, a parser's sample or a key. A reason may
 * hold a parser's path into the signed Profile. An exception is a refusal
 * to the caller and an "error" line with only its class.
 */
export async function handleCall(env: Env, signed: unknown, call: ReceivedCall, hooks: StoreHooks = {}): Promise<string> {
  const started = Date.now();
  const now = Math.floor(started / 1000);
  const manifest = tonicManifest(CONTRACT_VERSION);
  const log = logger<Outcome, ProfileVersion>({ worker: "motif-tonic", environment: env.POLYPHONY_ENVIRONMENT, outcomes: OUTCOMES, names: [MOTIF, ...manifest.tools.map((t) => t.name)], paths: true, verified: isVerifiedClaims });
  const who: Who = { claims: null, profile_version: null };
  let a: CallAnswer;
  let thrown: { readonly e: unknown } | undefined;
  try {
    a = await answer(env, hooks, signed, call, now, who);
  } catch (e) {
    a = refusedFor("exception");
    thrown = { e };
  }
  const fields = {
    claims: who.claims,
    motif: MOTIF,
    tool: isListedTool(manifest, call.tool) ? call.tool : "unknown",
    profile_version: who.profile_version,
    reason: a.reason,
    kid: a.kid,
    duration_ms: Date.now() - started,
  };
  if (thrown === undefined) log.event(a.outcome, fields);
  else log.error(thrown.e, fields);
  return JSON.stringify(a.result);
}
