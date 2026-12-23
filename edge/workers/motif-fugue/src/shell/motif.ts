// Fugue's call pipeline: the Motif template's (MOT-0001), with an async
// Tool runner and Fugue's own configuration (FUG-0003; one shared shell is
// FU-333). It reads the configuration, the clock and the call, and writes
// one log line; every decision is a domain function's, Counterpoint's or
// fugue-core's (D-24, D-30).
//
// Order, for each call (`now` read once):
//   1. the call's shape: three strings, arguments within the Tool's bound
//      (64 KiB; 256 KiB for fugue.draft_post), else invalid_arguments
//      (needs no claims, reveals only the bound);
//   2. the environment (local, staging and production) and the
//      configuration (issuer, verifying keys, Fugue's config with the
//      Owner's SubjectId from OWNER_SUBJECT_ID, index keys and secrets),
//      else refused;
//   3. Counterpoint verifies the claims for this Motif, else refused;
//   4. Counterpoint authorizes the Tool, else not_found for UnknownTool
//      (only ever after valid claims) or refused; while readers' Responses
//      are closed (FUGUE_RESPONSES not exactly `open`, FUG-0011), a readers'
//      Tool then gets the fixed closed answer, before any sender is parsed
//      and with no Subject in the log; an Owner Tool also needs
//      the core to name the claims' Subject the configured Owner, else
//      refused (FUG-0004); a readers' Tool also needs the core to accept
//      the claims' Subject as a sender (the chat Subject waits for FU-772),
//      else refused (FUG-0005);
//   5. the Tool's arguments, else invalid_arguments; then the Tool runs.
// Nothing before step 5 reads D1 or R2 or sends to the Queue.
import {
  CONTRACT_VERSION,
  type ParsedManifest,
  type ReceivedCall,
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
import {
  type CallSender,
  type FugueConfig,
  type FugueKeys,
  type IndexVerifyingKeys,
  type SenderWire,
  callSender,
  createIndexVerifyingKeys,
  createKeys,
  isOwner,
  loadConfig,
} from "@polyphony/fugue";
import {
  type CallAnswer,
  INVALID,
  type Outcome,
  type ParsedArgs,
  authorizationRefusal,
  claimsRefusal,
  isListedTool,
  refusedFor,
  toolAnswer,
} from "../domain/call.ts";
import {
  type Served,
  environmentOf,
  parseCursorKeys,
  parseDuplicateKeySecret,
  parseFugueConfig,
  parseIssuer,
  parseKeyConfig,
  responsesOpen,
  withOwnerSubject,
} from "../domain/config.ts";
import { RESPOND_TOOLS } from "../domain/manifest.ts";
import { callShapeWithin, isOwnerTool, ownCredentialOf, ownerRefusal } from "../domain/owner.ts";
import { closedRefusal, senderRefusal } from "../domain/respond.ts";
import { type Counts, NO_COUNTS, type ToolOutcome } from "../domain/tools.ts";
import type { ToolContext } from "./reading.ts";
import { type D1Database, FugueStore, type Queue, type R2Bucket } from "./storage.ts";

const OUTCOMES: readonly Outcome[] = ["ok", "invalid_arguments", "not_found", "refused", "unavailable", "internal"];

/** What Fugue reads from its environment. Every key and secret is deploy config (D-104), never committed. */
export interface Env {
  readonly POLYPHONY_ENVIRONMENT?: string;
  readonly CADENCE_ISSUER?: string;
  readonly CADENCE_VERIFYING_KEYS?: string;
  readonly FUGUE_CONFIG?: string;
  /** The Owner's SubjectId (FUG-0011): the plain var every Motif takes it from; put into the config's owner.subject. */
  readonly OWNER_SUBJECT_ID?: string;
  /** Readers' Responses: open only when exactly `open` (FUG-0011, D-389). */
  readonly FUGUE_RESPONSES?: string;
  readonly FUGUE_INDEX_VERIFYING_KEYS?: string;
  readonly FUGUE_DUPLICATE_KEY_SECRET?: string;
  readonly FUGUE_CURSOR_KEYS?: string;
  /** The index signing key, a private JWK (FUG-0004). Drafts read only its text; publishing imports it. */
  readonly FUGUE_INDEX_SIGNING_KEY?: string;
  readonly DB: D1Database;
  readonly POSTS: R2Bucket;
  /** The moderation Queue's producer (FUG-0005): each stored Response's reference, nothing else. */
  readonly MODERATION: Queue;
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
  readonly config: FugueConfig;
  readonly fugueKeys: FugueKeys;
  readonly indexKeys: IndexVerifyingKeys;
  readonly store: FugueStore;
};
type Config = Ready | { readonly ok: false; readonly reason: string };

// Built once per isolate for each env object; a failure is kept too, since
// configuration doesn't change within an isolate. The store (and its index
// cache) belongs to the env object, never to the module.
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
  // Fugue's own: the config fugue-core checks, the index verifying keys and
  // the two secrets. Each problem is named in the log, never its value.
  const configText = parseFugueConfig(env.FUGUE_CONFIG);
  if (!configText.ok) return { ok: false, reason: `config:${configText.problem}` };
  const owned = withOwnerSubject(configText.value, env.OWNER_SUBJECT_ID);
  if (!owned.ok) return { ok: false, reason: `config:${owned.problem}` };
  const config = loadConfig(owned.value);
  if (!config.ok) return { ok: false, reason: `config:fugue-config:${config.error.type}` };
  const indexEntries = parseKeyConfig(env.FUGUE_INDEX_VERIFYING_KEYS);
  if (!indexEntries.ok) return { ok: false, reason: `config:index-keys:${indexEntries.problem}` };
  const indexKeys = await createIndexVerifyingKeys(indexEntries.value);
  if (!indexKeys.ok) return { ok: false, reason: `config:index-keys:${indexKeys.error.type}` };
  const duplicate = parseDuplicateKeySecret(env.FUGUE_DUPLICATE_KEY_SECRET);
  if (!duplicate.ok) return { ok: false, reason: `config:${duplicate.problem}` };
  const cursorKeys = parseCursorKeys(env.FUGUE_CURSOR_KEYS);
  if (!cursorKeys.ok) return { ok: false, reason: `config:${cursorKeys.problem}` };
  const fugueKeys = createKeys(duplicate.value, { current: cursorKeys.value.current, accepted: [...cursorKeys.value.accepted] });
  if (!fugueKeys.ok) return { ok: false, reason: `config:fugue-keys:${fugueKeys.error.type}` };
  return {
    ok: true,
    manifest: manifest.value,
    keys: keys.value,
    config: config.value,
    fugueKeys: fugueKeys.value,
    indexKeys: indexKeys.value,
    store: new FugueStore(env.DB, env.POSTS),
  };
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
type Answered = { answer: CallAnswer; counts: Counts };

async function answer<A>(domain: MotifDomain<A>, env: Env, signed: unknown, call: ReceivedCall, now: number, who: Who): Promise<Answered> {
  const plain = (answer: CallAnswer): Answered => ({ answer, counts: NO_COUNTS });
  if (!callShapeWithin(signed, call.tool, call.argsJson)) return plain(INVALID);
  const s = signed as string;
  const t = call.tool as string;
  const environment: Served | undefined = environmentOf(env.POLYPHONY_ENVIRONMENT);
  if (environment === undefined) return plain(refusedFor("environment"));
  const config = await configFor(domain, env);
  if (!config.ok) return plain(refusedFor(config.reason));
  const verified = await verifyClaims(s, config.keys, domain.motif, now);
  if (!verified.ok) return plain(claimsRefusal(verified.error));
  const allowed = authorizeCall(config.manifest, call, verified.value);
  // Closed is decided before the claims are kept for the log line, so it can't carry the Subject.
  if (allowed.ok && RESPOND_TOOLS.includes(t) && !responsesOpen(env.FUGUE_RESPONSES)) return plain(closedRefusal());
  who.claims = verified.value;
  if (!allowed.ok) return plain(authorizationRefusal(allowed.error));
  if (isOwnerTool(t)) {
    const refused = ownerRefusal(isOwner(verified.value.claims.subject, config.config));
    if (refused !== null) return plain(refused);
  }
  let sender: { wire: SenderWire; called: CallSender } | undefined;
  if (RESPOND_TOOLS.includes(t)) {
    // The sender comes from the verified claims only, never an argument.
    const wire: SenderWire = { subject: verified.value.claims.subject };
    const called = callSender(wire, config.config);
    if (!called.ok) return plain(senderRefusal(called.error));
    sender = { wire, called: called.value };
  }
  const args = domain.parseArgs(t, call.argsJson as string);
  if (!args.ok) return plain(INVALID);
  const ctx: ToolContext = {
    now,
    environment,
    config: config.config,
    keys: config.fugueKeys,
    indexKeys: config.indexKeys,
    store: config.store,
    ownCredential: isOwnerTool(t) ? ownCredentialOf(env.FUGUE_INDEX_SIGNING_KEY) : "",
    signingKeyText: isOwnerTool(t) ? env.FUGUE_INDEX_SIGNING_KEY : undefined,
    sender,
    queue: env.MODERATION,
  };
  const ran = await domain.runTool(args.value, ctx);
  return { answer: { ...toolAnswer(ran.result), reason: ran.reason }, counts: ran.counts };
}

/**
 * Answers one call with a ToolResult as JSON text, and logs exactly one JSON
 * line through the shared logger (OPS-0004): request_id, worker,
 * environment, outcome, subject, grant_id, motif, tool, reason, kid,
 * duration_ms and counts. Never the claims, the arguments, a cursor, a slug,
 * Post text or a key. An exception is a refusal to the caller and an
 * "error" line with only its class.
 */
export async function handleCall<A>(domain: MotifDomain<A>, env: Env, signed: unknown, call: ReceivedCall): Promise<string> {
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
    a = { answer: refusedFor("exception"), counts: NO_COUNTS };
    thrown = { e };
  }
  const fields = {
    claims: who.claims,
    motif: domain.motif,
    tool: isListedTool(manifest, call.tool) ? call.tool : "unknown",
    reason: a.answer.reason,
    kid: a.answer.kid,
    duration_ms: Date.now() - started,
    counts: a.counts,
  };
  if (thrown === undefined) log.event(a.answer.outcome, fields);
  else log.error(thrown.e, fields);
  return JSON.stringify(a.answer.result);
}
