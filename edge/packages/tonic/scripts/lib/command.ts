// The publish command (TON-0003, D-48, D-231..D-233): the shell around the
// pure planning. It reads the document and runs TON-0001's parser, refuses
// synthetic documents and anything the secret-pattern net catches, hashes
// the canonical bytes, reads and verifies a snapshot of the target, prints
// the diff, and then writes the version, the pointer and the history in
// that order, re-reading the pointer just before it moves so a race loser
// says "current moved". Prune runs at the end of every run that writes.
//
// IO comes in through `Io`, so tests run it against real local KV. Nothing
// here imports a package: Web Crypto, fetch and the domain by relative
// path only (D-233). The publish seed and the KV token are never printed:
// errors carry fixed words, steps and statuses only.
import { escapeSample, parseProfileDocument } from "../../src/domain/parse.ts";
import { type ProfileDocument, type ProfileVersion, isProfileVersion, profileVersionFromDigest } from "../../src/domain/profile.ts";
import { MAX_DOCUMENT_BYTES, base64url, bytesOfBase64url, isKid, parsePointer, parseVersionMeta, pointerSigningInput, pointerText, versionMeta, versionSigningInput } from "../../src/domain/signed.ts";
import { currentKey, versionKey } from "../../src/domain/storage-keys.ts";
import { diffDocuments, formatDiff } from "../../src/domain/diff.ts";
import { type HistoryRow, historyText, moveHistory, parseHistory, planPrune, reconcileHistory } from "../../src/domain/history.ts";
import { type Fetch, KvCredentialError, KvError, type KvStore, isAccountId, openNamespace } from "./kv-rest.ts";
import { type Planned, type PointerState, type PublishEnvironment, type StoredState, planPublish, planRollback, planRotateKey, planWithdraw } from "../../src/domain/plan.ts";
import { secretFinding } from "../../src/domain/secrets.ts";

export const EXIT = { ok: 0, refused: 1, usage: 2, credential: 3, storage: 4 } as const;

export type Io = {
  readonly fetch: Fetch | typeof fetch;
  readonly env: Readonly<Record<string, string | undefined>>;
  readFile(path: string): Promise<Uint8Array>;
  out(line: string): void;
  err(line: string): void;
  now(): Date;
  /** Whether stderr is a terminal (a ParseError sample is shown only there, outside CI). */
  readonly interactive: boolean;
  readonly sleep?: (ms: number) => Promise<void>;
};

export const USAGE = [
  "usage: publish-profile.ts --env staging|production <document.json> [--dry-run]",
  "       publish-profile.ts --env staging|production --check <document.json>",
  "       publish-profile.ts --env staging|production --rollback <ProfileVersion> [--dry-run]",
  "       publish-profile.ts --env staging|production --withdraw <ProfileVersion> [--dry-run]",
  "       publish-profile.ts --env staging|production --rotate-key [--dry-run]",
  "       publish-profile.ts --env staging|production --prune [--dry-run]",
];

type Mode = { kind: "publish" | "check"; file: string } | { kind: "rollback" | "withdraw"; target: string } | { kind: "rotate-key" | "prune" };
type Args = { environment: PublishEnvironment; mode: Mode; dryRun: boolean };

function parseArgs(argv: readonly string[]): Args | string {
  const i = argv.indexOf("--env");
  const environment = i >= 0 ? argv[i + 1] : undefined;
  if (environment !== "staging" && environment !== "production") return "--env staging|production is required";
  const rest = argv.filter((_, k) => k !== i && k !== i + 1);
  const dryRun = rest.includes("--dry-run");
  const args = rest.filter((a) => a !== "--dry-run");
  const [first, second, ...more] = args;
  if (more.length > 0) return "too many arguments";
  let mode: Mode;
  if (first === "--check" && second !== undefined) mode = { kind: "check", file: second };
  else if ((first === "--rollback" || first === "--withdraw") && second !== undefined) mode = { kind: first === "--rollback" ? "rollback" : "withdraw", target: second };
  else if ((first === "--rotate-key" || first === "--prune") && second === undefined) mode = { kind: first === "--rotate-key" ? "rotate-key" : "prune" };
  else if (first !== undefined && !first.startsWith("-") && second === undefined) mode = { kind: "publish", file: first };
  else return "unknown or missing arguments";
  if (mode.kind === "check" && dryRun) return "--check never writes; --dry-run doesn't apply";
  return { environment, mode, dryRun };
}

class Refused extends Error {}
class ConfigError extends Error {}

type Signer = { kid: string; privateKey: CryptoKey; x: string };
type Config = { signer: Signer; keys: Map<string, CryptoKey>; stagingKeys: Map<string, CryptoKey> | null; token: string; accountId: string };

const PKCS8_ED25519 = Uint8Array.from([0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x04, 0x22, 0x04, 0x20]);

async function signerOf(seedText: string | undefined, kid: string | undefined): Promise<Signer> {
  const seed = typeof seedText === "string" ? bytesOfBase64url(seedText.trim(), 32) : undefined;
  if (seed === undefined) throw new ConfigError("TONIC_PUBLISH_PRIVATE_KEY is missing or not a 32-byte base64url seed");
  if (!isKid(kid)) throw new ConfigError("TONIC_PUBLISH_KID is missing or malformed");
  const der = new Uint8Array(PKCS8_ED25519.length + 32);
  der.set(PKCS8_ED25519, 0);
  der.set(seed, PKCS8_ED25519.length);
  let x: string;
  let privateKey: CryptoKey;
  try {
    const extractable = await crypto.subtle.importKey("pkcs8", der, "Ed25519", true, ["sign"]);
    x = String((await crypto.subtle.exportKey("jwk", extractable)).x);
    privateKey = await crypto.subtle.importKey("pkcs8", der, "Ed25519", false, ["sign"]);
  } catch {
    throw new ConfigError("TONIC_PUBLISH_PRIVATE_KEY doesn't import as an Ed25519 key");
  } finally {
    der.fill(0);
    seed.fill(0);
  }
  return { kid, privateKey, x };
}

/** A public JWK Set of Ed25519 keys (no private member), by kid. */
async function keySetOf(name: string, text: string | undefined): Promise<{ keys: Map<string, CryptoKey>; xs: Map<string, string> }> {
  let set: unknown;
  try {
    set = JSON.parse(text ?? "");
  } catch {
    throw new ConfigError(`${name} is missing or doesn't read as a JWK Set`);
  }
  const list = (set as { keys?: unknown } | null)?.keys;
  if (!Array.isArray(list) || list.length === 0) throw new ConfigError(`${name} has no keys`);
  const keys = new Map<string, CryptoKey>();
  const xs = new Map<string, string>();
  for (const k of list as Record<string, unknown>[]) {
    const members = k !== null && typeof k === "object" ? Object.keys(k).sort().join(",") : "";
    const raw = typeof k?.x === "string" ? bytesOfBase64url(k.x, 32) : undefined;
    if (members !== "crv,kid,kty,x" || k.kty !== "OKP" || k.crv !== "Ed25519" || !isKid(k.kid) || raw === undefined || keys.has(k.kid)) {
      throw new ConfigError(`${name} must hold Ed25519 public keys only (kty, crv, kid, x), each kid once`);
    }
    try {
      keys.set(k.kid, await crypto.subtle.importKey("raw", raw, "Ed25519", false, ["verify"]));
    } catch {
      throw new ConfigError(`${name}: a key doesn't import`);
    }
    xs.set(k.kid, k.x as string);
  }
  return { keys, xs };
}

async function loadConfig(env: Io["env"], environment: PublishEnvironment): Promise<Config> {
  const signer = await signerOf(env.TONIC_PUBLISH_PRIVATE_KEY, env.TONIC_PUBLISH_KID);
  const own = await keySetOf("TONIC_PUBLISH_VERIFYING_KEYS", env.TONIC_PUBLISH_VERIFYING_KEYS);
  if (own.xs.get(signer.kid) !== signer.x) throw new ConfigError("TONIC_PUBLISH_VERIFYING_KEYS doesn't hold the publish key's public half under TONIC_PUBLISH_KID: the key and its set disagree (re-run the bootstrap)");
  const stagingKeys = environment === "production" ? (await keySetOf("TONIC_STAGING_VERIFYING_KEYS", env.TONIC_STAGING_VERIFYING_KEYS)).keys : null;
  const token = env.CLOUDFLARE_KV_TOKEN ?? "";
  if (token.trim() === "") throw new ConfigError("CLOUDFLARE_KV_TOKEN is not set");
  const accountId = env.CLOUDFLARE_ACCOUNT_ID ?? "";
  if (!isAccountId(accountId)) throw new ConfigError("CLOUDFLARE_ACCOUNT_ID is missing or malformed");
  return { signer, keys: own.keys, stagingKeys, token, accountId };
}

async function sha256Version(bytes: Uint8Array<ArrayBuffer>): Promise<ProfileVersion> {
  return profileVersionFromDigest(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))) as ProfileVersion;
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

const decoder = () => new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

async function readPointer(kv: KvStore, environment: PublishEnvironment, keys: ReadonlyMap<string, CryptoKey>): Promise<{ state: PointerState; text: string | null }> {
  const bytes = await kv.get(currentKey());
  if (bytes === null) return { state: { kind: "none" }, text: null };
  let text: string;
  try {
    text = decoder().decode(bytes);
  } catch {
    return { state: { kind: "unverified", rule: "pointer:encoding", version: null }, text: base64url(bytes) };
  }
  const p = parsePointer(text);
  if (!p.ok) return { state: { kind: "unverified", rule: `pointer:${p.rule}`, version: null }, text };
  const { version, kid, signature } = p.value;
  const bad = (rule: string) => ({ state: { kind: "unverified", rule, version } as PointerState, text });
  if (p.value.environment !== environment) return bad("pointer:environment");
  const key = keys.get(kid);
  if (key === undefined) return bad("pointer:unknown-kid");
  if (!(await crypto.subtle.verify("Ed25519", key, signature, pointerSigningInput(environment, version)))) return bad("pointer:signature");
  return { state: { kind: "valid", version, kid }, text };
}

type Stored = { state: StoredState; bytes?: Uint8Array<ArrayBuffer>; document?: ProfileDocument };

/** A stored version, checked as Tonic checks it: size, metadata, signature under `keys`, hash, today's parser, canonical form. */
async function readStored(kv: KvStore, environment: PublishEnvironment, version: ProfileVersion, keys: ReadonlyMap<string, CryptoKey>): Promise<Stored> {
  const key = versionKey(version) as string;
  const r = await kv.getWithMetadata(key);
  if (r === null) return { state: { kind: "missing" } };
  const bad = (rule: string): Stored => ({ state: { kind: "unverified", rule } });
  if (r.bytes.length > MAX_DOCUMENT_BYTES) return bad("version:too_large");
  const meta = parseVersionMeta(r.metadata);
  if (!meta.ok) return bad(`version:${meta.rule}`);
  const publishKey = keys.get(meta.value.kid);
  if (publishKey === undefined) return bad("version:unknown-kid");
  if (!(await crypto.subtle.verify("Ed25519", publishKey, meta.value.signature, versionSigningInput(environment, r.bytes)))) return bad("version:signature");
  if ((await sha256Version(r.bytes)) !== version) return bad("version:hash");
  let text: string;
  try {
    text = decoder().decode(r.bytes);
  } catch {
    return bad("parse::encoding");
  }
  const parsed = parseProfileDocument(text);
  if (!parsed.ok) return bad(`parse:${parsed.error.path}:${parsed.error.rule}`);
  if (!sameBytes(parsed.canonical, r.bytes)) return bad("parse::not_canonical");
  return { state: { kind: "valid", kid: meta.value.kid }, bytes: r.bytes, document: parsed.document };
}

async function storedVersions(kv: KvStore): Promise<ProfileVersion[]> {
  const prefix = "profile/version/";
  return (await kv.list(prefix)).map((k) => k.slice(prefix.length)).filter(isProfileVersion);
}

const HISTORY = "profile/history";

async function sign(signer: Signer, data: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await crypto.subtle.sign("Ed25519", signer.privateKey, data));
}

type Ctx = { io: Io; environment: PublishEnvironment; dryRun: boolean; kv: KvStore; config: Config; now: string };

/** Reads the history and makes it agree with the pointer and storage; reports repairs. */
async function reconciled(c: Ctx, pointerVersion: string | null): Promise<{ rows: HistoryRow[]; repaired: number; dirty: boolean }> {
  const bytes = await c.kv.get(HISTORY);
  let text: string | null = null;
  if (bytes !== null) {
    try {
      text = decoder().decode(bytes);
    } catch {
      text = "";
    }
  }
  const h = parseHistory(text);
  const r = reconcileHistory(h.rows, pointerVersion, await storedVersions(c.kv), c.now);
  return { ...r, dirty: r.repaired > 0 || !h.readable };
}

function reportRepair(c: Ctx, repaired: number): void {
  if (repaired > 0) c.io.out(c.dryRun ? `would repair history: ${repaired} rows` : `history repaired: ${repaired} rows`);
}

/** Prune: deletes versions due under D-48, never the one the pointer names when read fresh. */
async function prune(c: Ctx, rows: HistoryRow[], dirty: boolean, assumeCurrent?: string): Promise<void> {
  let current: string | null;
  if (c.dryRun && assumeCurrent !== undefined) current = assumeCurrent;
  else {
    const bytes = await c.kv.get(currentKey());
    let parsed: ReturnType<typeof parsePointer> | null = null;
    if (bytes !== null) {
      try {
        parsed = parsePointer(decoder().decode(bytes));
      } catch {
        parsed = null;
      }
    }
    current = parsed?.ok ? parsed.value.version : null;
    // A pointer that doesn't read names nothing we can keep: prune nothing then.
    if (bytes !== null && !parsed?.ok) {
      c.io.out("prune: skipped (the current pointer doesn't read)");
      if (dirty && !c.dryRun) await c.kv.put(HISTORY, new TextEncoder().encode(historyText(rows)));
      return;
    }
  }
  const due = planPrune(rows, current, await storedVersions(c.kv), c.now);
  if (c.dryRun) {
    for (const v of due) c.io.out(`would prune: ${v}`);
    return;
  }
  let out = rows;
  for (const v of due) {
    await c.kv.delete(versionKey(v) as string);
    out = out.filter((r) => r.version !== v);
    c.io.out(`pruned: ${v}`);
  }
  if (dirty || due.length > 0) await c.kv.put(HISTORY, new TextEncoder().encode(historyText(out)));
}

function refusal(p: Extract<Planned, { ok: false }>, version: string): string {
  if (p.refusal === "not-staging-current") return `${version} is not staging's current version (${p.detail}); production takes only what staging serves`;
  return p.detail;
}

/** Writes the plan's steps; before the pointer moves, the pointer is read again and must be as the snapshot found it. */
async function apply(c: Ctx, p: Extract<Planned, { ok: true }>, snapshotText: string | null, bytesOf: (v: ProfileVersion) => Uint8Array<ArrayBuffer>): Promise<void> {
  const env = c.environment;
  for (const s of p.steps) {
    if (s.op === "put-version") {
      const bytes = bytesOf(s.version);
      const sig = await sign(c.config.signer, versionSigningInput(env, bytes));
      await c.kv.put(versionKey(s.version) as string, bytes, versionMeta(c.config.signer.kid, sig));
    } else if (s.op === "put-pointer") {
      const now = await c.kv.get(currentKey());
      const nowText = now === null ? null : (() => {
        try {
          return decoder().decode(now);
        } catch {
          return base64url(now);
        }
      })();
      if (nowText !== snapshotText) throw new Refused("current moved: another publish changed the current pointer during this run; nothing more was written (run again to see where it stands)");
      const sig = await sign(c.config.signer, pointerSigningInput(env, s.version));
      await c.kv.put(currentKey(), new TextEncoder().encode(pointerText({ environment: env, version: s.version, kid: c.config.signer.kid, signature: sig })));
    } else {
      await c.kv.delete(versionKey(s.version) as string);
    }
  }
}

const pointerVersion = (s: PointerState): string | null => (s.kind === "none" ? null : s.version);

async function readDocument(io: Io, file: string, credentials: string[]): Promise<{ document: ProfileDocument; canonical: Uint8Array<ArrayBuffer>; version: ProfileVersion }> {
  let bytes: Uint8Array;
  try {
    bytes = await io.readFile(file);
  } catch {
    throw new Refused("the document can't be read");
  }
  if (bytes.length > MAX_DOCUMENT_BYTES) throw new Refused("the document is invalid: too_large");
  let text: string;
  try {
    text = decoder().decode(bytes);
  } catch {
    throw new Refused("the document is invalid: encoding (not UTF-8)");
  }
  const parsed = parseProfileDocument(text);
  if (!parsed.ok) {
    const { path, rule, sample } = parsed.error;
    // A sample may be what a net caught (FU-391): only on a local terminal, outside CI.
    const local = io.interactive && (io.env.CI ?? "") === "" && (io.env.GITHUB_ACTIONS ?? "") === "";
    throw new Refused(`the document is invalid at ${path === "" ? "(document)" : path}: ${rule}${local ? ` (found: ${escapeSample(sample)})` : ""}`);
  }
  if (parsed.document.synthetic) throw new Refused("the document is marked synthetic; staging and production take only real documents");
  const found = secretFinding(parsed.document, credentials);
  if (found !== null) throw new Refused(`${found.path} looks like a secret (${found.rule}); nothing was written`);
  return { document: parsed.document, canonical: parsed.canonical, version: await sha256Version(parsed.canonical) };
}

const SERVES = "Tonic serves it within about a minute (KV propagation).";

async function publish(c: Ctx, doc: { document: ProfileDocument; canonical: Uint8Array<ArrayBuffer>; version: ProfileVersion }): Promise<number> {
  const { environment: env, config, io } = c;
  let staging: PointerState | undefined;
  if (env === "production") {
    const stagingKv = await openNamespace({ fetch: io.fetch as Fetch, accountId: config.accountId, token: config.token, ...(io.sleep ? { sleep: io.sleep } : {}) }, "polyphony-tonic-staging");
    staging = (await readPointer(stagingKv, "staging", config.stagingKeys as Map<string, CryptoKey>)).state;
  }
  const cur = await readPointer(c.kv, env, config.keys);
  const stored = await readStored(c.kv, env, doc.version, config.keys);
  const p = planPublish({ environment: env, version: doc.version, kid: config.signer.kid, current: cur.state, stored: stored.state, ...(staging ? { staging } : {}) });
  if (!p.ok) throw new Refused(refusal(p, doc.version));
  const before = cur.state.kind === "valid" ? (await readStored(c.kv, env, cur.state.version, config.keys)).document ?? null : null;
  io.out(cur.state.kind === "valid" ? `diff against ${cur.state.version}:` : "diff against nothing (no verified current version):");
  for (const l of formatDiff(diffDocuments(before, doc.document))) io.out(l);
  for (const n of p.notes) io.out(n);
  const h = await reconciled(c, pointerVersion(cur.state));
  const moves = p.steps.some((s) => s.op === "put-pointer");
  if (c.dryRun) {
    if (p.steps.length === 0) io.out(`no change: ${doc.version} is already current`);
    else io.out(moves ? `would publish ${doc.version}` : `would repair ${doc.version}: its stored copy would be written again`);
    reportRepair(c, h.repaired);
    const rows = moves ? moveHistory(h.rows, doc.version, c.now) : h.rows;
    await prune(c, rows, false, moves ? doc.version : (pointerVersion(cur.state) ?? undefined));
    return EXIT.ok;
  }
  await apply(c, p, cur.text, () => doc.canonical);
  if (p.steps.length === 0) io.out(`no change: ${doc.version} is already current`);
  else if (moves) {
    io.out(`published ${doc.version}`);
    io.out(SERVES);
  } else io.out(`repaired ${doc.version}: it is current; its stored copy was written again`);
  reportRepair(c, h.repaired);
  const rows = moves ? moveHistory(h.rows, doc.version, c.now) : h.rows;
  await prune(c, rows, h.dirty || moves);
  return EXIT.ok;
}

async function rollback(c: Ctx, target: ProfileVersion): Promise<number> {
  const { environment: env, config, io } = c;
  const cur = await readPointer(c.kv, env, config.keys);
  const stored = await readStored(c.kv, env, target, config.keys);
  const p = planRollback({ environment: env, version: target, kid: config.signer.kid, current: cur.state, stored: stored.state });
  if (!p.ok) throw new Refused(refusal(p, target));
  for (const n of p.notes) io.out(n);
  const h = await reconciled(c, pointerVersion(cur.state));
  const moves = p.steps.length > 0;
  if (c.dryRun) {
    io.out(moves ? `would roll back to ${target}` : `no change: ${target} is already current`);
    reportRepair(c, h.repaired);
    await prune(c, moves ? moveHistory(h.rows, target, c.now) : h.rows, false, target);
    return EXIT.ok;
  }
  await apply(c, p, cur.text, () => stored.bytes as Uint8Array<ArrayBuffer>);
  if (moves) {
    io.out(`rolled back to ${target}`);
    io.out(SERVES);
  } else io.out(`no change: ${target} is already current`);
  reportRepair(c, h.repaired);
  await prune(c, moves ? moveHistory(h.rows, target, c.now) : h.rows, h.dirty || moves);
  return EXIT.ok;
}

async function withdraw(c: Ctx, target: ProfileVersion): Promise<number> {
  const { environment: env, config, io } = c;
  const cur = await readPointer(c.kv, env, config.keys);
  const isStored = (await c.kv.get(versionKey(target) as string)) !== null;
  const p = planWithdraw({ version: target, current: cur.state, stored: isStored });
  if (!p.ok) throw new Refused(refusal(p, target));
  const h = await reconciled(c, pointerVersion(cur.state));
  const rows = h.rows.filter((r) => r.version !== target);
  if (c.dryRun) {
    io.out(`would withdraw ${target}`);
    reportRepair(c, h.repaired);
    await prune(c, rows, false, pointerVersion(cur.state) ?? undefined);
    return EXIT.ok;
  }
  await apply(c, p, cur.text, () => new Uint8Array());
  io.out(`withdrawn ${target}`);
  reportRepair(c, h.repaired);
  await prune(c, rows, true);
  return EXIT.ok;
}

async function rotateKey(c: Ctx): Promise<number> {
  const { environment: env, config, io } = c;
  const cur = await readPointer(c.kv, env, config.keys);
  const stored: Stored = cur.state.kind === "valid" ? await readStored(c.kv, env, cur.state.version, config.keys) : { state: { kind: "missing" } };
  const p = planRotateKey({ kid: config.signer.kid, current: cur.state, stored: stored.state });
  if (!p.ok) throw new Refused(refusal(p, ""));
  const version = (cur.state as { version: ProfileVersion }).version;
  const h = await reconciled(c, version);
  if (c.dryRun) {
    io.out(p.steps.length ? `would re-sign ${version} with ${config.signer.kid}` : `no change: ${version} is already signed with ${config.signer.kid}`);
    reportRepair(c, h.repaired);
    await prune(c, h.rows, false, version);
    return EXIT.ok;
  }
  await apply(c, p, cur.text, () => stored.bytes as Uint8Array<ArrayBuffer>);
  if (p.steps.length) {
    io.out(`re-signed ${version} with ${config.signer.kid}`);
    io.out("Deploy Tonic with the new verifying key set now: until then it is Unavailable (D-232).");
  } else io.out(`no change: ${version} is already signed with ${config.signer.kid}`);
  reportRepair(c, h.repaired);
  await prune(c, h.rows, h.dirty);
  return EXIT.ok;
}

async function pruneOnly(c: Ctx): Promise<number> {
  const cur = await readPointer(c.kv, c.environment, c.config.keys);
  const h = await reconciled(c, pointerVersion(cur.state));
  reportRepair(c, h.repaired);
  await prune(c, h.rows, h.dirty, c.dryRun ? (pointerVersion(cur.state) ?? undefined) : undefined);
  return EXIT.ok;
}

/** Runs the command; returns its exit code. */
export async function run(argv: readonly string[], io: Io): Promise<number> {
  const args = parseArgs(argv);
  if (typeof args === "string") {
    io.err(`publish-profile: ${args}`);
    for (const l of USAGE) io.err(l);
    return EXIT.usage;
  }
  const { environment, mode, dryRun } = args;
  const credentials = [io.env.TONIC_PUBLISH_PRIVATE_KEY, io.env.CLOUDFLARE_KV_TOKEN].filter((s): s is string => typeof s === "string" && s.trim() !== "");
  if ((io.env.GITHUB_ACTIONS ?? "") === "true") for (const s of credentials) io.out(`::add-mask::${s}`);
  try {
    if (mode.kind === "check") {
      const doc = await readDocument(io, mode.file, credentials);
      io.out(`valid: ${doc.version}`);
      return EXIT.ok;
    }
    if ((mode.kind === "rollback" || mode.kind === "withdraw") && !isProfileVersion(mode.target)) {
      io.err(`publish-profile: --${mode.kind} needs a ProfileVersion (43 base64url characters)`);
      return EXIT.usage;
    }
    const doc = mode.kind === "publish" ? await readDocument(io, mode.file, credentials) : null;
    const config = await loadConfig(io.env, environment);
    const kv = await openNamespace({ fetch: io.fetch as Fetch, accountId: config.accountId, token: config.token, ...(io.sleep ? { sleep: io.sleep } : {}) }, `polyphony-tonic-${environment}`);
    const c: Ctx = { io, environment, dryRun, kv, config, now: io.now().toISOString() };
    if (dryRun) io.out("dry run: nothing will be written");
    if (mode.kind === "publish") return await publish(c, doc as NonNullable<typeof doc>);
    if (mode.kind === "rollback") return await rollback(c, mode.target as ProfileVersion);
    if (mode.kind === "withdraw") return await withdraw(c, mode.target as ProfileVersion);
    if (mode.kind === "rotate-key") return await rotateKey(c);
    return await pruneOnly(c);
  } catch (e) {
    if (e instanceof Refused) {
      io.err(`refused: ${e.message}`);
      return EXIT.refused;
    }
    if (e instanceof ConfigError) {
      io.err(`publish-profile: configuration: ${e.message}`);
      return EXIT.usage;
    }
    if (e instanceof KvCredentialError) {
      io.err(`KV token expired or revoked: run \`bootstrap --rotate polyphony-tonic-publish-${environment}\` (${e.step}: Cloudflare answered ${e.status}); nothing more was written`);
      return EXIT.credential;
    }
    if (e instanceof KvError) {
      io.err(`storage: ${e.message}; nothing more was written; run again to complete`);
      return EXIT.storage;
    }
    // Anything else: fixed words only, never the error's text (it may carry a request).
    io.err("publish-profile: failed unexpectedly; nothing more was written; run again to complete");
    return EXIT.storage;
  }
}
