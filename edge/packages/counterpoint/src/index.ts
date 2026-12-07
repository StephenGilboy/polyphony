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
import type { CallContext } from "./generated/call_context.ts";
import type { ChatCallContext } from "./generated/chat_call_context.ts";
import type { ScopeClaims } from "./generated/scope_claims.ts";
import type { ScopeRequest } from "./generated/scope_request.ts";
import type { ScopeSet } from "./generated/scope_set.ts";
import type { ToolManifest, ToolSpec } from "./generated/tool_manifest.ts";
import { type CounterpointError, Live, MALFORMED, type Result, Runtime, deepFreeze, fail } from "./runtime.ts";

export type { CallContext } from "./generated/call_context.ts";
export type { ChatCallContext } from "./generated/chat_call_context.ts";
export type { ScopeRequest } from "./generated/scope_request.ts";
export type { ScopeClaims } from "./generated/scope_claims.ts";
export type { Scope, ScopeSet } from "./generated/scope_set.ts";
export type { ToolManifest, ToolSpec } from "./generated/tool_manifest.ts";
export type { ToolName } from "./generated/tool_name.ts";
export type { ToolResult } from "./generated/tool_result.ts";
export type { CounterpointError, Result } from "./runtime.ts";

raw.initSync({ module: wasmModule });
const rt = new Runtime(raw);

/** The Contract version this build of Counterpoint speaks. */
export const CONTRACT_VERSION: string = rt.limits.contract_version;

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

// --------------------------------------------------------- call rules

/** The Motif id a binding name stands for (`MOTIF_ECHO` is `echo`). */
export function motifForBinding(name: string): Result<string> {
  const problem = rt.check(name);
  return problem ? fail(problem) : rt.call(() => raw.motif_for_binding(name));
}

/** Whether last-used is due again (at most once a minute, D-09). */
export function lastUsedDue(lastWritten: number | undefined, now: number): Result<boolean> {
  if ((lastWritten !== undefined && !isTime(lastWritten)) || !isTime(now)) return fail(MALFORMED);
  return rt.call(() => raw.last_used_due(lastWritten, now));
}

/** Bound Motifs at the Gateway: one accepted manifest per Motif binding. */
export class BoundMotifs {
  readonly #accepted: [string, string][] = [];
  readonly #live: Live<raw.Bound>;

  /** This instance's handle, or undefined for a receiver the constructor didn't make. */
  static #of(o: unknown): Live<raw.Bound> | undefined {
    return o !== null && typeof o === "object" && #live in o ? (o as BoundMotifs).#live : undefined;
  }

  constructor() {
    this.#live = rt.live(() => {
      const bound = new raw.Bound();
      for (const [binding, manifest] of this.#accepted) bound.accept_manifest(binding, manifest);
      return bound;
    });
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

  /** The Motif and spec a Tool name routes to. */
  route(toolName: string): Result<{ motif: string; tool: ToolSpec }> {
    const live = BoundMotifs.#of(this);
    if (live === undefined) return fail(MALFORMED);
    const problem = rt.check(toolName);
    return problem ? fail(problem) : rt.call(() => live.get().route(toolName));
  }

  /** The Scope claims to sign for calling `toolName` (a name, never a spec) in this call context at `now`. */
  claimsForCall(ctx: CallContext, toolName: string, now: number): Result<ScopeClaims> {
    const live = BoundMotifs.#of(this);
    const ctxJson = ctx !== null && typeof ctx === "object" ? json(ctx) : undefined;
    if (live === undefined || ctxJson === undefined || !isTime(now)) return fail(MALFORMED);
    const problem = firstProblem(rt.check(toolName), rt.check(ctxJson));
    if (problem) return fail(problem);
    return rt.call(() => live.get().claims_for_call(ctxJson, toolName, now));
  }

  /**
   * The Scope claims to sign for calling `toolName` from the public chat
   * (D-198): the Subject is the chat Subject, and a context holding a Scope
   * the chat Subject may not hold (anything beyond the Public scope set) is
   * refused before routing.
   */
  chatClaimsForCall(ctx: ChatCallContext, toolName: string, now: number): Result<ScopeClaims> {
    const live = BoundMotifs.#of(this);
    const ctxJson = ctx !== null && typeof ctx === "object" ? json(ctx) : undefined;
    if (live === undefined || ctxJson === undefined || !isTime(now)) return fail(MALFORMED);
    const problem = firstProblem(rt.check(toolName), rt.check(ctxJson));
    if (problem) return fail(problem);
    return rt.call(() => live.get().chat_claims_for_call(ctxJson, toolName, now));
  }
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

/** Claims verifyClaims checked: both the signature (Web Crypto) and every Counterpoint check after it. */
export type VerifiedClaims = { readonly claims: ScopeClaims };

/** What verifyClaims checked, for authorizeCall; never given by a caller. */
type Checked = { signed: string; keys: KeysState; audience: string; now: number };
const checked = new WeakMap<object, Checked>();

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
  const verified: VerifiedClaims = Object.freeze({ claims: deepFreeze(r.value) });
  checked.set(verified, { signed, keys, audience, now });
  return ok(verified);
}

/**
 * Whether verified claims let their holder call `toolName`, as the Motif's
 * own manifest lists it (Counterpoint's `authorize_call`). Only claims
 * verifyClaims returned are accepted; Counterpoint re-derives them from the
 * exact signed text, keys, audience and time verifyClaims used.
 */
export function authorizeCall(manifest: ParsedManifest, toolName: string, verified: VerifiedClaims): Result<null> {
  const c = stateOf(checked, verified);
  const live = stateOf(manifests, manifest);
  if (live === undefined || c === undefined) return fail(MALFORMED);
  const problem = rt.check(toolName);
  if (problem) return fail(problem);
  return rt.call(() => c.keys.live.get().authorize(c.signed, c.audience, c.now, live.get(), toolName));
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
