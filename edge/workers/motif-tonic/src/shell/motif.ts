// Tonic's call pipeline (TON-0002): the Motif template's (MOT-0001), as
// Fugue takes it (an async runner and its own configuration, FUG-0003), with
// Tonic's configuration and its ProfileStore. One shared shell is FU-404. It
// reads the configuration, the clock and the call, and writes one log line;
// every decision is a domain function's, Counterpoint's or @polyphony/tonic's
// (D-24, D-30).
//
// Order, for each call (`now` read once):
//   1. the call's shape: three strings, arguments within 4 KiB, else
//      invalid_arguments (needs no claims, reveals only the bound);
//   2. the environment (local, staging and production) and the
//      configuration (issuer, claims keys, frame and publish keys), else
//      refused;
//   3. Counterpoint verifies the claims for `tonic`, else refused;
//   4. Counterpoint authorizes the Tool, else not_found for UnknownTool
//      (only ever after valid claims) or refused;
//   5. the Tool's arguments, else invalid_arguments;
//   6. the current signed Profile version, else Unavailable; then the answer.
// Nothing before step 6 reads KV.
import {
  CONTRACT_VERSION,
  type ParsedManifest,
  type VerifyingKeys,
  authorizeCall,
  createVerifyingKeys,
  parseManifest,
  verifyClaims,
} from "@polyphony/counterpoint";
import { MOTIF, type TonicFrame, answer as tonicAnswer, parseArgs, tonicManifest } from "@polyphony/tonic";
import {
  type CallAnswer,
  INVALID,
  argsObject,
  authorizationRefusal,
  callShapeOk,
  claimsRefusal,
  isListedTool,
  refusedFor,
  toolAnswer,
  unavailableFor,
} from "../domain/call.ts";
import { type Served, environmentOf, parseIssuer, parseKeyConfig, parseTonicFrame } from "../domain/config.ts";
import { type ProfileKv, ProfileStore, type StoreHooks } from "./profile-store.ts";

/** What Tonic reads from its environment. Every key and the frame are deploy config (D-104), never committed. */
export interface Env {
  readonly POLYPHONY_ENVIRONMENT?: string;
  readonly CADENCE_ISSUER?: string;
  readonly CADENCE_VERIFYING_KEYS?: string;
  readonly PUBLISH_VERIFYING_KEYS?: string;
  readonly TONIC_FRAME?: string;
  readonly PROFILE: ProfileKv;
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

type Who = { request_id: string | null; subject: string | null; grant_id: string | null; profile_version: string | null };

async function answer(env: Env, hooks: StoreHooks, signed: unknown, tool: unknown, argsJson: unknown, now: number, who: Who): Promise<CallAnswer> {
  if (!callShapeOk(signed, tool, argsJson)) return INVALID;
  const s = signed as string;
  const t = tool as string;
  const environment = environmentOf(env.POLYPHONY_ENVIRONMENT);
  if (environment === undefined) return refusedFor("environment");
  const config = await configFor(env, environment, hooks);
  if (!config.ok) return refusedFor(config.reason);
  const verified = await verifyClaims(s, config.keys, MOTIF, now);
  if (!verified.ok) return claimsRefusal(verified.error);
  who.request_id = verified.value.claims.request;
  who.subject = verified.value.claims.subject;
  who.grant_id = verified.value.claims.grant;
  const allowed = authorizeCall(config.manifest, t, verified.value);
  if (!allowed.ok) return authorizationRefusal(allowed.error);
  const obj = argsObject(argsJson as string);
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
 * line: request_id, subject, grant_id, motif, tool, profile_version,
 * outcome, reason, kid and duration_ms. Never the claims, the arguments, the
 * pointer or document text, a KV key name, a parser's sample or a key.
 */
export async function handleCall(env: Env, signed: unknown, tool: unknown, argsJson: unknown, hooks: StoreHooks = {}): Promise<string> {
  const started = Date.now();
  const now = Math.floor(started / 1000);
  const who: Who = { request_id: null, subject: null, grant_id: null, profile_version: null };
  let a: CallAnswer;
  try {
    a = await answer(env, hooks, signed, tool, argsJson, now, who);
  } catch {
    a = refusedFor("exception");
  }
  console.log(
    JSON.stringify({
      request_id: who.request_id,
      subject: who.subject,
      grant_id: who.grant_id,
      motif: MOTIF,
      tool: isListedTool(tonicManifest(CONTRACT_VERSION), tool) ? tool : null,
      profile_version: who.profile_version,
      outcome: a.outcome,
      reason: a.reason,
      kid: a.kid,
      duration_ms: Date.now() - started,
    }),
  );
  return JSON.stringify(a.result);
}
