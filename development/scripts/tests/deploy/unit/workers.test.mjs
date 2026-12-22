// INFRA-0004 (D-47, FU-105): Workers deploy through the guard, tagged with the
// commit, skipped when already live, with generated secrets put once.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { boundNameProblems, componentsFor, deployOrder, deployWorkers, listComponents, liveTagFrom, repoComponentsFor } from "../../../deploy/lib/workers.mjs";
import { readManifest, sourceFromMessage } from "../../../deploy/lib/generated.mjs";

const SHA = "a".repeat(40);
const OLD = "b".repeat(40);
const SENTINEL_PASS = "sentinel-pass-3b7c";

function fakes({ tags = {}, secrets = {} } = {}) {
  const calls = [];
  const files = [];
  const guard = (component, args) => {
    calls.push([component, ...args]);
    const i = args.indexOf("bulk");
    if (i >= 0) files.push(JSON.parse(readFileSync(args[i + 1], "utf8")));
    if (args[0] === "secret" && args[1] === "list") return { status: 0, stdout: JSON.stringify((secrets[component] ?? []).map((name) => ({ name, type: "secret_text" }))) };
    return { status: 0, stdout: "" };
  };
  const api = { liveTag: async (script) => (Object.hasOwn(tags, script) ? tags[script] : null) };
  return { calls, files, guard, api };
}

const manifest = readManifest({ workers: { fermata: [{ name: "DUPLICATE_KEY_PEPPER", kind: "random32" }] } });
const empty = readManifest({ workers: {} });

test("given no Workers, the deploy deploys nothing and says so", async () => {
  const f = fakes();
  const r = await deployWorkers({ components: [], env: "staging", sha: SHA, ...f, manifest: empty, passphrase: undefined });
  assert.deepEqual(r.deployed, []);
  assert.deepEqual(f.calls, []);
  assert.match(r.lines.join("\n"), /no Workers under edge\/workers\/: nothing to deploy/);
});

test("given a Worker whose live version carries this commit and no missing secret, it is skipped without a wrangler call that changes anything", async () => {
  const f = fakes({ tags: { "polyphony-echo-staging": SHA } });
  const r = await deployWorkers({ components: ["echo"], env: "staging", sha: SHA, ...f, manifest: empty });
  assert.deepEqual(r.skipped, ["echo"]);
  assert.deepEqual(r.deployed, []);
  assert.ok(f.calls.every((c) => c[1] === "secret" && c[2] === "list"), JSON.stringify(f.calls));
  assert.match(r.lines.join("\n"), /echo: live version already tagged/);
});

test("given an older live tag or an untagged live version, the Worker is deployed with --env and --tag", async () => {
  const f = fakes({ tags: { "polyphony-echo-staging": OLD, "polyphony-tonic-staging": "" } });
  const r = await deployWorkers({ components: ["echo", "tonic"], env: "staging", sha: SHA, ...f, manifest: empty });
  assert.deepEqual(r.deployed, ["echo", "tonic"]);
  const deploys = f.calls.filter((c) => c[1] === "deploy");
  assert.equal(deploys.length, 2);
  for (const d of deploys) {
    assert.equal(d[d.indexOf("--env") + 1], "staging");
    assert.equal(d[d.indexOf("--tag") + 1], SHA);
  }
});

test("given a first deploy, generated secrets are put once through secret bulk, then the tagged code is deployed again so the live version carries the tag", async () => {
  const f = fakes({ tags: {} });
  const r = await deployWorkers({ components: ["fermata"], env: "staging", sha: SHA, ...f, manifest });
  const verbs = f.calls.map((c) => c.slice(1, 3).join(" "));
  assert.deepEqual(verbs, ["deploy --env", "secret bulk", "deploy --env"]);
  assert.deepEqual(Object.keys(f.files[0]), ["DUPLICATE_KEY_PEPPER"]);
  assert.deepEqual(r.deployed, ["fermata"]);
  for (const [, , , file] of f.calls.filter((c) => c[2] === "bulk")) assert.equal(existsSync(file), false, "the secrets file is removed");
  assert.ok(!r.lines.join("\n").includes(f.files[0].DUPLICATE_KEY_PEPPER), "a generated value never reaches the log");
});

test("given a second run with the secrets present and the tag live, nothing changes", async () => {
  const f = fakes({ tags: { "polyphony-fermata-staging": SHA }, secrets: { fermata: ["DUPLICATE_KEY_PEPPER"] } });
  const r = await deployWorkers({ components: ["fermata"], env: "staging", sha: SHA, ...f, manifest });
  assert.deepEqual(r.deployed, []);
  assert.deepEqual(r.skipped, ["fermata"]);
});

test("given a failing wrangler call, the deploy fails and stops", async () => {
  const f = fakes();
  const guard = (c, args) => (args[0] === "deploy" ? { status: 1, stdout: "" } : f.guard(c, args));
  await assert.rejects(deployWorkers({ components: ["echo", "tonic"], env: "staging", sha: SHA, guard, api: f.api, manifest: empty }), /echo: wrangler deploy failed/);
});

test("given a manifest problem (a pair with no private row), the deploy refuses before any wrangler write", async () => {
  const f = fakes();
  const m = readManifest({ workers: { fermata: [{ name: "VERIFYING_KEYS", kind: "ed25519-public", pair: "orphan" }] } });
  await assert.rejects(deployWorkers({ components: ["fermata"], env: "production", sha: SHA, ...f, manifest: m, passphrase: SENTINEL_PASS }), /pair orphan: needs exactly one ed25519-private row/);
  assert.ok(f.calls.every((c) => c[1] === "secret" && c[2] === "list"));
});

test("given Cloudflare's deployment and version answers, the live tag is the tag of the version at 100%", () => {
  const deployments = { result: { deployments: [{ versions: [{ version_id: "v2", percentage: 100 }] }, { versions: [{ version_id: "v1", percentage: 100 }] }] } };
  assert.equal(liveTagFrom(deployments, (id) => ({ result: { metadata: { annotations: { "workers/tag": id === "v2" ? SHA : OLD } } } })), SHA);
  assert.equal(liveTagFrom({ result: { deployments: [{ versions: [{ version_id: "v2", percentage: 50 }, { version_id: "v1", percentage: 50 }] }] } }, () => ({})), "", "a split deployment counts as untagged");
  assert.equal(liveTagFrom(deployments, () => ({ result: { metadata: {} } })), "");
});

test("security (FU-105): given a bound KV, D1 or R2 resource whose real name isn't polyphony-...-<env>, it is a problem", async () => {
  const config = {
    kv_namespaces: [{ binding: "K", id: "kv1" }, { binding: "K2", id: "kv2" }],
    d1_databases: [{ binding: "D", database_name: "polyphony-fermata-staging", database_id: "d1" }],
    r2_buckets: [{ binding: "R", bucket_name: "polyphony-fugue-production" }],
  };
  const api = { kvTitle: async (id) => (id === "kv1" ? "polyphony-fermata-staging" : "other-thing"), d1Name: async () => "polyphony-fermata-production" };
  const p = await boundNameProblems({ config, env: "staging", api, component: "fermata" });
  assert.equal(p.length, 3, p.join("\n"));
  assert.match(p.join("\n"), /kv2/);
  assert.match(p.join("\n"), /d1/);
  assert.match(p.join("\n"), /polyphony-fugue-production/);
});

test("given edge/workers, the components are the directories holding a wrangler.jsonc, sorted", () => {
  const d = mkdtempSync(join(tmpdir(), "workers-"));
  for (const c of ["tonic", "echo", "notes"]) mkdirSync(join(d, c));
  writeFileSync(join(d, "tonic", "wrangler.jsonc"), "{}");
  writeFileSync(join(d, "echo", "wrangler.jsonc"), "{}");
  assert.deepEqual(listComponents(d), ["echo", "tonic"]);
  assert.deepEqual(listComponents(join(d, "missing")), []);
});

// FU-330: staging-only Workers (Echo) never reach production.
test("given a staging-only Worker, staging gets every Worker and production skips it", () => {
  const all = ["cadence", "motif-echo"];
  const list = { workers: ["motif-echo"] };
  const none = { workers: [] };
  // In deploy order: Motifs first (CAD-0002).
  assert.deepEqual(componentsFor("staging", all, list, none), { components: ["motif-echo", "cadence"], stagingOnly: [], held: [], prepare: [] });
  assert.deepEqual(componentsFor("production", all, list, none), { components: ["cadence"], stagingOnly: ["motif-echo"], held: [], prepare: [] });
});

test("security: given a staging-only name that isn't a Worker, or a malformed list, it refuses", () => {
  const none = { workers: [] };
  assert.throws(() => componentsFor("production", ["motif-echo"], { workers: ["motif-ehco"] }, none), /not a Worker under edge\/workers\/: motif-ehco/);
  assert.throws(() => componentsFor("staging", ["motif-echo"], { workers: ["motif-ehco"] }, none), /motif-ehco/);
  assert.throws(() => componentsFor("production", ["motif-echo"], {}, none), /expected/);
  assert.throws(() => componentsFor("production", ["motif-echo"], { workers: [1] }, none), /expected/);
});

test("given the repo, Echo deploys to staging and never to production (FU-330)", () => {
  const repo = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../..");
  assert.ok(repoComponentsFor(repo, "staging").components.includes("motif-echo"));
  const prod = repoComponentsFor(repo, "production");
  assert.ok(!prod.components.includes("motif-echo"));
  assert.ok(prod.stagingOnly.includes("motif-echo"));
});

// D-18 (CAD-0005): Echo is staging's test Motif, never public.
test("security: given Echo off staging-only.json, the production deploy refuses; staging deploys it, and held it reaches neither", () => {
  const all = ["cadence", "motif-echo"];
  const none = { workers: [] };
  assert.throws(() => componentsFor("production", all, none, none), /motif-echo serves local and staging only \(D-18\): staging-only.json must keep it off production/);
  assert.deepEqual(componentsFor("staging", all, none, none).components, ["motif-echo", "cadence"]);
  assert.deepEqual(componentsFor("production", all, { workers: ["motif-echo"] }, none).components, ["cadence"]);
  assert.deepEqual(componentsFor("production", all, none, { workers: ["motif-echo"] }).components, ["cadence"]);
});

// D-280, INFRA-0007: staging's mail capture store never reaches production.
test("security: given a never-production Worker that no deploy list keeps off production, the production deploy refuses; staging-only or held, it is skipped", () => {
  const all = ["cadence", "mail-capture"];
  const none = { workers: [] };
  assert.throws(() => componentsFor("production", all, none, none), /never deployed to production \(D-280\), but no deploy list keeps it off: mail-capture/);
  assert.deepEqual(componentsFor("staging", all, none, none).components, ["cadence", "mail-capture"]);
  assert.deepEqual(componentsFor("production", all, { workers: ["mail-capture"] }, none), { components: ["cadence"], stagingOnly: ["mail-capture"], held: [], prepare: [] });
  assert.deepEqual(componentsFor("production", all, none, { workers: ["mail-capture"] }), { components: ["cadence"], stagingOnly: [], held: ["mail-capture"], prepare: [] });
});

test("security: given the repo, the mail capture store deploys to staging and is skipped by production, never held and staging-only at once", () => {
  const repo = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../..");
  const staging = repoComponentsFor(repo, "staging");
  assert.ok(staging.components.includes("mail-capture"));
  assert.ok(!staging.held.includes("mail-capture"));
  const production = repoComponentsFor(repo, "production");
  assert.ok(!production.components.includes("mail-capture"));
  assert.ok(production.stagingOnly.includes("mail-capture"));
  assert.ok(!production.held.includes("mail-capture"));
});

// FUG-0003: held Workers (Fugue, until FU-360 provisions it) reach neither environment.
test("given a held Worker, staging and production both skip it and say so", () => {
  const all = ["cadence", "motif-echo", "motif-fugue"];
  const list = { workers: ["motif-echo"] };
  const held = { workers: ["motif-fugue"] };
  assert.deepEqual(componentsFor("staging", all, list, held), { components: ["motif-echo", "cadence"], stagingOnly: [], held: ["motif-fugue"], prepare: [] });
  assert.deepEqual(componentsFor("production", all, list, held), { components: ["cadence"], stagingOnly: ["motif-echo"], held: ["motif-fugue"], prepare: [] });
});

test("security: given a held name that isn't a Worker, a malformed held list, or a name on both lists, it refuses", () => {
  const all = ["motif-echo", "motif-fugue"];
  const list = { workers: ["motif-echo"] };
  for (const env of ["staging", "production"]) {
    assert.throws(() => componentsFor(env, all, list, { workers: ["motif-fuge"] }), /held\.json: not a Worker under edge\/workers\/: motif-fuge/);
    assert.throws(() => componentsFor(env, all, list, {}), /held\.json: expected/);
    // A caller that forgets the held list is refused, never treated as holding nothing.
    assert.throws(() => componentsFor(env, all, list), /held\.json: expected/);
    assert.throws(() => componentsFor(env, all, list, { workers: "motif-fugue" }), /held\.json: expected/);
    assert.throws(() => componentsFor(env, all, list, { workers: ["motif-echo"] }), /both name: motif-echo/);
  }
});

test("given the repo, Antiphon is held back from staging and production, Fugue is released (FUG-0011 PR 4), Overture is released (CAD-0005) and Repertoire is on staging only (REP-0007 PR 3)", () => {
  const repo = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../..");
  for (const env of ["staging", "production"]) {
    const r = repoComponentsFor(repo, env);
    assert.ok(r.components.includes("motif-fugue"), env);
    // ANT-0003: Antiphon is held too, until ANT-0008 adds its limits and storage ids.
    assert.ok(!r.components.includes("motif-antiphon"), env);
    // CAD-0005 (the Owner's choice, 2026-12-16): Overture leaves held.json; production serves its legal pages and assets only (the route table).
    assert.ok(r.components.includes("overture"), env);
    // REP-0007 PR 3: Repertoire is released to staging and kept off production (staging-only.json) until REP-0010.
    assert.equal(r.components.includes("motif-repertoire"), env === "staging", env);
    assert.deepEqual(r.held, ["motif-antiphon"], env);
    assert.deepEqual(r.prepare, [], env);
  }
  assert.ok(repoComponentsFor(repo, "production").stagingOnly.includes("motif-repertoire"));
  // deployOrder puts every Motif before Cadence, so Cadence's binding to Repertoire resolves on its first staging run.
  const staging = repoComponentsFor(repo, "staging").components;
  assert.ok(staging.indexOf("motif-repertoire") < staging.indexOf("cadence"), staging.join(" "));
  // FU-470, D-318: Fermata went to staging first; CAD-0005 releases it, Tonic and Cadence to production.
  for (const c of ["fermata", "motif-tonic", "cadence"]) {
    assert.ok(repoComponentsFor(repo, "staging").components.includes(c), c);
    assert.ok(repoComponentsFor(repo, "production").components.includes(c), c);
  }
});

test("given a held Worker, deployWorkers names it before the other lines and never calls wrangler for it", async () => {
  const f = fakes();
  const r = await deployWorkers({ components: [], stagingOnly: ["motif-echo"], held: ["motif-fugue"], env: "production", sha: SHA, guard: f.guard, api: f.api, manifest: empty });
  assert.deepEqual(f.calls, []);
  assert.deepEqual(r.lines, [
    "motif-fugue: held (FU-360); not deployed to production",
    "motif-echo: staging-only (FU-330); not deployed to production",
    "no other Workers: nothing to deploy to production",
  ]);
});

test("given only staging-only Workers, production deploys nothing, calls nothing and names what it skipped", async () => {
  const f = fakes();
  const r = await deployWorkers({ components: [], stagingOnly: ["motif-echo"], env: "production", sha: SHA, guard: f.guard, api: f.api, manifest: empty });
  assert.deepEqual(r.deployed, []);
  assert.deepEqual(f.calls, []);
  assert.deepEqual(r.lines, ["motif-echo: staging-only (FU-330); not deployed to production", "no other Workers: nothing to deploy to production"]);
});

test("security (INFRA-0006): given a Worker whose row asks for the Subject pepper, the pepper reaches wrangler only in the 0600 bulk file, removed at once, and never in a line", async () => {
  const f = fakes({ tags: {} });
  const modes = [];
  const guard = (c, args) => {
    const i = args.indexOf("bulk");
    if (i >= 0) modes.push(statSync(args[i + 1]).mode & 0o777);
    return f.guard(c, args);
  };
  const pepper = Buffer.alloc(32, 7).toString("base64url");
  const m = readManifest({ workers: { fermata: [{ name: "SUBJECT_PEPPER", kind: "subject-pepper" }] } });
  const r = await deployWorkers({ components: ["fermata"], env: "production", sha: SHA, guard, api: f.api, manifest: m, subjectPepper: pepper });
  assert.deepEqual(f.files, [{ SUBJECT_PEPPER: pepper }]);
  assert.deepEqual(modes, [0o600]);
  for (const [, , , file] of f.calls.filter((c) => c[2] === "bulk")) assert.equal(existsSync(file), false, "the secrets file is removed");
  assert.ok(!JSON.stringify(f.calls).includes(pepper), "the pepper is in no argument");
  assert.ok(!r.lines.join("\n").includes(pepper), "the pepper is in no line");
});

// FER-0007 PR 5 (D-330): production's Owner TOTP secret, like the pepper.
test("security: given production and the Owner TOTP row, the bootstrap's secret reaches wrangler only in the 0600 bulk file, and never in an argument or a line", async () => {
  const f = fakes({ tags: {} });
  const secret = ["GEZDGNBVGY3TQOJQ", "GEZDGNBVGY3TQOJQ"].join("");
  const m = readManifest({ workers: { fermata: [{ name: "OWNER_TOTP_SECRET", kind: "owner-totp" }] } });
  const r = await deployWorkers({ components: ["fermata"], env: "production", sha: SHA, guard: f.guard, api: f.api, manifest: m, ownerTotpSecret: secret });
  assert.deepEqual(f.files, [{ OWNER_TOTP_SECRET: secret }]);
  assert.ok(!JSON.stringify(f.calls).includes(secret), "the secret is in no argument");
  assert.ok(!r.lines.join("\n").includes(secret), "the secret is in no line");
});

// CAD-0002: a Motif is deployed before the Workers that bind it, so a fresh
// environment's service bindings name Workers that exist.
test("given Cadence and Motifs, every Motif deploys first, then the rest, each group sorted", () => {
  assert.deepEqual(deployOrder(["overture", "cadence", "motif-tonic", "motif-echo"]), ["motif-echo", "motif-tonic", "cadence", "overture"]);
  // FER-0003 PR 6, for CAD-0003 PR 2: Cadence binds FERMATA, so Fermata goes up before it.
  assert.deepEqual(deployOrder(["mail-capture", "fermata", "cadence", "motif-echo"]), ["motif-echo", "fermata", "cadence", "mail-capture"]);
  const all = ["cadence", "motif-echo", "motif-fugue", "overture"];
  const r = componentsFor("staging", all, { workers: [] }, { workers: ["motif-fugue"] });
  assert.deepEqual(r.components, ["motif-echo", "cadence", "overture"]);
});

test("given the repo, staging deploys Echo, Fugue, Repertoire and Tonic before Cadence; production deploys Fugue, Tonic, Fermata, Cadence and Overture in that order (CAD-0005, FUG-0011), never Echo (D-18), the mail capture store (D-280), Repertoire (REP-0007) or, yet, the backups (OPS-0005)", () => {
  const repo = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../..");
  const staging = repoComponentsFor(repo, "staging").components;
  for (const motif of ["motif-echo", "motif-fugue", "motif-repertoire", "motif-tonic"]) assert.ok(staging.indexOf(motif) >= 0 && staging.indexOf(motif) < staging.indexOf("cadence"), staging.join(", "));
  const production = repoComponentsFor(repo, "production");
  assert.deepEqual(production.components, ["motif-fugue", "motif-tonic", "fermata", "cadence", "overture"]);
  assert.deepEqual(production.stagingOnly, ["motif-echo", "motif-repertoire", "backup", "mail-capture"]);
});

test("given the repo's secrets manifest, Cadence holds the claims pair's private key and Cadence, Echo and Tonic each get its key set", () => {
  const repo = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../..");
  const m = readManifest(JSON.parse(readFileSync(join(repo, "development/scripts/deploy/secrets.json"), "utf8")));
  assert.deepEqual(m.workers.cadence, [
    { name: "CADENCE_SIGNING_KEY", kind: "ed25519-private", pair: "claims" },
    { name: "CADENCE_VERIFYING_KEYS", kind: "ed25519-public", pair: "claims" },
  ]);
  assert.deepEqual(m.workers["motif-echo"], [{ name: "CADENCE_VERIFYING_KEYS", kind: "ed25519-public", pair: "claims" }]);
  // TON-0005 PR 3: Tonic verifies Cadence's claims. TON-0007 PR 1 (D-351): Tonic holds its own signing pair, tonic-profile.
  assert.deepEqual(m.workers["motif-tonic"], [
    { name: "CADENCE_VERIFYING_KEYS", kind: "ed25519-public", pair: "claims" },
    { name: "TONIC_SIGNING_KEY", kind: "ed25519-private", pair: "tonic-profile" },
    { name: "PUBLISH_VERIFYING_KEYS", kind: "ed25519-public", pair: "tonic-profile" },
    // OPS-0005 (D-397): what Tonic signs its copies' index with.
    { name: "BACKUP_SIGNING_KEY", kind: "backup-signing-key" },
  ]);
});

// TON-0005 (D-328): staging's claims pair stays one pair across a failed run.
const CLAIMS_MANIFEST = readManifest({
  workers: {
    cadence: [
      { name: "CADENCE_SIGNING_KEY", kind: "ed25519-private", pair: "claims" },
      { name: "CADENCE_VERIFYING_KEYS", kind: "ed25519-public", pair: "claims" },
    ],
    "motif-echo": [{ name: "CADENCE_VERIFYING_KEYS", kind: "ed25519-public", pair: "claims" }],
  },
});

/** A Cloudflare that remembers: a tagged deploy sets the live tag, an untagged one clears it, a put secret stays. */
function liveFakes({ failBulkOn, env = "staging" } = {}) {
  const tags = {};
  const messages = {};
  const secrets = {};
  const puts = [];
  const deploys = [];
  const guard = (component, args) => {
    const script = `polyphony-${component}-${env}`;
    if (args[0] === "deploy") {
      const t = args.indexOf("--tag");
      tags[script] = t >= 0 ? args[t + 1] : "";
      messages[script] = args[args.indexOf("--message") + 1];
      deploys.push([component, t >= 0, messages[script]]);
    }
    if (args[0] === "secret" && args[1] === "bulk") {
      if (failBulkOn?.has(component)) return { status: 1, stdout: "" };
      const put = JSON.parse(readFileSync(args[2], "utf8"));
      puts.push([component, put]);
      secrets[component] = [...new Set([...(secrets[component] ?? []), ...Object.keys(put)])];
    }
    if (args[0] === "secret" && args[1] === "list") return { status: 0, stdout: JSON.stringify((secrets[component] ?? []).map((name) => ({ name, type: "secret_text" }))) };
    return { status: 0, stdout: "" };
  };
  const api = { liveTag: async (script) => (Object.hasOwn(tags, script) ? tags[script] : null), liveSource: async (script) => sourceFromMessage(messages[script]) };
  return { guard, api, tags, messages, secrets, puts, deploys };
}

test("security: given a staging run whose secret write fails on Cadence after Echo got the pair, a re-run of the same commit writes the pair to both again", async () => {
  const f = liveFakes({ failBulkOn: new Set(["cadence"]) });
  const run = () => deployWorkers({ components: ["motif-echo", "cadence"], env: "staging", sha: SHA, guard: f.guard, api: f.api, manifest: CLAIMS_MANIFEST, passphrase: SENTINEL_PASS });
  await assert.rejects(run(), /cadence: wrangler secret bulk failed/);
  assert.equal(f.tags["polyphony-motif-echo-staging"], SHA);
  assert.notEqual(f.tags["polyphony-cadence-staging"], SHA, "a Worker whose secrets weren't written doesn't carry the commit's tag");
  f.puts.length = 0;
  const g = liveFakes();
  Object.assign(g.tags, f.tags);
  const rerun = await deployWorkers({ components: ["motif-echo", "cadence"], env: "staging", sha: SHA, guard: g.guard, api: g.api, manifest: CLAIMS_MANIFEST, passphrase: SENTINEL_PASS });
  assert.deepEqual(rerun.deployed, ["motif-echo", "cadence"]);
  assert.deepEqual(g.puts.map(([c]) => c), ["motif-echo", "cadence"]);
  const x = (s) => JSON.parse(s).x ?? JSON.parse(s).keys[0].x;
  assert.equal(x(g.puts[0][1].CADENCE_VERIFYING_KEYS), x(g.puts[1][1].CADENCE_SIGNING_KEY));
});

// FUG-0011 PR 1 (D-388): production's claims pair is derived from its seed, so it behaves as staging's does.
const PRODUCTION_CLAIMS = readManifest({
  workers: {
    cadence: [
      { name: "CADENCE_SIGNING_KEY", kind: "ed25519-private", pair: "claims" },
      { name: "CADENCE_VERIFYING_KEYS", kind: "ed25519-public", pair: "claims" },
    ],
    "motif-tonic": [{ name: "CADENCE_VERIFYING_KEYS", kind: "ed25519-public", pair: "claims" }],
  },
});
const SEED = Buffer.alloc(32, 0x31).toString("base64url");

test("security: given a production run that stops after Tonic (Motifs first) took the new pair and before Cadence did, an approved re-run of the same commit writes the same pair to both", async () => {
  const f = liveFakes({ failBulkOn: new Set(["cadence"]), env: "production" });
  const run = (g) => deployWorkers({ components: ["motif-tonic", "cadence"], env: "production", sha: SHA, guard: g.guard, api: g.api, manifest: PRODUCTION_CLAIMS, claimsSeed: SEED });
  await assert.rejects(run(f), /cadence: wrangler secret bulk failed/);
  assert.deepEqual(f.puts.map(([c]) => c), ["motif-tonic"], "Tonic holds the new verifier; Cadence still signs with the old key");
  assert.equal(f.tags["polyphony-motif-tonic-production"], SHA);
  assert.notEqual(f.tags["polyphony-cadence-production"], SHA);
  const g = liveFakes({ env: "production" });
  Object.assign(g.tags, f.tags);
  Object.assign(g.messages, f.messages);
  Object.assign(g.secrets, f.secrets, { cadence: ["CADENCE_SIGNING_KEY", "CADENCE_VERIFYING_KEYS"] });
  const rerun = await run(g);
  assert.deepEqual(rerun.deployed, ["motif-tonic", "cadence"], "no Worker is skipped: Cadence isn't tagged, so the pair goes to every user");
  const x = (s) => JSON.parse(s).x ?? JSON.parse(s).keys[0].x;
  const byC = Object.fromEntries(g.puts);
  assert.equal(x(byC["motif-tonic"].CADENCE_VERIFYING_KEYS), x(byC.cadence.CADENCE_SIGNING_KEY));
  assert.equal(byC["motif-tonic"].CADENCE_VERIFYING_KEYS, f.puts[0][1].CADENCE_VERIFYING_KEYS, "the same pair as the stopped run's");
});

test("security: given production's derived pair, its private value and each half are masked before any wrangler call that deploys or writes", async () => {
  const order = [];
  const f = fakes();
  const guard = (c, args) => (order.push(`guard ${args[0]} ${args[1] ?? ""}`), f.guard(c, args));
  await deployWorkers({ components: ["motif-tonic", "cadence"], env: "production", sha: SHA, guard, api: f.api, manifest: PRODUCTION_CLAIMS, claimsSeed: SEED, mask: (v) => order.push(`mask ${v}`) });
  const firstWrite = order.findIndex((l) => /^guard (deploy|secret bulk)/.test(l));
  const masked = order.slice(0, firstWrite).filter((l) => l.startsWith("mask ")).map((l) => l.slice(5));
  const [cadence] = f.files.filter((p) => p.CADENCE_SIGNING_KEY);
  assert.ok(masked.includes(JSON.parse(cadence.CADENCE_SIGNING_KEY).d), "d is masked");
  assert.ok(masked.includes(cadence.CADENCE_SIGNING_KEY));
  for (const p of f.files) assert.ok(masked.includes(p.CADENCE_VERIFYING_KEYS));
  assert.ok(!masked.includes(SEED), "the seed itself is masked by the job's first step, not here");
});

test("security: given production without its claims seed, the deploy refuses before any wrangler call that deploys or writes, naming the variable only", async () => {
  const f = fakes();
  await assert.rejects(
    deployWorkers({ components: ["motif-tonic", "cadence"], env: "production", sha: SHA, guard: f.guard, api: f.api, manifest: PRODUCTION_CLAIMS, passphrase: SENTINEL_PASS }),
    /generated secrets: pair claims: .*POLYPHONY_CLAIMS_SEED/,
  );
  assert.ok(!f.calls.some((c) => c[1] === "deploy" || c[2] === "bulk"), JSON.stringify(f.calls));
});

test("given a deploy that writes secrets, the version before the write carries no tag and the one after carries the commit's", async () => {
  const f = fakes({ tags: {} });
  await deployWorkers({ components: ["fermata"], env: "staging", sha: SHA, ...f, manifest });
  const deploys = f.calls.filter((c) => c[1] === "deploy");
  assert.equal(deploys[0].includes("--tag"), false);
  assert.equal(deploys[1][deploys[1].indexOf("--tag") + 1], SHA);
});

// FER-0007 PR 6a/6b (FU-703, FU-605): the source fingerprint in the tagged version's message.
// Synthetic 160-bit base32 secrets, built in parts so the secrets scan never takes them for keys.
const TOTP_A = ["GEZDGNBVGY3TQOJQ", "GEZDGNBVGY3TQOJQ"].join("");
const TOTP_B = ["JBSWY3DPEHPK3PXP", "JBSWY3DPEHPK3PXP"].join("");
const SOURCED_MANIFEST = readManifest({
  workers: {
    fermata: [{ name: "OWNER_TOTP_SECRET", kind: "owner-totp" }, { name: "LINK_PEPPER", kind: "random32" }],
    "motif-echo": [{ name: "ECHO_PEPPER", kind: "random32" }],
  },
});

test("given a sourced row, only the tagged deploy after the secrets carries `src:`, a same-commit re-run or a rotated passphrase deploys nothing, and a rotated Owner TOTP secret puts only the sourced rows again", async () => {
  const f = liveFakes();
  const masked = [];
  const go = (ownerTotpSecret, passphrase = SENTINEL_PASS) => deployWorkers({ components: ["fermata", "motif-echo"], env: "staging", sha: SHA, guard: f.guard, api: f.api, manifest: SOURCED_MANIFEST, passphrase, ownerTotpSecret, mask: (v) => masked.push(v) });
  const first = await go(TOTP_A);
  assert.deepEqual(first.deployed, ["fermata", "motif-echo"]);
  const fermataDeploys = f.deploys.filter(([c]) => c === "fermata");
  assert.deepEqual(fermataDeploys.map(([, tagged, m]) => [tagged, / src:/.test(m)]), [[false, false], [true, true]]);
  assert.doesNotMatch(f.messages["polyphony-motif-echo-staging"], / src:/, "a Worker with no sourced rows writes none");
  const fp = sourceFromMessage(f.messages["polyphony-fermata-staging"]);
  assert.ok(fp);
  assert.deepEqual(masked, [fp], "each fingerprint is masked before any deploy");
  assert.ok(first.lines.every((l) => !l.includes(fp)), "no line holds the fingerprint");

  f.puts.length = 0;
  f.deploys.length = 0;
  const again = await go(TOTP_A);
  assert.deepEqual(again.deployed, []);
  assert.deepEqual(f.puts, []);
  // FER-0012 (D-374): a staging passphrase rotation leaves the Owner's TOTP secret alone.
  const newPass = await go(TOTP_A, `${SENTINEL_PASS}-rotated`);
  assert.deepEqual(newPass.deployed, []);
  assert.deepEqual(f.puts, []);

  const rotated = await go(TOTP_B);
  assert.deepEqual(rotated.deployed, ["fermata"]);
  assert.deepEqual(f.puts.map(([c, put]) => [c, Object.keys(put)]), [["fermata", ["OWNER_TOTP_SECRET"]]]);
  assert.notEqual(sourceFromMessage(f.messages["polyphony-fermata-staging"]), fp);
});

test("security: given a run that fails between the untagged deploy and the tagged one, the Worker is left with no fingerprint and a same-commit re-run puts its sourced rows again, and only its", async () => {
  const f = liveFakes();
  const go = () => deployWorkers({ components: ["fermata", "motif-echo"], env: "staging", sha: SHA, guard: f.guard, api: f.api, manifest: SOURCED_MANIFEST, passphrase: SENTINEL_PASS, ownerTotpSecret: TOTP_A });
  await go();
  f.puts.length = 0;
  // The Owner TOTP secret changes, and the next run's secret write fails on Fermata.
  const failing = liveFakes({ failBulkOn: new Set(["fermata"]) });
  Object.assign(failing.tags, f.tags);
  Object.assign(failing.messages, f.messages);
  Object.assign(failing.secrets, f.secrets);
  const rotated = () => deployWorkers({ components: ["fermata", "motif-echo"], env: "staging", sha: SHA, guard: failing.guard, api: failing.api, manifest: SOURCED_MANIFEST, passphrase: SENTINEL_PASS, ownerTotpSecret: TOTP_B });
  await assert.rejects(rotated(), /fermata: wrangler secret bulk failed/);
  assert.equal(sourceFromMessage(failing.messages["polyphony-fermata-staging"]), null, "the untagged deploy left no fingerprint");
  const g = liveFakes();
  Object.assign(g.tags, failing.tags);
  Object.assign(g.messages, failing.messages);
  Object.assign(g.secrets, failing.secrets);
  const rerun = await deployWorkers({ components: ["fermata", "motif-echo"], env: "staging", sha: SHA, guard: g.guard, api: g.api, manifest: SOURCED_MANIFEST, passphrase: SENTINEL_PASS, ownerTotpSecret: TOTP_B });
  assert.deepEqual(rerun.deployed, ["fermata"]);
  assert.deepEqual(g.puts.map(([c, put]) => [c, Object.keys(put)]), [["fermata", ["OWNER_TOTP_SECRET"]]]);
});
