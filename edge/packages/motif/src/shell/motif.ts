// The call pipeline every Motif shares (MOT-0001, KIT-0002). It reads the
// configuration, the clock and the call, and writes one log line; every
// decision is a domain function's or Counterpoint's (D-24, D-30).
//
// Order, for each call (`now` read once):
//   1. the call's shape: three strings, arguments within the Tool's bound,
//      and for a Motif that asks forms its three optional texts, else
//      invalid_arguments (needs no claims, reveals only the bounds);
//   2. the environment (only those the Motif lists) and the configuration
//      (issuer and verifying keys, then the Motif's own), else refused;
//   3. Counterpoint verifies the claims for this Motif, else refused;
//   4. Counterpoint authorizes the Tool, else not_found for UnknownTool
//      (only ever after valid claims) or refused;
//   5. the Motif's own refusals;
//   6. the Tool's arguments, else invalid_arguments; then the Tool runs.
// A Motif's admit, parseArgs and runTool are called in steps 5 and 6 and
// nowhere else. Its configure runs in step 2 and is given nothing of the call.
import {
  type AnyToolResult,
  CONTRACT_VERSION,
  type CounterpointError,
  type LoggableKid,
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
import { type Fields, logger } from "@polyphony/logging";
import {
  type ArgBytes,
  type CallAnswer,
  INVALID,
  type Outcome,
  type ParsedArgs,
  REFUSAL,
  callShapeOk,
  authorizationRefusal,
  claimsRefusal,
  isListedTool,
  listedTools,
  maxArgsBytes,
  refusedFor,
  toolAnswer,
} from "../domain/call.ts";
import { type Environments, type Served, environmentOf, parseIssuer, parseKeyConfig } from "../domain/config.ts";
import { type CallInput, NO_INPUT, callInput } from "../domain/input.ts";

const OUTCOMES: readonly Outcome[] = ["ok", "invalid_arguments", "not_found", "refused", "unavailable", "internal"];

/** What a Motif reads from its environment. The issuer and keys are deploy config (D-104), never committed. */
export interface MotifEnv {
  readonly POLYPHONY_ENVIRONMENT?: string;
  readonly CADENCE_ISSUER?: string;
  readonly CADENCE_VERIFYING_KEYS?: string;
}

// Where each stands in the line: before the reason, or after everything else.
const FIRST_FIELDS = ["profile_version"] as const;
const LAST_FIELDS = ["count", "counts"] as const;
const OWN_FIELDS = [...FIRST_FIELDS, ...LAST_FIELDS] as const;

/** The log fields that are a Motif's own to set. */
export type OwnFields<V extends string = never> = Pick<Fields<V>, (typeof OWN_FIELDS)[number]>;

/** Who is calling, from claims that Counterpoint verified. */
export interface Caller {
  readonly subject: string;
  readonly grant: string;
  readonly request: string;
}

/**
 * What the Motif's functions may use once the call is authorized. `env` is
 * for the definition: give each Tool only the part of it that it needs.
 */
export interface Context<E, S, V extends string = never> {
  /** Seconds, read once for each call. */
  readonly now: number;
  readonly env: E;
  readonly environment: Served;
  readonly caller: Caller;
  /** The call's `_meta`, requestState and inputResponses, just as they came: trust none of them. All null unless the Motif has `forms`. */
  readonly input: CallInput;
  /** What `configure` built. */
  readonly state: S;
  /** Sets the Motif's own log fields. They stay set if the Tool then throws. */
  note(fields: OwnFields<V>): void;
}

/** The Motif's own state, or what is wrong, by name only. Whoever finds the fault says whether it may pass: such a one is tried again on the next call. */
export type Configured<S> = { readonly ok: true; readonly state: S } | { readonly ok: false; readonly problem: string; readonly mayPass: boolean };

/** What a Tool may use: that, and the value `admit` gave with its yes, if any. */
export interface ToolContext<E, S, V extends string = never, W = undefined> extends Context<E, S, V> {
  readonly admitted: W | undefined;
}

/**
 * Whether the Motif itself takes the call. A yes may carry a value for the
 * Tool. A refusal says what the caller gets and, for the log only, what it
 * came to and why; with `unnamed`, its line doesn't say who called.
 */
export type Admitted<O extends string = never, W = undefined> =
  | { readonly ok: true; readonly value?: W }
  | { readonly ok: false; readonly result: ToolResult; readonly outcome: Outcome | O; readonly reason: string | null; readonly unnamed?: boolean };

/** What a Tool came to. All but `result` is for the log only. */
export interface Ran<O extends string = never> {
  readonly result: AnyToolResult;
  readonly reason?: string | null;
  readonly kid?: LoggableKid | null;
  /** One of the Motif's own outcomes. It wins over the one `result` gives. */
  readonly outcome?: O;
  /** What is left to do once the caller has its answer. If it fails, that is one more line, with the outcome `failed`. */
  readonly later?: { work(): Promise<unknown>; readonly failed: O } | undefined;
}

/** A Tool that refuses the call as the pipeline would: the one fixed refusal, and its reason for the log only. */
export interface Refused {
  readonly refused: string;
}

/**
 * What a Motif is: its id, where it runs, its manifest, its argument check
 * and its Tools. The rest is for a Motif that needs it. A: a Tool's
 * arguments. E: its environment. S: what `configure` builds (a Motif that
 * names one has a `configure`). O: its own log outcomes. V: its version brand
 * (Tonic's `profile_version`). W: what its `admit` gives a Tool.
 */
export interface MotifDefinition<A, E extends MotifEnv = MotifEnv, S = undefined, O extends string = never, V extends string = never, W = undefined> {
  readonly motif: string;
  /** The environments it answers in, with no default: every call in any other is refused. */
  readonly environments: Environments;
  manifest(contract: string): ToolManifest;
  /** The largest arguments its Tools take. Left out, 64 KiB. */
  readonly argBytes?: ArgBytes;
  /** Whether its Tools ask forms (CTR-0010): the call's three optional texts are checked with its shape, and given to the Tool. */
  readonly forms?: boolean;
  /** Builds its own state from its environment. It never sees a call. */
  configure?(env: E, environment: Served): Configured<S> | Promise<Configured<S>>;
  /** Its own refusals. Runs only for claims, a Tool and a Scope that Counterpoint accepted. */
  admit?(tool: string, ctx: Context<E, S, V>): Admitted<O, W> | Promise<Admitted<O, W>>;
  parseArgs(tool: string, argsJson: string): ParsedArgs<A>;
  /** Runs only for a call that everything above accepted. */
  runTool(args: A, ctx: ToolContext<E, S, V, W>): Ran<O> | Refused | Promise<Ran<O> | Refused>;
  /** Log outcomes of its own. One that isn't listed here is logged as `invalid`. */
  readonly outcomes?: readonly O[];
  /** Whether a reason may hold a parser's path into signed configuration. */
  readonly paths?: boolean;
  /** Own log fields that are on every line, with their first values. Any other is there only when `note` sets it. */
  readonly fields?: OwnFields<V>;
}

type Ready<S> = { readonly ok: true; readonly manifest: ParsedManifest; readonly keys: VerifyingKeys; readonly state: S };
type Config<S> = Ready<S> | { readonly ok: false; readonly reason: string; readonly mayPass: boolean };

// Built once per isolate for each env object and definition. A lasting
// problem is kept too, since configuration doesn't change within an isolate.
// One that may pass (an exception, Counterpoint's Internal, or one the
// Motif's configure marks) is built again on the next call. By definition and
// not by id, so that two definitions can never share a manifest.
const configs = new WeakMap<object, WeakMap<object, Promise<Config<unknown>>>>();

function refusedBy(where: string, error: CounterpointError): Config<never> {
  return { ok: false, reason: `${where}:${error.type}`, mayPass: error.type === "Internal" };
}

async function buildConfig<A, E extends MotifEnv, S, O extends string, V extends string, W>(definition: MotifDefinition<A, E, S, O, V, W>, env: E, environment: Served): Promise<Config<S>> {
  const manifest = parseManifest(JSON.stringify(definition.manifest(CONTRACT_VERSION)));
  if (!manifest.ok) return refusedBy("manifest", manifest.error);
  const issuer = parseIssuer(env.CADENCE_ISSUER);
  if (!issuer.ok) return { ok: false, reason: `config:${issuer.problem}`, mayPass: false };
  const entries = parseKeyConfig(env.CADENCE_VERIFYING_KEYS);
  if (!entries.ok) return { ok: false, reason: `config:${entries.problem}`, mayPass: false };
  const keys = await createVerifyingKeys(issuer.value, entries.value);
  if (!keys.ok) return refusedBy("config", keys.error);
  const own: Configured<S> = definition.configure === undefined ? { ok: true, state: undefined as S } : await definition.configure(env, environment);
  if (!own.ok) return { ok: false, reason: `config:${own.problem}`, mayPass: own.mayPass };
  return { ok: true, manifest: manifest.value, keys: keys.value, state: own.state };
}

function configFor<A, E extends MotifEnv, S, O extends string, V extends string, W>(definition: MotifDefinition<A, E, S, O, V, W>, env: E, environment: Served): Promise<Config<S>> {
  let kept = configs.get(env);
  if (kept === undefined) configs.set(env, (kept = new WeakMap()));
  const held = kept;
  const config = held.get(definition);
  if (config !== undefined) return config as Promise<Config<S>>;
  const built = buildConfig(definition, env, environment).catch((): Config<S> => ({ ok: false, reason: "config:exception", mayPass: true }));
  held.set(definition, built);
  void built.then((c) => {
    if (!c.ok && c.mayPass && held.get(definition) === built) held.delete(definition);
  });
  return built;
}

/** The Motif's Tool manifest, as JSON text. What a binding throws reaches the caller, so a failure says nothing. */
export function manifestJson<A, E extends MotifEnv, S, O extends string, V extends string, W>(definition: MotifDefinition<A, E, S, O, V, W>): string {
  try {
    return JSON.stringify(definition.manifest(CONTRACT_VERSION));
  } catch {
    throw new Error("no manifest");
  }
}

/** What a call leaves for its log line, whatever happens to it. */
type Line = { claims: VerifiedClaims | null; own: Record<string, unknown> };
type Answer<O extends string> = Omit<CallAnswer<AnyToolResult>, "outcome"> & { readonly outcome: Outcome | O; readonly later?: Ran<O>["later"] };

async function answer<A, E extends MotifEnv, S, O extends string, V extends string, W>(definition: MotifDefinition<A, E, S, O, V, W>, env: E, signed: unknown, call: ReceivedCall, now: number, line: Line): Promise<Answer<O>> {
  if (!callShapeOk(signed, call.tool, call.argsJson, maxArgsBytes(definition.argBytes, call.tool))) return INVALID;
  const input = definition.forms === true ? callInput(call.metaJson, call.requestState, call.inputResponsesJson) : NO_INPUT;
  if (input === undefined) return INVALID;
  const s = signed as string;
  const t = call.tool as string;
  const environment = environmentOf(definition.environments, env.POLYPHONY_ENVIRONMENT);
  if (environment === undefined) return refusedFor("environment");
  const config = await configFor(definition, env, environment);
  if (!config.ok) return refusedFor(config.reason);
  const verified = await verifyClaims(s, config.keys, definition.motif, now);
  if (!verified.ok) return claimsRefusal(verified.error);
  line.claims = verified.value;
  const allowed = authorizeCall(config.manifest, call, verified.value);
  if (!allowed.ok) return authorizationRefusal(allowed.error);
  const { subject, grant, request } = verified.value.claims;
  const ctx: Context<E, S, V> = {
    now,
    env,
    environment,
    caller: { subject, grant, request },
    input,
    state: config.state,
    // Only the fields that are a Motif's own, whatever it passes.
    note: (fields) => {
      for (const k of OWN_FIELDS) if (fields[k] !== undefined) line.own[k] = fields[k];
    },
  };
  // An admit that answers nothing throws here, so it refuses too.
  const admitted: Admitted<O, W> = definition.admit === undefined ? { ok: true } : await definition.admit(t, ctx);
  if (!admitted.ok) {
    if (admitted.unnamed === true) line.claims = null;
    // One that forgets its result refuses as the pipeline does.
    return { result: admitted.result ?? REFUSAL, outcome: admitted.outcome, reason: admitted.reason, kid: null };
  }
  const args = definition.parseArgs(t, call.argsJson as string);
  if (!args.ok) return INVALID;
  const ran = await definition.runTool(args.value, { ...ctx, admitted: admitted.value });
  if ("refused" in ran) return refusedFor(ran.refused);
  const a = toolAnswer(ran.result);
  const { later } = ran;
  return { result: a.result, outcome: ran.outcome ?? a.outcome, reason: ran.reason ?? null, kid: ran.kid ?? null, later: later === undefined ? undefined : { work: () => later.work(), failed: later.failed } };
}

/**
 * Answers one call with a ToolResult as JSON text, and logs exactly one JSON
 * line through the shared logger (OPS-0004): request_id, worker,
 * environment, outcome, subject, grant_id, motif, tool, reason, kid,
 * duration_ms and the Motif's own fields. Never the claims, the arguments or
 * a key, nor a form, its answers or its requestState. An exception, whichever of the Motif's functions it comes from, is a
 * refusal to the caller and an "error" line with only its class: none of
 * its functions runs, and nothing it answered is read, outside a `try`.
 *
 * What a Tool leaves for later goes to `waitUntil`, so the answer doesn't
 * wait for it (without one it does); if it fails, that is one more line.
 */
export async function handleCall<A, E extends MotifEnv, S, O extends string, V extends string, W>(definition: MotifDefinition<A, E, S, O, V, W>, env: E, signed: unknown, call: ReceivedCall, waitUntil?: (work: Promise<unknown>) => void): Promise<string> {
  const started = Date.now();
  const now = Math.floor(started / 1000);
  const line: Line = { claims: null, own: {} };
  let names: readonly string[] = [];
  let tool = "unknown";
  let a: Answer<O>;
  let text: string;
  let thrown: { readonly e: unknown } | undefined;
  try {
    line.own = { ...definition.fields };
    const manifest = definition.manifest(CONTRACT_VERSION);
    names = listedTools(manifest);
    if (isListedTool(manifest, call.tool)) tool = call.tool;
    a = await answer(definition, env, signed, call, now, line);
    text = JSON.stringify(a.result);
  } catch (e) {
    a = refusedFor("exception");
    text = JSON.stringify(a.result);
    thrown = { e };
  }
  const log = logger<Outcome | O, V>({
    worker: `motif-${definition.motif}`,
    environment: env.POLYPHONY_ENVIRONMENT,
    outcomes: Array.isArray(definition.outcomes) ? [...OUTCOMES, ...definition.outcomes] : OUTCOMES,
    names: [definition.motif, ...names],
    paths: definition.paths === true,
    verified: isVerifiedClaims,
  });
  const own = (names: readonly string[]) => Object.fromEntries(names.filter((k) => Object.hasOwn(line.own, k)).map((k) => [k, line.own[k]]));
  const who = { claims: line.claims, motif: definition.motif, tool };
  const what = { reason: a.reason, kid: a.kid, duration_ms: Date.now() - started };
  const fields: Fields<V> = {
    ...who,
    ...own(FIRST_FIELDS),
    ...what,
    ...own(LAST_FIELDS),
  };
  try {
    if (thrown === undefined) log.event(a.outcome, fields);
    else log.error(thrown.e, fields);
  } catch {
    // What the Motif threw or noted throws again when it is read: the line goes without it.
    log.error(undefined, { ...who, ...what });
  }
  const { later } = a;
  if (later !== undefined) {
    const work = (async () => {
      try {
        await later.work();
      } catch {
        log.event(later.failed, who);
      }
    })();
    if (waitUntil === undefined) await work;
    else waitUntil(work);
  }
  return text;
}
