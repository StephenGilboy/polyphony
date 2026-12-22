// Names, configs and small helpers for the kit. Every name starts with
// "segue-spike-", and teardown touches only the names listed here.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const kitDir = join(dirname(fileURLToPath(import.meta.url)), "..");
export const runDir = join(kitDir, ".run");
export const WORKERS = { collector: "segue-spike-collector", service: "segue-spike-service", copies: "segue-spike-copies", segue: "segue-spike-segue" };
export const DATABASES = { one: "segue-spike-one", two: "segue-spike-two", spare: "segue-spike-spare" };
export const BUCKETS = { files: "segue-spike-files", copies: "segue-spike-copies" };
export const LOCK_RULE = "segue-spike-lock";

export function refuseCi() {
  if (process.env.CI || process.env.GITHUB_ACTIONS) throw new Error("this kit never runs on CI; the Owner runs it from their own machine");
}
export const statePath = join(runDir, "state.json");
export const readState = () => (existsSync(statePath) ? JSON.parse(readFileSync(statePath, "utf8")) : null);
export function writeState(state) {
  mkdirSync(runDir, { recursive: true, mode: 0o700 });
  writeFileSync(statePath, JSON.stringify(state, null, 2), { mode: 0o600 });
}
export const forgetRun = () => rmSync(runDir, { recursive: true, force: true });

export const wranglerBin = join(kitDir, "node_modules/.bin/wrangler");
export const wranglerEnv = (account) => ({
  ...process.env, WRANGLER_SEND_METRICS: "false", NO_COLOR: "1", ...(account ? { CLOUDFLARE_ACCOUNT_ID: account } : {}),
});
export const wrangler = (account, args, opts = {}) =>
  execFileSync(wranglerBin, args, { cwd: runDir, env: wranglerEnv(account), encoding: "utf8", stdio: ["pipe", "pipe", "pipe"], ...opts });

// Cloudflare's API with the sign-in wrangler already holds. The token stays
// in memory and is never printed.
let token;
export async function api(account, method, path, body) {
  if (!token) {
    const out = wrangler(account, ["auth", "token", "--json"]);
    const found = JSON.parse(out.slice(out.indexOf("{")));
    token = found.token;
    if (!token) throw new Error("wrangler has no usable sign-in: run `wrangler login`");
  }
  const r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}${path}`, {
    method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: body && JSON.stringify(body),
  });
  const answer = await r.json().catch(() => ({}));
  if (!r.ok || answer.success === false) {
    const e = new Error(`${method} ${path.replace(/[0-9a-f-]{32,36}/g, "<id>")}: ${r.status} ${JSON.stringify(answer.errors ?? "")}`);
    e.status = r.status;
    throw e;
  }
  return answer.result;
}

const b64 = (buf) => Buffer.from(buf).toString("base64");
export async function makeKeys() {
  const box = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const sign = await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"]);
  const random = () => b64(crypto.getRandomValues(new Uint8Array(32)));
  return {
    runKey: random(), serviceKey: random(), runId: crypto.randomUUID().slice(0, 8),
    copyPublic: b64(await crypto.subtle.exportKey("raw", box.publicKey)),
    copyPrivate: b64(await crypto.subtle.exportKey("pkcs8", box.privateKey)),
    signPrivate: b64(await crypto.subtle.exportKey("pkcs8", sign.privateKey)),
    signPublic: b64(await crypto.subtle.exportKey("raw", sign.publicKey)),
  };
}

export async function openCopy(text, keys) {
  const enc = new TextEncoder();
  const bin = (s) => Buffer.from(s, "base64");
  const { body, sig } = JSON.parse(text);
  const verifyKey = await crypto.subtle.importKey("raw", bin(keys.signPublic), "Ed25519", false, ["verify"]);
  if (!(await crypto.subtle.verify("Ed25519", verifyKey, bin(sig), enc.encode(body)))) throw new Error("the copy's signature is wrong");
  const box = JSON.parse(body);
  const mine = await crypto.subtle.importKey("pkcs8", bin(keys.copyPrivate), { name: "ECDH", namedCurve: "P-256" }, false, ["deriveBits"]);
  const theirs = await crypto.subtle.importKey("raw", bin(box.epk), { name: "ECDH", namedCurve: "P-256" }, false, []);
  const bits = await crypto.subtle.deriveBits({ name: "ECDH", public: theirs }, mine, 256);
  const hkdf = await crypto.subtle.importKey("raw", bits, "HKDF", false, ["deriveKey"]);
  const key = await crypto.subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt: new Uint8Array(32), info: enc.encode("segue-spike-copy") }, hkdf, { name: "AES-GCM", length: 256 }, false, ["decrypt"]);
  return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: bin(box.iv) }, key, bin(box.data))));
}

// Writes one config per Worker into .run/. Secrets go in separate files.
export function writeConfigs({ keys, dbIds, origins, local }) {
  mkdirSync(runDir, { recursive: true, mode: 0o700 });
  const base = { compatibility_date: "2026-12-01", preview_urls: false, observability: { enabled: false } };
  const db = (binding, slot) => ({ binding, database_name: DATABASES[slot], database_id: dbIds[slot] });
  const outside = (name, role) => ({
    ...base, name, main: "../workers/outside.js", workers_dev: true, vars: { ROLE: role, COLLECTOR: origins.collector ?? "" },
    durable_objects: { bindings: [{ name: "LEDGER", class_name: "Ledger" }] }, migrations: [{ tag: "v1", new_sqlite_classes: ["Ledger"] }],
  });
  const configs = {
    collector: outside(WORKERS.collector, "collector"),
    service: outside(WORKERS.service, "service"),
    copies: {
      ...base, name: WORKERS.copies, main: "../workers/copies.js", workers_dev: false, vars: { COPY_PUBLIC_KEY: keys.copyPublic },
      d1_databases: [db("DB_ONE", "one"), db("DB_TWO", "two")],
      r2_buckets: [{ binding: "FILES", bucket_name: BUCKETS.files }, { binding: "COPIES_BUCKET", bucket_name: BUCKETS.copies }],
    },
    segue: {
      ...base, name: WORKERS.segue, main: "../workers/segue.js", workers_dev: true, vars: { RUN_ID: keys.runId },
      compatibility_flags: ["enable_ctx_exports", "global_fetch_strictly_public"],
      rules: [{ type: "Text", globs: ["**/*.txt"], fallthrough: true }, { type: "Data", globs: ["**/*.bin"], fallthrough: true }],
      worker_loaders: [{ binding: "LOADER" }],
      d1_databases: [db("DB_ONE", "one"), db("DB_TWO", "two"), db("DB_SPARE", "spare")],
      r2_buckets: [{ binding: "FILES", bucket_name: BUCKETS.files }],
      services: [{ binding: "COPIES", service: WORKERS.copies }],
      durable_objects: { bindings: [{ name: "REGISTRY", class_name: "Registry" }] }, migrations: [{ tag: "v1", new_sqlite_classes: ["Registry"] }],
    },
  };
  const secrets = {
    collector: { RUN_KEY: keys.runKey }, service: { RUN_KEY: keys.runKey, SERVICE_KEY: keys.serviceKey },
    copies: { COPY_SIGNING_KEY: keys.signPrivate }, segue: { RUN_KEY: keys.runKey, SERVICE_KEY: keys.serviceKey },
  };
  for (const [part, config] of Object.entries(configs)) {
    // Locally wrangler has no secrets file, so the made-up values go in as vars.
    if (local) config.vars = { ...config.vars, ...secrets[part] };
    writeFileSync(join(runDir, `${part}.json`), JSON.stringify(config, null, 2), { mode: 0o600 });
    writeFileSync(join(runDir, `${part}.secrets.json`), JSON.stringify(secrets[part]), { mode: 0o600 });
  }
}
