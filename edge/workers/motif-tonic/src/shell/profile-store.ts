// The current signed Profile version, read from Tonic's KV (TON-0002, D-48).
// One store per env object, never module-level. It reads; it never writes:
// the KV it is given is typed with `get` and `getWithMetadata` only.
//
// For each call:
//   (a) read `profile/current` within a deadline (a failure or timeout is
//       storage, a missing value no-pointer);
//   (b) parse the pointer; its environment must be the configured one and
//       its kid one of the publish keys; verify its signature over the
//       pointer signing input built from the configured environment
//       (memoised by the exact pointer text);
//   (c) serve a version already verified and parsed in this isolate;
//   (d) otherwise read the version's bytes and metadata in one read within
//       the deadline, refuse a value over the document limit before
//       hashing, and verify the version signature;
//   (e) the bytes' SHA-256 must be the version the pointer names;
//   (f) TON-0001's parser must accept them, and give the same canonical
//       bytes back;
//   (g) build the version's search index (TON-0004) once, and keep the
//       newest two versions with their indexes, so a rollback doesn't
//       thrash.
// Every failure is a reason for the log (fixed words, a parser's path and
// rule, never a sample or any text) and one fixed Unavailable for the caller.
//
// The publish keys live only here: built from configuration (the deploy's
// generated tonic-profile pair, TON-0007), vetted by Counterpoint, and lent
// only to the Owner's Tools, for verify, so they can never verify claims.
import { createVerifyingKeys } from "@polyphony/counterpoint";
import {
  MAX_DOCUMENT_BYTES,
  type ParseResult,
  type ProfileDocument,
  type ProfileVersion,
  type SearchIndex,
  type SignedEnvironment,
  currentKey,
  parsePointer,
  parseProfileDocument,
  parseVersionMeta,
  pointerSigningInput,
  profileVersionFromDigest,
  searchIndex,
  versionKey,
  versionSigningInput,
} from "@polyphony/tonic";
import type { KeyEntry } from "../domain/config.ts";

/** The part of a KV namespace Tonic uses: reads only. */
export interface ProfileKv {
  get(key: string, type: "text"): Promise<string | null>;
  getWithMetadata(key: string, type: "arrayBuffer"): Promise<{ value: ArrayBuffer | null; metadata: unknown }>;
}

/** How long one KV read may take before the call is Unavailable. */
export const KV_DEADLINE_MS = 2000;

/**
 * The label the publish key set is built under, in Counterpoint's issuer
 * slot (which takes an https URL): a reserved `.invalid` host that no
 * Cadence is ever configured with. The set never reaches verifyClaims anyway.
 */
export const PUBLISH_LABEL = "https://tonic-publish-keys.invalid/not-an-issuer";

/** How many verified versions a store keeps. */
const KEEP = 2;

/** Seams for tests: count verifies, parses and index builds, or shorten the deadline. Production passes none. */
export type StoreHooks = {
  readonly verify?: (key: CryptoKey, signature: Uint8Array<ArrayBuffer>, data: Uint8Array<ArrayBuffer>) => Promise<boolean>;
  readonly parse?: (text: string) => ParseResult;
  readonly index?: (document: ProfileDocument) => SearchIndex;
  readonly deadlineMs?: number;
};

export type Current =
  | { readonly ok: true; readonly version: ProfileVersion; readonly document: ProfileDocument; readonly index: SearchIndex }
  | { readonly ok: false; readonly reason: string; readonly version: ProfileVersion | null; readonly kid: string | null };

export type StoreBuild = { readonly ok: true; readonly store: ProfileStore } | { readonly ok: false; readonly reason: string; readonly transient: boolean };

/** A KV read or write that missed its deadline. */
export class Timeout extends Error {}

/** `promise`, or a Timeout after `ms`. */
export function within<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Timeout()), ms);
  });
  return Promise.race([promise, deadline]).finally(() => clearTimeout(timer));
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

const fail = (reason: string, version: ProfileVersion | null = null, kid: string | null = null): Current => ({ ok: false, reason, version, kid });

export class ProfileStore {
  readonly #kv: ProfileKv;
  readonly #environment: SignedEnvironment;
  readonly #keys: ReadonlyMap<string, CryptoKey>;
  readonly #verify: NonNullable<StoreHooks["verify"]>;
  readonly #parse: NonNullable<StoreHooks["parse"]>;
  readonly #index: NonNullable<StoreHooks["index"]>;
  readonly #deadline: number;
  #pointer: { text: string; version: ProfileVersion } | undefined;
  readonly #versions = new Map<ProfileVersion, { readonly document: ProfileDocument; readonly index: SearchIndex }>();

  private constructor(kv: ProfileKv, environment: SignedEnvironment, keys: ReadonlyMap<string, CryptoKey>, hooks: StoreHooks) {
    this.#kv = kv;
    this.#environment = environment;
    this.#keys = keys;
    this.#verify = hooks.verify ?? (async (key, signature, data) => crypto.subtle.verify("Ed25519", key, signature, data));
    this.#parse = hooks.parse ?? parseProfileDocument;
    this.#index = hooks.index ?? searchIndex;
    this.#deadline = hooks.deadlineMs ?? KV_DEADLINE_MS;
  }

  /**
   * A store for `environment` over `kv`, trusting exactly the publish keys
   * `entries` once Counterpoint has vetted them (weak, small-order,
   * non-canonical and duplicate keys refuse the whole set) and imported each
   * non-extractable, for verify only.
   */
  static async create(kv: ProfileKv, environment: SignedEnvironment, entries: readonly KeyEntry[], hooks: StoreHooks = {}): Promise<StoreBuild> {
    const set = await createVerifyingKeys(PUBLISH_LABEL, entries);
    if (!set.ok) return { ok: false, reason: `config:publish-keys:${set.error.type}`, transient: set.error.type === "Internal" };
    const kids = set.value.kids();
    const cryptoKeys = set.value.cryptoKeys();
    if (kids.length !== cryptoKeys.length) return { ok: false, reason: "config:publish-keys:Internal", transient: true };
    const keys = new Map<string, CryptoKey>();
    kids.forEach((kid, i) => keys.set(kid, cryptoKeys[i] as CryptoKey));
    return { ok: true, store: new ProfileStore(kv, environment, keys, hooks) };
  }

  /** Whether `kid` names one of Tonic's publish keys (the Owner's version list, TON-0007). */
  knowsKid(kid: string): boolean {
    return this.#keys.has(kid);
  }

  /** The environment every signature here is made for. */
  get environment(): SignedEnvironment {
    return this.#environment;
  }

  /** The publish key named `kid`, imported for verify only (the Owner's publishing Tools, TON-0007). */
  verifyKey(kid: string): CryptoKey | undefined {
    return this.#keys.get(kid);
  }

  /** The current Profile version, its document and its search index, or why not. */
  async current(): Promise<Current> {
    let text: string | null;
    try {
      text = await within(this.#kv.get(currentKey(), "text"), this.#deadline);
    } catch (e) {
      return fail(e instanceof Timeout ? "storage:timeout" : "storage");
    }
    if (text === null) return fail("no-pointer");
    let version: ProfileVersion;
    if (this.#pointer !== undefined && this.#pointer.text === text) {
      version = this.#pointer.version;
    } else {
      const pointer = parsePointer(text);
      if (!pointer.ok) return fail(`pointer:${pointer.rule}`);
      if (pointer.value.environment !== this.#environment) return fail("pointer:environment");
      const key = this.#keys.get(pointer.value.kid);
      if (key === undefined) return fail("pointer:unknown-kid", null, pointer.value.kid);
      if (!(await this.#verify(key, pointer.value.signature, pointerSigningInput(this.#environment, pointer.value.version)))) {
        return fail("pointer:signature", null, pointer.value.kid);
      }
      version = pointer.value.version;
      this.#pointer = { text, version };
    }
    const cached = this.#versions.get(version);
    if (cached !== undefined) return { ok: true, version, document: cached.document, index: cached.index };
    return this.#load(version);
  }

  async #load(version: ProfileVersion): Promise<Current> {
    const key = versionKey(version);
    if (key === null) return fail("pointer:version");
    let read: { value: ArrayBuffer | null; metadata: unknown };
    try {
      read = await within(this.#kv.getWithMetadata(key, "arrayBuffer"), this.#deadline);
    } catch (e) {
      return fail(e instanceof Timeout ? "storage:timeout" : "storage", version);
    }
    if (read.value === null) return fail("missing-version", version);
    if (read.value.byteLength > MAX_DOCUMENT_BYTES) return fail("version:too_large", version);
    const bytes = new Uint8Array(read.value);
    const meta = parseVersionMeta(read.metadata);
    if (!meta.ok) return fail(`version:${meta.rule}`, version);
    const publishKey = this.#keys.get(meta.value.kid);
    if (publishKey === undefined) return fail("version:unknown-kid", version, meta.value.kid);
    if (!(await this.#verify(publishKey, meta.value.signature, versionSigningInput(this.#environment, bytes)))) {
      return fail("version:signature", version, meta.value.kid);
    }
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    if (profileVersionFromDigest(digest) !== version) return fail("version:hash", version);
    let text: string;
    try {
      text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
    } catch {
      return fail("parse::encoding", version);
    }
    const parsed = this.#parse(text);
    // The path and rule only: a sample may be what the contact-detail net caught (FU-391).
    if (!parsed.ok) return fail(`parse:${parsed.error.path}:${parsed.error.rule}`, version);
    if (!sameBytes(parsed.canonical, bytes)) return fail("parse::not_canonical", version);
    const index = this.#index(parsed.document);
    this.#versions.set(version, { document: parsed.document, index });
    while (this.#versions.size > KEEP) {
      const oldest = this.#versions.keys().next().value;
      if (oldest === undefined) break;
      this.#versions.delete(oldest);
    }
    return { ok: true, version, document: parsed.document, index };
  }
}
