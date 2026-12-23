// The Worker's test world (TON-0002): synthetic Profile documents (TON-0001's
// invented person), versions and pointers signed with the test publish key,
// helpers that put them in the test's local KV and clear it, and ways to call
// Tonic over a real binding or through handleCall with a chosen env (a
// separate env object: its own store and cache, as another isolate has).
// Workers pool only; never imported by src/.
import { CONTRACT_VERSION } from "@polyphony/counterpoint";
import { type TestClaims, type TestKey } from "@polyphony/testkit/claims";
import {
  MAX_DOCUMENT_BYTES,
  type ProfileVersion,
  type SignedEnvironment,
  base64url,
  parseProfileDocument,
  pointerSigningInput,
  pointerText,
  profileVersionFromDigest,
  tonicManifest,
  versionMeta,
  versionSigningInput,
} from "@polyphony/tonic";
import { env } from "cloudflare:workers";
import searchFixture from "../../../../packages/tonic/test/fixtures/search-profile.json" with { type: "json" };
import fixture from "../../../../packages/tonic/test/fixtures/synthetic-profile.json" with { type: "json" };
import { type Env, handleCall } from "../../src/shell/motif.ts";
import type { StoreHooks } from "../../src/shell/profile-store.ts";
import { type MotifRpc, binding, callAs, claimsNow, logsOf, received, sign } from "../helpers.ts";
import { PUBLISH_KEY, jwks } from "./config.ts";

/** The test KV, as tests may use it (the Worker itself only reads). */
export type TestKv = {
  get(key: string, type: "text"): Promise<string | null>;
  getWithMetadata(key: string, type: "arrayBuffer"): Promise<{ value: ArrayBuffer | null; metadata: unknown }>;
  put(key: string, value: string | ArrayBuffer | Uint8Array, options?: { metadata?: unknown }): Promise<void>;
  delete(key: string): Promise<void>;
  list(options?: { prefix?: string; cursor?: string }): Promise<{ keys: { name: string; metadata?: unknown }[]; list_complete: boolean; cursor?: string }>;
};

export const base = env as unknown as Env & Record<string, unknown>;
export const KV = base.PROFILE as unknown as TestKv;

export const MANIFEST = tonicManifest(CONTRACT_VERSION);
/** The read Tools, under tonic:read; the Owner's Tools (TON-0007) are OWNER_TOOLS. */
export const TOOLS = MANIFEST.tools.filter((t) => t.required_scope === "tonic:read").map((t) => t.name);
export const OWNER_TOOLS = MANIFEST.tools.filter((t) => t.required_scope === "tonic:write").map((t) => t.name);

/** Valid arguments for each Tool (TON-0004): tonic.search needs a query, the others take none. */
export const VALID_ARGS: Readonly<Record<string, Record<string, unknown>>> = { "tonic.search": { query: "Rust" } };

/** The valid arguments for `tool`. */
export function argsFor(tool: string): Record<string, unknown> {
  return { ...VALID_ARGS[tool] };
}

/** Claims for Tonic with `tonic:read`, issued now. */
export function tonicClaims(over: Partial<TestClaims> = {}): TestClaims {
  return claimsNow({ audience: "tonic", scopes: ["tonic:read"], ...over });
}

/** Claims signed for `tool` with `args` alone; a string is what a caller sends in place of signed claims, as it is. */
export async function signedFor(claims: TestClaims | string, tool: unknown, args: unknown): Promise<string> {
  return typeof claims === "string" ? claims : sign(claims, received(tool, args));
}

/** Claims for Tonic on an Owner Grant: tonic:read and tonic:write (TON-0007). */
export function ownerClaims(over: Partial<TestClaims> = {}): TestClaims {
  return tonicClaims({ scopes: ["tonic:read", "tonic:write"], ...over });
}

/** Calls `tool` with `args` through `m` on an Owner Grant; the ToolResult. */
export async function ownerCall(m: Caller, tool: string, args: unknown = {}): Promise<ToolResult> {
  return callAs(m, ownerClaims(), tool, JSON.stringify(args));
}

/** Tonic over a real service binding (one env object for the whole file: one store, one cache). */
export const motif: MotifRpc = binding("TonicMotif");

type Over = Partial<Record<keyof Env, unknown>>;

/** The test env with `over` applied (undefined deletes a key): a new env object, so its own store and cache. */
export function envWith(over: Over = {}): Env {
  const e: Record<string, unknown> = { ...base };
  for (const [k, v] of Object.entries(over)) {
    if (v === undefined) delete e[k];
    else e[k] = v;
  }
  return e as unknown as Env;
}

/** Tonic with a chosen env and store hooks, called as the binding calls it. */
export function tonicWith(over: Over = {}, hooks: StoreHooks = {}): { call(s: unknown, t: unknown, a: unknown): Promise<string> } {
  const e = envWith(over);
  return { call: (s, t, a) => handleCall(e, s, received(t, a), hooks) };
}

export type ToolResult = { kind: "ok"; content: { type: string; text: string }[] } | { kind: "err"; code: string; message: string };

export const UNAVAILABLE: ToolResult = { kind: "err", code: "unavailable", message: "unavailable" };

type Caller = { call(s: unknown, t: unknown, a: unknown): Promise<string> };

/** Calls `tool` with `args` through `m`, with valid claims; the ToolResult. */
export async function call(m: Caller, tool: string, args: unknown = argsFor(tool)): Promise<ToolResult> {
  return callAs(m, tonicClaims(), tool, JSON.stringify(args));
}

/** The JSON answer inside an ok ToolResult. */
export function body<T = Record<string, unknown>>(r: ToolResult): T {
  if (r.kind !== "ok") throw new Error(`expected ok, got ${JSON.stringify(r)}`);
  return JSON.parse(r.content[0]?.text ?? "") as T;
}

/** Calls with `claims` signed for the call (or a string as it is) and gives the call's one log line, parsed. */
export async function callLogged(m: Caller, tool: string, args: unknown = argsFor(tool), claims: TestClaims | string = tonicClaims()) {
  let r: ToolResult | undefined;
  const signed = await signedFor(claims, tool, JSON.stringify(args));
  const lines = await logsOf(async () => {
    r = JSON.parse(await m.call(signed, tool, JSON.stringify(args))) as ToolResult;
  });
  if (lines.length !== 1) throw new Error(`expected one log line, got ${lines.length}`);
  return { result: r as ToolResult, line: JSON.parse(lines[0] ?? "") as Record<string, unknown>, raw: lines[0] ?? "", signed };
}

// ------------------------------------------------------------- documents

type Mutable = Record<string, unknown>;

/** A fresh copy of TON-0001's synthetic document. */
export function sampleDoc(): Mutable {
  return structuredClone(fixture) as Mutable;
}

/** TON-0001's document as an Owner would draft it: not marked synthetic, which Tonic refuses to store outside local runs. */
export function ownerDoc(): Mutable {
  return { ...sampleDoc(), synthetic: false };
}

/** A fresh copy of TON-0004's search sample (an invented person whose Elixir is in two roles, one project and one skill group). */
export function searchDoc(): Mutable {
  return structuredClone(searchFixture) as Mutable;
}

const NATO = ["alpha", "bravo", "charlie", "delta", "echo", "foxtrot", "golf", "hotel", "india", "juliet", "kilo", "lima", "mike", "november", "oscar", "papa"];

/** Plain words, starting at the `seed`th, at most `max` characters. */
function wordsText(max: number, seed: number): string {
  let out = "";
  for (let i = seed; ; i++) {
    const w = NATO[i % NATO.length] ?? "alpha";
    const next = out === "" ? w : `${out} ${w}`;
    if (next.length > max) return out;
    out = next;
  }
}

let largest: Mutable | undefined;

/**
 * Nearly the largest document the parser accepts (see buildLargestDoc),
 * built once per test file: the build parses up to 40 times, which a busy CI
 * runner can stretch past vitest's 5 s alone. Each caller gets its own copy.
 */
export function largestDoc(): Mutable {
  largest ??= buildLargestDoc();
  return structuredClone(largest);
}

/**
 * Forty long roles, then projects added while the canonical bytes stay
 * within the document limit.
 */
function buildLargestDoc(): Mutable {
  const d = ownerDoc();
  const role0 = (d["roles"] as Mutable[])[0] as Mutable;
  const source = (role0["sources"] as unknown[])[0];
  d["roles"] = Array.from({ length: 40 }, (_, i) => ({
    ...role0,
    summary: wordsText(1000, i),
    highlights: Array.from({ length: 8 }, (_, k) => ({ text: wordsText(300, i + k), sources: [source] })),
    skills: Array.from({ length: 30 }, (_, k) => `Skill ${NATO[(i + k) % NATO.length] ?? ""}`),
  }));
  const project0 = (d["projects"] as Mutable[])[0] as Mutable;
  const projects: Mutable[] = [];
  d["projects"] = projects;
  for (let i = 0; i < 40; i++) {
    projects.push({ ...project0, summary: wordsText(400, i) });
    const r = parseProfileDocument(JSON.stringify(d));
    if (!r.ok || r.canonical.length > MAX_DOCUMENT_BYTES) {
      projects.pop();
      break;
    }
  }
  return d;
}

/** A distinct valid document for each `n` (its as_of moves by n days), so each has its own version. */
export function docVariant(n: number): Mutable {
  const d = ownerDoc();
  d["as_of"] = new Date(Date.UTC(2020, 0, 1) + n * 86_400_000).toISOString().slice(0, 10);
  return d;
}

/** The canonical bytes of a document TON-0001's parser accepts. */
export function canonical(doc: unknown): Uint8Array<ArrayBuffer> {
  const r = parseProfileDocument(JSON.stringify(doc));
  if (!r.ok) throw new Error(`test document rejected: ${JSON.stringify(r.error)}`);
  return r.canonical;
}

export async function versionOf(bytes: Uint8Array<ArrayBuffer>): Promise<ProfileVersion> {
  const v = profileVersionFromDigest(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)));
  if (v === null) throw new Error("no version");
  return v;
}

// ------------------------------------------------------------- signing

/** A signing key: the testkit's publish key, or one made at test time. */
export type SigningKey = { readonly kid: string; readonly privateKey: CryptoKey; readonly x: string };

export async function signingKeyOf(key: TestKey, kid: string = key.kid): Promise<SigningKey> {
  return { kid, privateKey: await crypto.subtle.importKey("jwk", { ...key.jwk }, "Ed25519", false, ["sign"]), x: key.jwk.x };
}

/** A key pair made now and never stored anywhere: "the attacker's key", or a key later rotated out. */
export async function freshKey(kid: string): Promise<SigningKey> {
  const pair = (await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"])) as CryptoKeyPair;
  const raw = new Uint8Array((await crypto.subtle.exportKey("raw", pair.publicKey)) as ArrayBuffer);
  return { kid, privateKey: pair.privateKey, x: base64url(raw) };
}

export const publishKey = (): Promise<SigningKey> => signingKeyOf(PUBLISH_KEY);

/** A publish key set naming each key. */
export function publishKeys(...keys: SigningKey[]): string {
  return jwks(...keys.map((k) => ({ kid: k.kid, x: k.x })));
}

export async function signBytes(key: SigningKey, data: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await crypto.subtle.sign("Ed25519", key.privateKey, data));
}

export type VersionOptions = {
  key?: SigningKey;
  environment?: SignedEnvironment;
  /** Store under this version's key instead of the bytes' own. */
  under?: ProfileVersion;
  /** The metadata to store instead of the signature's. */
  meta?: unknown;
  /** Sign these bytes instead of the stored ones. */
  signOver?: Uint8Array<ArrayBuffer>;
};

/** Stores `bytes` as a signed version; gives the key it is stored under. */
export async function putVersion(bytes: Uint8Array<ArrayBuffer>, o: VersionOptions = {}): Promise<ProfileVersion> {
  const key = o.key ?? (await publishKey());
  const version = o.under ?? (await versionOf(bytes));
  const signature = await signBytes(key, versionSigningInput(o.environment ?? "staging", o.signOver ?? bytes));
  await KV.put(`profile/version/${version}`, bytes, { metadata: o.meta ?? versionMeta(key.kid, signature) });
  return version;
}

export type PointerOptions = { key?: SigningKey; environment?: SignedEnvironment; signedEnvironment?: SignedEnvironment; signFor?: ProfileVersion };

/** The signed pointer text naming `version`. */
export async function pointerFor(version: ProfileVersion, o: PointerOptions = {}): Promise<string> {
  const key = o.key ?? (await publishKey());
  const environment = o.environment ?? "staging";
  const signature = await signBytes(key, pointerSigningInput(o.signedEnvironment ?? environment, o.signFor ?? version));
  return pointerText({ environment, version, kid: key.kid, signature });
}

export async function putPointer(version: ProfileVersion, o: PointerOptions = {}): Promise<string> {
  const text = await pointerFor(version, o);
  await KV.put("profile/current", text);
  return text;
}

/** Signs and stores `doc` and points current at it; gives its version. */
export async function publish(doc: unknown, o: { key?: SigningKey; environment?: SignedEnvironment } = {}): Promise<ProfileVersion> {
  const version = await putVersion(canonical(doc), o);
  await putPointer(version, o);
  return version;
}

/** Empties the test KV. */
export async function reset(): Promise<void> {
  const listed = await KV.list();
  for (const k of listed.keys) await KV.delete(k.name);
}

/** A KV that records every read and write it passes on to the real one. */
export function recordingKv(): { kv: TestKv; reads: string[]; writes: string[] } {
  const reads: string[] = [];
  const writes: string[] = [];
  const kv: TestKv = {
    get: (key, type) => {
      reads.push(key);
      return KV.get(key, type);
    },
    getWithMetadata: (key, type) => {
      reads.push(key);
      return KV.getWithMetadata(key, type);
    },
    put: (k, v, o) => {
      writes.push(k);
      return KV.put(k, v, o);
    },
    delete: (k) => {
      writes.push(`delete:${k}`);
      return KV.delete(k);
    },
    list: (o) => {
      reads.push(`list:${o?.prefix ?? ""}`);
      return KV.list(o);
    },
  };
  return { kv, reads, writes };
}

/** The answer's version, and the work_history names, for checking which document served. */
export function servedVersion(r: ToolResult): string {
  return body<{ version: string }>(r).version;
}


