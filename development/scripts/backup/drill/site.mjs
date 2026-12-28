// A scratch copy of the site on this machine: the repo's own
// Workers in workerd, configured as the deploy configures them
// (environments/lib/rules.mjs) with the secrets the deploy would make
// (deploy/lib/generated.mjs), over empty local stores.
//
// It listens on 127.0.0.1 only. Every request a Worker makes to the outside
// is refused, no cron runs unless asked, and nothing here holds a Cloudflare
// credential. The stores live under `dir`, which the caller deletes.
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Miniflare, Response, convertV4MiniflareOptions } from "../../../../edge/workers/backup/scripts/local-workers.ts";
import { dryRunBundle } from "../../edge/bundle.mjs";
import { planGenerated, randomTotpSecret, readManifest } from "../../deploy/lib/generated.mjs";
import { readJsonc } from "../../environments/lib/jsonc.mjs";
import { readRepertoireConfig, repertoireSourcesFrom } from "../../environments/lib/repertoire.mjs";
import { deployConfigGaps } from "../../environments/lib/rules.mjs";

export const REPO = join(dirname(fileURLToPath(import.meta.url)), "../../../..");
const EDGE = join(REPO, "edge");
/** What serves the site; `backup` has nothing to do in a scratch copy. */
export const WORKERS = Object.freeze(["fermata", "cadence", "motif-fugue", "motif-repertoire", "motif-tonic", "overture"]);

const read = (path) => readFileSync(join(REPO, path), "utf8");
/** Its tests name these folders themselves, so a new migration runs them (affected.py). */
export const migrationsDir = (component) => join(EDGE, "workers", component, "migrations");

/** Builds every Worker as a release does. Nothing is uploaded. */
export function buildWorkers(out, environment) {
  for (const c of WORKERS) dryRunBundle(EDGE, join(EDGE, "workers", c), join(out, c), environment);
}

function modulesOf(dir) {
  const entry = readdirSync(dir).find((f) => /^index\.m?js$/.test(f));
  if (entry === undefined) throw new Error(`no bundle in ${dir}`);
  const files = (type, ending) => readdirSync(dir).filter((f) => f.endsWith(ending)).map((f) => ({ type, path: join(dir, f) }));
  return [{ type: "ESModule", path: join(dir, entry) }, ...files("CompiledWasm", ".wasm"), ...files("Data", ".bin")];
}

// The front door: the route table's three owners, and, for this process alone
// (it knows the key), one call on a Worker's entrypoint.
const FRONT = `export default { async fetch(request, env) {
  const { pathname, hostname } = new URL(request.url);
  // No other name may lead here, such as one a web page points at this machine.
  if (hostname !== "127.0.0.1") return new Response("Not found.\\n", { status: 404 });
  if (pathname === "/__drill") {
    if (request.headers.get("x-drill-key") !== env.KEY) return new Response("Not found.\\n", { status: 404 });
    const { to, method, args } = await request.json();
    if (method === "reach") return Response.json({ answer: await (await fetch(args[0])).text() });
    if (method === "copy") {
      const next = await env[to].copy(...args);
      const files = [];
      for (;;) {
        const n = await next();
        if (n.failed !== undefined) return Response.json({ failed: n.failed });
        if (n.done) return Response.json({ files });
        files.push([n.file.path, n.file.bytes.toBase64()]);
      }
    }
    const answer = await env[to][method](...args);
    return Response.json({ answer });
  }
  const to = /^\\/(mcp|\\.well-known\\/oauth-protected-resource)/.test(pathname) ? env.CADENCE : /^\\/(oauth|\\.well-known\\/(oauth-authorization-server|openid-configuration))/.test(pathname) ? env.FERMATA : env.OVERTURE;
  // The Workers answer for the site's own https address only, so they are asked by it, and a redirect to it stays here.
  const r = await to.fetch(new Request(env.ORIGIN + request.url.slice(new URL(request.url).origin.length), request), { redirect: "manual" });
  const location = r.headers.get("location");
  if (!location?.startsWith(env.ORIGIN + "/")) return r;
  const headers = new Headers(r.headers);
  headers.set("location", location.slice(env.ORIGIN.length));
  return new Response(r.body, { status: r.status, headers });
} };`;

/** The environment's storage ids, made up: a restored copy must never be taken for the store it came from. */
const STORAGE = { d1: Object.fromEntries(["fermata", "fugue", "repertoire"].map((c, i) => [c, `00000000-0000-4000-8000-0000000d0${i + 1}00`.slice(0, 36)])), kv: Object.fromEntries(["fermata", "tonic", "overture"].map((c, i) => [c, `000000000000400080000000000d0${i + 1}00`])) };

/** What any request to the outside gets. */
export const NOTHING_OUT = "This scratch copy reaches nothing outside.\n";

/** Each Worker's settings, filled by the deploy's own rules, or every gap in one error. */
export function settingsFor({ environment, vars, commit }) {
  const hosts = { staging: { host: vars.POLYPHONY_STAGING_HOST, zone: vars.POLYPHONY_STAGING_ZONE }, production: { host: vars.POLYPHONY_PRODUCTION_HOST, zone: vars.POLYPHONY_PRODUCTION_ZONE } };
  const facts = {
    ownerSubjectId: vars.POLYPHONY_OWNER_SUBJECT_ID,
    lifetimes: vars.POLYPHONY_FERMATA_LIFETIMES,
    signInLimits: vars.POLYPHONY_FERMATA_SIGN_IN_LIMITS,
    grantLimit: vars.POLYPHONY_CADENCE_GRANT_LIMIT,
    pageLimit: vars.POLYPHONY_CADENCE_PAGE_LIMIT,
    healthPolicy: vars.POLYPHONY_CADENCE_HEALTH_POLICY,
    oauthLimit: vars.POLYPHONY_FERMATA_OAUTH_LIMIT,
    tonicFrame: vars.POLYPHONY_TONIC_FRAME,
    serverName: vars.POLYPHONY_MCP_SERVER_NAME,
    siteName: vars.POLYPHONY_SITE_NAME,
    ownerDisplayName: vars.POLYPHONY_OWNER_DISPLAY_NAME,
    overtureSite: vars.POLYPHONY_OVERTURE_SITE,
    turnstileSitekey: vars.TURNSTILE_SITEKEY,
    overtureChat: vars.POLYPHONY_OVERTURE_CHAT,
    overtureTurnstileSitekey: vars.TURNSTILE_SITEKEY,
    liveComponents: JSON.stringify(WORKERS),
    contentLicence: vars.POLYPHONY_CONTENT_LICENCE,
    licenceHolder: vars.POLYPHONY_LICENCE_HOLDER,
    licenceRequestPointer: vars.POLYPHONY_LICENCE_REQUEST_POINTER,
    fugueConfig: vars.POLYPHONY_FUGUE_CONFIG,
    storage: STORAGE,
    backupRecipients: vars.POLYPHONY_BACKUP_RECIPIENTS,
    backupVerifyingKeys: vars.POLYPHONY_BACKUP_VERIFYING_KEYS,
    commit,
  };
  const gaps = [];
  const settings = {};
  for (const c of WORKERS) {
    const config = readJsonc(read(`edge/workers/${c}/wrangler.jsonc`));
    if (!config.ok) throw new Error(`${c}: its wrangler.jsonc doesn't read`);
    const filled = deployConfigGaps(c, environment, config.value, hosts, facts);
    if (filled.ok) settings[c] = { ...filled.value.env[environment], compatibility_date: config.value.compatibility_date, exports: config.value.exports };
    else gaps.push(...filled.reasons.map((r) => `${c}: ${r}`));
  }
  if (gaps.length > 0) throw new Error(`the site's settings have gaps:\n  ${gaps.join("\n  ")}`);
  return settings;
}

/** The secrets a deploy makes for new Workers, with `restored` (by Worker) in the place of any it holds. */
export function secretsFor({ environment, vars, restored = {}, ownerEmail, subjectPepper, signingRoot }) {
  const manifest = readManifest(JSON.parse(read("development/scripts/deploy/secrets.json")));
  const made = planGenerated({
    manifest,
    env: environment,
    deployed: [...WORKERS],
    claimsSeed: randomBytes(32).toString("base64url"),
    passphrase: randomBytes(32).toString("base64url"),
    subjectPepper,
    ownerEmail,
    ownerTotpSecret: randomTotpSecret(),
    turnstileSecrets: { fermata: vars.TURNSTILE_SECRET, overture: vars.TURNSTILE_SECRET },
    repertoireConfig: readRepertoireConfig(vars.LIBRARY_CONFIG, repertoireSourcesFrom(vars), environment),
    backupSigningRoot: signingRoot,
  });
  if (made.problems.length > 0) throw new Error(`the site's secrets have gaps:\n  ${made.problems.join("\n  ")}`);
  const out = Object.fromEntries(WORKERS.map((c) => [c, { ...made.put[c], ...restored[c] }]));
  // A pair's public half follows its restored private half, as the deploy would have to do it.
  for (const [c, priv, pub] of [["motif-tonic", "TONIC_SIGNING_KEY", "PUBLISH_VERIFYING_KEYS"], ["motif-fugue", "FUGUE_INDEX_SIGNING_KEY", "FUGUE_INDEX_VERIFYING_KEYS"]]) {
    const { kty, crv, kid, x } = JSON.parse(out[c][priv]);
    out[c][pub] = JSON.stringify({ keys: [{ kty, crv, kid, x }] });
  }
  return out;
}

const byName = (list, value) => Object.fromEntries((list ?? []).map((b) => [b.binding ?? b.name, value(b)]));

function workerOptions(component, dir, s, secrets) {
  const assets = s.assets === undefined ? {} : { assets: { directory: join(EDGE, "workers", component, s.assets.directory), binding: s.assets.binding, routerConfig: { invoke_user_worker_ahead_of_assets: true, has_user_worker: true }, assetConfig: { html_handling: s.assets.html_handling, not_found_handling: s.assets.not_found_handling } } };
  return {
    name: s.name,
    modulesRoot: dir,
    modules: modulesOf(dir),
    compatibilityDate: s.compatibility_date,
    compatibilityFlags: s.compatibility_flags ?? [],
    bindings: { ...s.vars, ...secrets },
    d1Databases: byName(s.d1_databases, (b) => b.database_id),
    kvNamespaces: byName(s.kv_namespaces, (b) => b.id),
    r2Buckets: byName(s.r2_buckets, (b) => `drill-${b.bucket_name}`),
    queueProducers: byName(s.queues?.producers, (b) => `drill-${b.queue}`),
    serviceBindings: byName(s.services, (b) => ({ name: b.service, entrypoint: b.entrypoint })),
    durableObjects: byName(s.durable_objects?.bindings, (b) => ({ className: b.class_name, useSQLite: true })),
    ratelimits: byName(s.ratelimits, (b) => ({ namespace_id: b.namespace_id, simple: b.simple })),
    ...assets,
  };
}

/**
 * Starts the site. -> { url, call(to, method, ...args), copy(component, set),
 * stores(component), probe(), refused(), stop() }.
 */
export async function startSite({ environment, bundles, dir, vars, secrets, commit, port = 0, log = () => {} }) {
  const settings = settingsFor({ environment, vars, commit });
  const key = randomBytes(24).toString("base64url");
  let refused = 0;
  const outbound = () => {
    refused += 1;
    return new Response(NOTHING_OUT, { status: 503 });
  };
  const name = (c) => settings[c].name;
  const has = (c, entrypoint) => ({ name: name(c), entrypoint });
  const mf = new Miniflare(convertV4MiniflareOptions({
    host: "127.0.0.1",
    port,
    resourcePersistencePath: dir,
    resourceTmpPath: `${dir}-tmp`,
    telemetry: { enabled: false },
    // Neither page that would show or start anything beyond the site itself.
    unsafeLocalExplorer: false,
    unsafeTriggerHandlers: false,
    cf: false,
    handleStructuredLogs: (l) => log(`${l.level} ${l.message}
`),
    workers: [
      {
        name: "drill-front",
        modules: true,
        script: FRONT,
        compatibilityDate: "2026-12-01",
        bindings: { KEY: key, ORIGIN: `https://${vars[`POLYPHONY_${environment.toUpperCase()}_HOST`]}` },
        serviceBindings: {
          OVERTURE: name("overture"), CADENCE: name("cadence"), FERMATA: name("fermata"),
          LOCKDOWN: has("fermata", "TokenAuthority"), CHAT: has("cadence", "PublicChat"),
          TONIC: has("motif-tonic", "TonicMotif"), FUGUE: has("motif-fugue", "FugueMotif"), REPERTOIRE: has("motif-repertoire", "RepertoireMotif"),
          "copy-fermata": has("fermata", "Backup"), "copy-motif-tonic": has("motif-tonic", "Backup"), "copy-motif-fugue": has("motif-fugue", "Backup"), "copy-motif-repertoire": has("motif-repertoire", "Backup"),
        },
      },
      ...WORKERS.map((c) => workerOptions(c, join(bundles, c, "out"), settings[c], secrets[c])),
    ].map((w) => ({ ...w, outboundService: outbound })),
  }));
  try {
    await mf.ready;
  } catch (e) {
    await mf.dispose().catch(() => {});
    throw e;
  }
  const post = async (body) => {
    const r = await mf.dispatchFetch("http://127.0.0.1/__drill", { method: "POST", headers: { "x-drill-key": key }, body: JSON.stringify(body) });
    if (!r.ok) throw new Error(`the scratch site answered ${r.status} to its own call`);
    return r.json();
  };
  return {
    url: String(await mf.ready).replace(/\/$/, ""),
    get: async (path, init = {}) => {
      const r = await mf.dispatchFetch(`http://127.0.0.1${path}`, { ...init, redirect: "manual" });
      return { status: r.status, text: await r.text() };
    },
    call: async (to, method, ...args) => (await post({ to, method, args })).answer,
    /** What a Worker here gets when it asks for `address`. */
    reach: async (address) => (await post({ method: "reach", args: [address] })).answer,
    copy: async (component, set) => {
      const r = await post({ to: `copy-${component}`, method: "copy", args: [set] });
      if (r.failed !== undefined) throw new Error(`${component}: ${r.failed}`);
      return r.files.map(([path, bytes]) => ({ path, bytes: new Uint8Array(Buffer.from(bytes, "base64")) }));
    },
    /** A store's binding, by the kind and binding name its declaration gives. */
    store: (component, { kind, binding }) => (kind === "d1" ? mf.getD1Database(binding, name(component)) : kind === "kv" ? mf.getKVNamespace(binding, name(component)) : mf.getR2Bucket(binding, name(component))),
    /** One probe run, which production's cron makes every minute: without it Cadence knows no Motif. */
    probe: async () => (await mf.getWorker(name("cadence"))).scheduled({ cron: "* * * * *" }),
    refused: () => refused,
    stop: () => mf.dispose(),
  };
}

/** What building the Workers needs and a fresh clone lacks, each with its command. */
export function buildGaps() {
  const gaps = [];
  if (!existsSync(join(EDGE, "node_modules/.bin/wrangler"))) gaps.push("the edge packages aren't installed: development/scripts/check.sh --only fetch");
  if (["counterpoint", "fugue", "repertoire"].some((p) => !existsSync(join(EDGE, "packages", p, "src/generated")))) gaps.push("the WASM isn't built: development/scripts/check.sh --only tools --only edge-wasm");
  return gaps;
}
