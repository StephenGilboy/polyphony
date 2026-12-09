// TON-0003's test world: publish keys made at test time (never committed),
// Profile documents built from TON-0001's invented person, and a run of the
// publish command against the Workers pool's real local KV through a fake
// Cloudflare KV API (only the HTTP edge is emulated, D-27). TON-0002's
// ProfileStore reads what the command wrote. Workers pool only.
import { env } from "cloudflare:workers";
import { ProfileStore } from "../../../../workers/motif-tonic/src/shell/profile-store.ts";
import { base64url } from "../../src/domain/signed.ts";
import { EXIT, type Io, run } from "../../scripts/lib/command.ts";
import fixture from "../fixtures/synthetic-profile.json" with { type: "json" };
import { type FakeApi, fakeKvApi } from "./kv-api.ts";

export type Kv = {
  get(key: string, type: "text"): Promise<string | null>;
  get(key: string, type: "arrayBuffer"): Promise<ArrayBuffer | null>;
  getWithMetadata(key: string, type: "arrayBuffer"): Promise<{ value: ArrayBuffer | null; metadata: unknown }>;
  put(key: string, value: string | ArrayBuffer | Uint8Array, options?: { metadata?: unknown }): Promise<void>;
  delete(key: string): Promise<void>;
  list(options?: { prefix?: string }): Promise<{ keys: { name: string; metadata?: unknown }[] }>;
};

const bindings = env as unknown as { STAGING: Kv; PRODUCTION: Kv };
export const KV: Record<"staging" | "production", Kv> = { staging: bindings.STAGING, production: bindings.PRODUCTION };

export const ACCOUNT = "0123456789abcdef0123456789abcdef";

export type PublishKey = {
  readonly kid: string;
  /** The 32-byte seed, base64url: what TONIC_PUBLISH_PRIVATE_KEY holds. */
  readonly seed: string;
  readonly publicKey: Uint8Array;
  readonly jwk: { kty: "OKP"; crv: "Ed25519"; kid: string; x: string };
  readonly privateKey: CryptoKey;
};

/** A fresh Ed25519 publish key with id `kid`. */
export async function makeKey(kid: string): Promise<PublishKey> {
  const pair = (await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"])) as CryptoKeyPair;
  const pkcs8 = new Uint8Array((await crypto.subtle.exportKey("pkcs8", pair.privateKey)) as ArrayBuffer);
  const publicKey = new Uint8Array((await crypto.subtle.exportKey("raw", pair.publicKey)) as ArrayBuffer);
  const x = base64url(publicKey);
  return { kid, seed: base64url(pkcs8.slice(pkcs8.length - 32)), publicKey, jwk: { kty: "OKP", crv: "Ed25519", kid, x }, privateKey: pair.privateKey };
}

export function keySet(...keys: PublishKey[]): string {
  return JSON.stringify({ keys: keys.map((k) => k.jwk) });
}

/** A KV token-shaped value made at test time. */
export function makeToken(): string {
  return base64url(crypto.getRandomValues(new Uint8Array(30)));
}

type Mutable = Record<string, unknown>;

/** TON-0001's invented person as a non-synthetic document (the deployed environments refuse synthetic ones), with `edit` applied. */
export function document(edit: (d: Mutable) => void = () => {}): Mutable {
  const d = structuredClone(fixture) as Mutable;
  d.synthetic = false;
  edit(d);
  return d;
}

export const docBytes = (d: unknown): Uint8Array => new TextEncoder().encode(JSON.stringify(d, null, 2));

/** A second document: the first with one highlight changed and one project removed. */
export function secondDocument(): Mutable {
  return document((d) => {
    const roles = d.roles as Mutable[];
    const role = roles[0] as Mutable;
    (role.highlights as Mutable[])[0] = { text: "Moved the nightly batch job to an event queue and retired the cron host", sources: [{ kind: "owner" }] };
    d.projects = (d.projects as unknown[]).slice(1);
  });
}

export type World = {
  readonly api: FakeApi;
  readonly keys: Record<"staging" | "production", PublishKey>;
  readonly tokens: Record<"staging" | "production", string>;
  readonly files: Map<string, Uint8Array>;
  now: Date;
};

export async function makeWorld(): Promise<World> {
  for (const kv of Object.values(KV)) {
    for (const k of (await kv.list()).keys) await kv.delete(k.name);
  }
  const api = fakeKvApi(ACCOUNT, { "polyphony-tonic-staging": KV.staging, "polyphony-tonic-production": KV.production });
  return {
    api,
    keys: { staging: await makeKey("tonic-staging-1"), production: await makeKey("tonic-production-1") },
    tokens: { staging: makeToken(), production: makeToken() },
    files: new Map(),
    now: new Date("2026-12-09T10:00:00Z"),
  };
}

export type RunResult = { code: number; out: string; err: string; text: string };

export type RunOptions = {
  key?: PublishKey;
  verifying?: string;
  stagingVerifying?: string;
  token?: string;
  env?: Record<string, string | undefined>;
  interactive?: boolean;
  fetch?: typeof fetch;
  /** Receives each output line as it is written. */
  sink?: string[];
};

/** Runs the publish command with `argv` in `w`, as the content source's job for `environment` would. */
export async function publish(w: World, environment: "staging" | "production", argv: string[], o: RunOptions = {}): Promise<RunResult> {
  const key = o.key ?? w.keys[environment];
  const out: string[] = [];
  const err: string[] = [];
  const io: Io = {
    fetch: o.fetch ?? w.api.fetch,
    env: {
      TONIC_PUBLISH_PRIVATE_KEY: key.seed,
      TONIC_PUBLISH_KID: key.kid,
      TONIC_PUBLISH_VERIFYING_KEYS: o.verifying ?? keySet(key),
      CLOUDFLARE_KV_TOKEN: o.token ?? w.tokens[environment],
      CLOUDFLARE_ACCOUNT_ID: ACCOUNT,
      ...(environment === "production" ? { TONIC_STAGING_VERIFYING_KEYS: o.stagingVerifying ?? keySet(w.keys.staging) } : {}),
      CI: "true",
      ...o.env,
    },
    readFile: async (path) => {
      const f = w.files.get(path);
      if (f === undefined) throw new Error("ENOENT");
      return f;
    },
    out: (line) => {
      out.push(line);
      o.sink?.push(line);
    },
    err: (line) => {
      err.push(line);
      o.sink?.push(line);
    },
    now: () => w.now,
    interactive: o.interactive ?? false,
    sleep: async () => {},
  };
  const code = await run(["--env", environment, ...argv], io);
  return { code, out: out.join("\n"), err: err.join("\n"), text: [...out, ...err].join("\n") };
}

/** Writes `doc` to a path the run can read, and publishes it. */
export async function publishDoc(w: World, environment: "staging" | "production", doc: unknown, extra: string[] = [], o: RunOptions = {}): Promise<RunResult> {
  w.files.set("profile.json", docBytes(doc));
  return publish(w, environment, [...extra, "profile.json"], o);
}

/** The version a document gets: SHA-256 of its canonical bytes. */
export { EXIT };

/** Every key and value in `kv`, with metadata, as comparable text. */
export async function snapshot(kv: Kv): Promise<string> {
  const keys = (await kv.list()).keys.map((k) => k.name).sort();
  const rows: string[] = [];
  for (const k of keys) {
    const r = await kv.getWithMetadata(k, "arrayBuffer");
    rows.push(`${k}=${base64url(new Uint8Array(r.value ?? new ArrayBuffer(0)))}|${JSON.stringify(r.metadata)}`);
  }
  return rows.join("\n");
}

/** What TON-0002's Tonic would serve in `environment`, trusting exactly `keys`. */
export async function served(environment: "staging" | "production", ...keys: PublishKey[]) {
  const built = await ProfileStore.create(KV[environment], environment, keys.map((k) => ({ kid: k.kid, publicKey: k.publicKey })));
  if (!built.ok) throw new Error(built.reason);
  return built.store.current();
}

export async function currentPointer(environment: "staging" | "production"): Promise<{ version: string; kid: string } | null> {
  const t = await KV[environment].get("profile/current", "text");
  if (t === null) return null;
  const p = JSON.parse(t) as { version: string; kid: string };
  return { version: p.version, kid: p.kid };
}

export async function versionKeys(environment: "staging" | "production"): Promise<string[]> {
  return (await KV[environment].list({ prefix: "profile/version/" })).keys.map((k) => k.name.slice("profile/version/".length)).sort();
}

export async function history(environment: "staging" | "production"): Promise<{ version: string; from: string; until: string | null }[]> {
  const t = await KV[environment].get("profile/history", "text");
  return t === null ? [] : (JSON.parse(t) as { rows: { version: string; from: string; until: string | null }[] }).rows;
}

/** Signs `data` with `key` (a test-side signer, for records the command didn't write). */
export async function signWith(key: PublishKey, data: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.sign("Ed25519", key.privateKey, data as Uint8Array<ArrayBuffer>));
}
