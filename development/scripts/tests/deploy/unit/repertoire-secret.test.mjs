// REP-0007 PR 1: Repertoire's Library config reaches the staging deploy
// privately. The repertoire-config kind puts the composed config into
// Repertoire's REPERTOIRE_CONFIG Worker secret (never a var); it is sourced,
// so a changed config is put again and the same one isn't; Repertoire's
// version message carries a *keyed* fingerprint (a guessed term list can't be
// confirmed from it) while every other Worker's stays as it was; a run that
// deploys Repertoire without a sound config stops before anything runs; a
// production run, with Repertoire off production, is as before. No output
// holds a private term.
import { PRIVATE_CONFIG } from "../../../environments/lib/guard.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, createHmac, hkdfSync } from "node:crypto";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { KINDS, LABELS, PRODUCTION_LABELS, SOURCE_KEY_LABELS, SOURCE_LABEL, keyedSourceFingerprint, planGenerated, readManifest, repertoireConfigProblems, sourceFingerprint, sourceFingerprintKey, sourceFromMessage } from "../../../deploy/lib/generated.mjs";
import { deployWorkers } from "../../../deploy/lib/workers.mjs";
import { HELD_BACK, JOBS, childEnv, derivedMasks, missingFor, optionalSecretNames, secretNames } from "../../../deploy/lib/config.mjs";
import { REPERTOIRE_CONFIG_VAR, readRepertoireConfig, repertoireMasks } from "../../../environments/lib/repertoire.mjs";
import { LICENCE, LIBRARY, PLANTED, library } from "../../environments/unit/repertoire-fixture.mjs";

// The backup signing root (OPS-0005), well-formed, made here so no file holds one.
const SIGNING_ROOT = Buffer.alloc(32, 0x22).toString("base64url");

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../..");
const PASS = "staging-passphrase-for-tests-only";
const SHA = "a".repeat(40);
const SEED = Buffer.alloc(32, 7).toString("base64url");
const TOTP = ["GEZDGNBVGY3TQOJQ", "GEZDGNBVGY3TQOJQ"].join("");
const gen = { random: (n) => Buffer.alloc(n, 9), ed25519: () => ({ kty: "OKP", crv: "Ed25519", x: "x".repeat(43), d: "d".repeat(43) }) };

const REAL = readManifest(JSON.parse(readFileSync(join(REPO, "development/scripts/deploy/secrets.json"), "utf8")));
const MANIFEST = readManifest({
  workers: {
    cadence: [
      { name: "CADENCE_SIGNING_KEY", kind: "ed25519-private", pair: "claims" },
      { name: "CADENCE_VERIFYING_KEYS", kind: "ed25519-public", pair: "claims" },
    ],
    fermata: [{ name: "OWNER_TOTP_SECRET", kind: "owner-totp" }],
    "motif-repertoire": [
      { name: "CADENCE_VERIFYING_KEYS", kind: "ed25519-public", pair: "claims" },
      { name: "REPERTOIRE_CONFIG", kind: "repertoire-config" },
    ],
  },
});
const config = (over) => readRepertoireConfig(library(over), { contentLicence: LICENCE }, "staging");
const GOOD = config();
/** The jobs (and environments) that hold a Library config: staging's since REP-0007, production's since REP-0010. */
const WIRED = ["staging", "production"];
const CHANGED = config({ private_terms: [PLANTED, "Another term"] });

test("the manifest gives Repertoire the claims verifier and its Library config as a repertoire-config secret", () => {
  assert.ok(KINDS.includes("repertoire-config"));
  assert.deepEqual(REAL.workers["motif-repertoire"], [
    { name: "CADENCE_VERIFYING_KEYS", kind: "ed25519-public", pair: "claims" },
    { name: "REPERTOIRE_CONFIG", kind: "repertoire-config" },
    { name: "BACKUP_SIGNING_KEY", kind: "backup-signing-key" },
  ]);
  for (const [c, rows] of Object.entries(REAL.workers)) if (c !== "motif-repertoire") assert.ok(rows.every((r) => r.kind !== "repertoire-config"), c);
});

test("security: Repertoire's wrangler.jsonc holds no REPERTOIRE_CONFIG var at any level, so the config is only ever a secret", () => {
  const text = readFileSync(join(REPO, "edge/workers/motif-repertoire/wrangler.jsonc"), "utf8");
  assert.doesNotMatch(text, /"REPERTOIRE_CONFIG"\s*:/);
});

test("given a staging run deploying Repertoire with a sound config, its secret is the composed config and its claims half goes beside it", () => {
  const r = planGenerated({ backupSigningRoot: SIGNING_ROOT, manifest: MANIFEST, env: "staging", deployed: ["cadence", "motif-repertoire"], passphrase: PASS, repertoireConfig: GOOD, gen });
  assert.deepEqual(r.problems, []);
  assert.equal(r.put["motif-repertoire"].REPERTOIRE_CONFIG, GOOD.value);
  assert.equal(JSON.parse(r.put["motif-repertoire"].REPERTOIRE_CONFIG).content_licence, LICENCE);
  assert.ok(r.put["motif-repertoire"].CADENCE_VERIFYING_KEYS);
  assert.ok(r.masks.includes(GOOD.value), "the composed value is masked whole too");
});

test("given a changed Library config, staging puts REPERTOIRE_CONFIG again; given the same one, it doesn't", () => {
  const deployed = ["cadence", "motif-repertoire"];
  const first = planGenerated({ backupSigningRoot: SIGNING_ROOT, manifest: MANIFEST, env: "staging", deployed, passphrase: PASS, repertoireConfig: GOOD, gen });
  const existing = { cadence: ["CADENCE_SIGNING_KEY", "CADENCE_VERIFYING_KEYS"], "motif-repertoire": ["CADENCE_VERIFYING_KEYS", "REPERTOIRE_CONFIG"] };
  const same = planGenerated({ backupSigningRoot: SIGNING_ROOT, manifest: MANIFEST, env: "staging", deployed, current: deployed, existing, liveSource: first.source, passphrase: PASS, repertoireConfig: GOOD, gen });
  assert.deepEqual(same.problems, []);
  assert.deepEqual(same.put, {}, "the same config: nothing put");
  const changed = planGenerated({ backupSigningRoot: SIGNING_ROOT, manifest: MANIFEST, env: "staging", deployed, current: deployed, existing, liveSource: first.source, passphrase: PASS, repertoireConfig: CHANGED, gen });
  assert.equal(changed.put["motif-repertoire"].REPERTOIRE_CONFIG, CHANGED.value);
  assert.notEqual(changed.source["motif-repertoire"], first.source["motif-repertoire"]);
  assert.equal(changed.source.cadence, first.source.cadence, "Cadence's fingerprint doesn't move with Repertoire's config");
});

test("security: Repertoire's fingerprint is keyed per environment (HMAC under staging's derived key), not the plain SHA-256 a guess could confirm", () => {
  const r = planGenerated({ backupSigningRoot: SIGNING_ROOT, manifest: MANIFEST, env: "staging", deployed: ["cadence", "motif-repertoire"], passphrase: PASS, repertoireConfig: GOOD, gen });
  const fp = r.source["motif-repertoire"];
  assert.match(fp, /^[A-Za-z0-9_-]{11}$/, "the same 11-character src: form");
  assert.equal(sourceFromMessage(`deploy abc src:${fp}`), fp);
  // Rows in the order planGenerated sources them: the Worker's own rows, then the claims pair's half.
  const entries = [["REPERTOIRE_CONFIG", GOOD.value], ["CADENCE_VERIFYING_KEYS", r.put["motif-repertoire"].CADENCE_VERIFYING_KEYS]];
  assert.notEqual(fp, sourceFingerprint(entries), "not the plain fingerprint");
  // Written out here independently: HKDF-SHA-256 of the passphrase under the staging label, then HMAC-SHA-256.
  assert.equal(SOURCE_KEY_LABELS.staging, "polyphony/staging/source-fp/v1");
  const key = Buffer.from(hkdfSync("sha256", PASS, Buffer.alloc(0), "polyphony/staging/source-fp/v1", 32));
  const h = createHmac("sha256", key).update(SOURCE_LABEL);
  for (const [n, v] of entries) h.update(`\0${n}\0${v}`);
  assert.equal(fp, h.digest().subarray(0, 8).toString("base64url"));
  assert.equal(keyedSourceFingerprint(sourceFingerprintKey("staging", { passphrase: PASS }).key, entries), fp);
  const other = planGenerated({ backupSigningRoot: SIGNING_ROOT, manifest: MANIFEST, env: "staging", deployed: ["cadence", "motif-repertoire"], passphrase: `${PASS}-other`, repertoireConfig: GOOD, gen });
  assert.notEqual(other.source["motif-repertoire"], fp, "another passphrase, another key");
  const plainHash = createHash("sha256").update(SOURCE_LABEL).update(`\0REPERTOIRE_CONFIG\0${GOOD.value}`).digest().subarray(0, 8).toString("base64url");
  assert.notEqual(fp, plainHash);
});

test("security: every other Worker's fingerprint is unchanged on both environments (cadence, fermata, overture, motif-fugue, motif-tonic)", () => {
  const others = ["cadence", "fermata", "overture", "motif-fugue", "motif-tonic"];
  const turnstileSecrets = { fermata: "0x".concat("A".repeat(33)), overture: "0x".concat("B".repeat(33)) };
  for (const env of ["staging", "production"]) {
    const base = { backupSigningRoot: SIGNING_ROOT, manifest: REAL, env, passphrase: PASS, claimsSeed: SEED, ownerTotpSecret: TOTP, subjectPepper: SEED, ownerEmail: "owner@example.test", turnstileSecrets, gen };
    const r = planGenerated({ ...base, deployed: others });
    assert.deepEqual(r.problems, [], env);
    // The plain fingerprint, recomputed from what each Worker was put, in manifest order.
    for (const c of others) {
      if (!r.source[c]) continue;
      const entries = REAL.workers[c].filter((row) => Object.hasOwn(r.put[c] ?? {}, row.name) && (row.kind === "owner-totp" || row.kind === "turnstile-secret" || row.kind === "backup-signing-key" || row.pair === "claims")).map((row) => [row.name, r.put[c][row.name]]);
      const ordered = [...entries.filter(([n]) => !REAL.workers[c].find((x) => x.name === n).pair), ...entries.filter(([n]) => REAL.workers[c].find((x) => x.name === n).pair)];
      assert.equal(r.source[c], sourceFingerprint(ordered), `${env} ${c}`);
    }
    const withRep = planGenerated({ ...base, deployed: [...others, "motif-repertoire"], repertoireConfig: GOOD });
    assert.deepEqual(withRep.problems, []);
    for (const c of others) assert.equal(withRep.source[c], r.source[c], `${env} ${c}: Repertoire joining changes nothing else`);
  }
});

test("given a staging run deploying Repertoire with no config, or one Repertoire refuses, it names each member and rule and plans nothing", () => {
  for (const [repertoireConfig, want] of [
    [undefined, /motif-repertoire\.REPERTOIRE_CONFIG: repertoire-config needs the staging environment's POLYPHONY_REPERTOIRE_CONFIG secret/],
    [config({ themes: ["Not A Slug"], evidence_hosts: ["10.0.0.1"] }), /motif-repertoire\.REPERTOIRE_CONFIG: POLYPHONY_REPERTOIRE_CONFIG: Repertoire refuses themes\[0\] \(not_a_slug\)/],
  ]) {
    const r = planGenerated({ backupSigningRoot: SIGNING_ROOT, manifest: MANIFEST, env: "staging", deployed: ["cadence", "motif-repertoire"], passphrase: PASS, repertoireConfig, gen });
    assert.deepEqual(r.put, {});
    assert.ok(r.problems.some((p) => want.test(p)), r.problems.join("\n"));
  }
  const refused = config({ themes: ["Not A Slug"], evidence_hosts: ["10.0.0.1"] });
  assert.equal(repertoireConfigProblems({ manifest: MANIFEST, env: "staging", deployed: ["motif-repertoire"], repertoireConfig: refused, passphrase: PASS }).length, refused.reasons.length, "one line per member and rule");
});

test("given a production run, with Repertoire off production and no POLYPHONY_REPERTOIRE_CONFIG, it plans as before", () => {
  const deployed = ["cadence", "fermata"];
  const r = planGenerated({ backupSigningRoot: SIGNING_ROOT, manifest: MANIFEST, env: "production", deployed, claimsSeed: SEED, ownerTotpSecret: TOTP, gen });
  assert.deepEqual(r.problems, []);
  assert.equal(r.put["motif-repertoire"], undefined);
  const without = readManifest({ workers: Object.fromEntries(Object.entries(MANIFEST.workers).filter(([c]) => c !== "motif-repertoire")) });
  assert.deepEqual(r, planGenerated({ backupSigningRoot: SIGNING_ROOT, manifest: without, env: "production", deployed, claimsSeed: SEED, ownerTotpSecret: TOTP, gen }), "exactly as if Repertoire weren't in the manifest");
});

// REP-0010 PR 2: production's Library config, judged and fingerprinted as staging's, under production's own key.
const PROD = readRepertoireConfig(library(), { contentLicence: LICENCE }, "production");

test("given a production run that deploys Repertoire with a sound Library config, REPERTOIRE_CONFIG is put and masked whole", () => {
  const r = planGenerated({ backupSigningRoot: SIGNING_ROOT, manifest: MANIFEST, env: "production", deployed: ["cadence", "motif-repertoire"], claimsSeed: SEED, repertoireConfig: PROD, gen });
  assert.deepEqual(r.problems, []);
  assert.equal(r.put["motif-repertoire"].REPERTOIRE_CONFIG, PROD.value);
  assert.ok(r.masks.includes(PROD.value));
});

test("given a production run that deploys Repertoire with no Library config, an empty private_terms list or no claims seed, it is refused before anything is planned", () => {
  const plan = (over) => planGenerated({ backupSigningRoot: SIGNING_ROOT, manifest: MANIFEST, env: "production", deployed: ["cadence", "motif-repertoire"], claimsSeed: SEED, repertoireConfig: PROD, gen, ...over });
  const empty = readRepertoireConfig(library({ private_terms: [] }), { contentLicence: LICENCE }, "production");
  for (const [over, want] of [
    [{ repertoireConfig: undefined }, /motif-repertoire\.REPERTOIRE_CONFIG: repertoire-config needs the production environment's POLYPHONY_REPERTOIRE_CONFIG secret/],
    [{ repertoireConfig: empty }, /motif-repertoire\.REPERTOIRE_CONFIG: .*private_terms is empty/],
    [{ claimsSeed: undefined }, /motif-repertoire\.REPERTOIRE_CONFIG: .*POLYPHONY_CLAIMS_SEED/],
  ]) {
    const r = plan(over);
    assert.deepEqual(r.put, {});
    assert.ok(r.problems.some((p) => want.test(p)), r.problems.join("\n"));
  }
});

test("security: production's fingerprint key is HKDF of the claims seed's bytes under its own label, unlike the claims label and staging's", () => {
  assert.equal(SOURCE_KEY_LABELS.production, "polyphony/production/source-fp/v1");
  assert.equal(new Set([SOURCE_KEY_LABELS.production, SOURCE_KEY_LABELS.staging, PRODUCTION_LABELS.claims, LABELS.claims]).size, 4);
  const key = Buffer.from(hkdfSync("sha256", Buffer.from(SEED, "base64url"), Buffer.alloc(0), "polyphony/production/source-fp/v1", 32));
  assert.deepEqual(sourceFingerprintKey("production", { claimsSeed: SEED }), { key, problem: null });
  const r = planGenerated({ backupSigningRoot: SIGNING_ROOT, manifest: MANIFEST, env: "production", deployed: ["cadence", "motif-repertoire"], claimsSeed: SEED, repertoireConfig: PROD, gen });
  const entries = [["REPERTOIRE_CONFIG", PROD.value], ["CADENCE_VERIFYING_KEYS", r.put["motif-repertoire"].CADENCE_VERIFYING_KEYS]];
  assert.equal(r.source["motif-repertoire"], keyedSourceFingerprint(key, entries));
  assert.notEqual(r.source["motif-repertoire"], sourceFingerprint(entries), "not the plain fingerprint a guess could confirm");
  for (const claimsSeed of [undefined, "", "short"]) {
    const k = sourceFingerprintKey("production", { passphrase: PASS, claimsSeed });
    assert.equal(k.key, null, "never staging's passphrase in its place");
    assert.match(k.problem, /POLYPHONY_CLAIMS_SEED/);
  }
  assert.equal(sourceFingerprintKey("local", { passphrase: PASS, claimsSeed: SEED }).key, null);
});

/** A Cloudflare that remembers, as workers.test.mjs's liveFakes. */
function liveFakes() {
  const tags = {};
  const messages = {};
  const secrets = {};
  const calls = [];
  const bulk = [];
  const guard = (component, args) => {
    calls.push([component, ...args]);
    const script = `polyphony-${component}-staging`;
    if (args[0] === "deploy") {
      const t = args.indexOf("--tag");
      tags[script] = t >= 0 ? args[t + 1] : "";
      messages[script] = args[args.indexOf("--message") + 1];
    }
    if (args[0] === "secret" && args[1] === "bulk") {
      const put = JSON.parse(readFileSync(args[2], "utf8"));
      bulk.push([component, put]);
      secrets[component] = [...new Set([...(secrets[component] ?? []), ...Object.keys(put)])];
    }
    if (args[0] === "secret" && args[1] === "list") return { status: 0, stdout: JSON.stringify((secrets[component] ?? []).map((name) => ({ name }))) };
    return { status: 0, stdout: "" };
  };
  const api = { liveTag: async (s) => (Object.hasOwn(tags, s) ? tags[s] : null), liveSource: async (s) => sourceFromMessage(messages[s]) };
  return { guard, api, calls, bulk, messages };
}

test("given a staging run deploying Repertoire without a sound config, it stops before any name check, migration or deploy", async () => {
  for (const repertoireConfig of [undefined, config({ themes: ["Not A Slug"] })]) {
    const f = liveFakes();
    let named = false;
    await assert.rejects(
      deployWorkers({ components: ["cadence", "motif-repertoire"], env: "staging", sha: SHA, guard: f.guard, api: f.api, manifest: MANIFEST, passphrase: PASS, repertoireConfig, checkNames: async () => ((named = true), []), gen }),
      /generated secrets: motif-repertoire\.REPERTOIRE_CONFIG: /,
    );
    assert.equal(named, false, "no name check ran");
    assert.deepEqual(f.calls, [], "nothing reached wrangler");
  }
});

test("security: given a staging deploy with a planted private term, no line, error, fingerprint or wrangler argument holds it; the config goes only in the 0600 bulk file", async () => {
  const f = liveFakes();
  const masked = [];
  const r = await deployWorkers({ components: ["cadence", "motif-repertoire"], env: "staging", sha: SHA, guard: f.guard, api: f.api, manifest: MANIFEST, passphrase: PASS, repertoireConfig: GOOD, checkNames: async () => [], checkLosses: async () => ({ lines: [], problems: [] }), mask: (v) => masked.push(v) });
  assert.deepEqual(r.deployed, ["cadence", "motif-repertoire"]);
  assert.ok(!JSON.stringify(r).includes(PLANTED), "no result line");
  assert.ok(!JSON.stringify(f.calls).includes(PLANTED), "no wrangler argument");
  assert.ok(!JSON.stringify(f.messages).includes(PLANTED), "no version message");
  assert.ok(masked.includes(GOOD.value), "the whole composed value is masked before any deploy");
  assert.deepEqual(f.bulk.find(([c]) => c === "motif-repertoire")[1].REPERTOIRE_CONFIG, GOOD.value);
  const refused = await deployWorkers({ components: ["motif-repertoire"], env: "staging", sha: SHA, guard: f.guard, api: f.api, manifest: MANIFEST, passphrase: PASS, repertoireConfig: config({ private_terms: [PLANTED, PLANTED] }) }).catch((e) => e);
  assert.ok(refused instanceof Error);
  assert.ok(!refused.message.includes(PLANTED), refused.message);
});

test("given a production run deploying Repertoire with a sound config and the claims seed, it deploys and puts the config; without the seed it stops before anything reaches wrangler", async () => {
  const run = (f, over = {}) => deployWorkers({ components: ["motif-repertoire", "cadence"], env: "production", sha: SHA, guard: f.guard, api: f.api, manifest: MANIFEST, claimsSeed: SEED, repertoireConfig: PROD, checkNames: async () => [], checkLosses: async () => ({ lines: [], problems: [] }), ...over });
  const f = liveFakes();
  const r = await run(f);
  assert.deepEqual(r.deployed, ["motif-repertoire", "cadence"]);
  assert.equal(f.bulk.find(([c]) => c === "motif-repertoire")[1].REPERTOIRE_CONFIG, PROD.value);
  assert.ok(!JSON.stringify([r, f.calls, f.messages]).includes(PLANTED));
  const g = liveFakes();
  await assert.rejects(run(g, { claimsSeed: undefined }), /motif-repertoire\.REPERTOIRE_CONFIG: .*POLYPHONY_CLAIMS_SEED/);
  assert.deepEqual(g.calls, []);
});

test("the staging and production jobs may hold POLYPHONY_REPERTOIRE_CONFIG without needing it; no other job holds it", () => {
  assert.equal(REPERTOIRE_CONFIG_VAR, "POLYPHONY_REPERTOIRE_CONFIG");
  for (const job of WIRED) assert.deepEqual(optionalSecretNames(job), [REPERTOIRE_CONFIG_VAR, "POLYPHONY_RECOVERY_KEY", "POLYPHONY_BACKUP_OUTSIDE_READ_KEY", ...PRIVATE_CONFIG], job);
  for (const job of Object.keys(JOBS)) {
    if (!WIRED.includes(job)) assert.deepEqual(optionalSecretNames(job), job === "production-plan" ? [...PRIVATE_CONFIG] : [], job);
    assert.ok(!secretNames(job).includes(REPERTOIRE_CONFIG_VAR), `${job}: never required`);
  }
  for (const job of WIRED) assert.ok(!missingFor(job, {}).includes(REPERTOIRE_CONFIG_VAR), job);
});

test("security: the Library config is held back from every child process (wrangler, esbuild, the live hook)", () => {
  assert.ok(HELD_BACK.includes(REPERTOIRE_CONFIG_VAR));
  assert.equal(childEnv({ [REPERTOIRE_CONFIG_VAR]: library(), KEEP: "1" })[REPERTOIRE_CONFIG_VAR], undefined);
});

test("security: the staging and production jobs' first step masks each private term on its own (config.mjs masks, called by deploy_init)", () => {
  for (const job of WIRED) assert.deepEqual(derivedMasks(job, { [REPERTOIRE_CONFIG_VAR]: library() }, repertoireMasks), LIBRARY.private_terms, job);
  assert.deepEqual(derivedMasks("production-plan", { [REPERTOIRE_CONFIG_VAR]: library() }, repertoireMasks), [], "production-plan holds none, and a mask there could drop its outputs (FU-638)");
  const common = readFileSync(join(REPO, "development/scripts/deploy/lib/common.sh"), "utf8");
  const init = common.slice(common.indexOf("deploy_init() {"), common.indexOf("\n}\n", common.indexOf("deploy_init() {")));
  assert.ok(init.indexOf('config.mjs" masks "$job"') > init.indexOf('config.mjs" secret-names "$job"'), "after the whole values");
  assert.ok(init.indexOf('config.mjs" masks "$job"') < init.indexOf('config.mjs" check "$job"'), "before the check prints anything");
});

/** Runs config.mjs <cmd> <job> as deploy_init does, with env; its stdout lines. */
function configCli(cmd, job, env) {
  const r = spawnSync(process.execPath, [join(REPO, "development/scripts/deploy/lib/config.mjs"), cmd, job], { env: { PATH: process.env.PATH, ...env }, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.split("\n").filter(Boolean);
}

test("security: given a planted Library config, the staging and production jobs' mask step prints ::add-mask:: for every term and nothing else, and secret-names names the config", () => {
  const env = { [REPERTOIRE_CONFIG_VAR]: library({ private_terms: [PLANTED, "100% Brightwater", "two\nlines"] }) };
  for (const job of WIRED) {
    assert.deepEqual(configCli("masks", job, env), [`::add-mask::${PLANTED}`, "::add-mask::100%25 Brightwater", "::add-mask::two", "::add-mask::lines"], `${job}: each term (each line of one), % escaped as the runner decodes it`);
    assert.ok(configCli("secret-names", job, env).includes(REPERTOIRE_CONFIG_VAR), `${job}: the whole value is masked line by line too`);
  }
  for (const job of Object.keys(JOBS).filter((j) => !WIRED.includes(j))) {
    assert.deepEqual(configCli("masks", job, env), [], `${job}: holds no Library config`);
    assert.ok(!configCli("secret-names", job, env).includes(REPERTOIRE_CONFIG_VAR), job);
  }
});

test("security: deploy.yml hands POLYPHONY_REPERTOIRE_CONFIG to the staging and production jobs only, as a secret (never production-plan, D-400)", () => {
  const wf = readFileSync(join(REPO, ".github/workflows/deploy.yml"), "utf8");
  const uses = wf.split("\n").filter((l) => l.includes("POLYPHONY_REPERTOIRE_CONFIG"));
  assert.deepEqual(uses.map((l) => l.trim()), WIRED.map(() => "POLYPHONY_REPERTOIRE_CONFIG: ${{ secrets.POLYPHONY_REPERTOIRE_CONFIG }}"));
  const jobs = wf.split(/\n(?=  [a-z][a-z-]*:\n)/);
  assert.deepEqual(jobs.filter((j) => j.includes("secrets.POLYPHONY_REPERTOIRE_CONFIG")).map((j) => j.match(/^\s*([a-z][a-z-]*):/)[1]), WIRED);
  assert.ok(!wf.includes("vars.POLYPHONY_REPERTOIRE_CONFIG"), "never a variable");
});

test("the repo settings list POLYPHONY_REPERTOIRE_CONFIG as a staging and production secret only", () => {
  const s = JSON.parse(readFileSync(join(REPO, "development/scripts/repo-settings/settings.json"), "utf8"));
  for (const [env, spec] of Object.entries(s.environments)) {
    assert.equal((spec.secrets ?? []).includes(REPERTOIRE_CONFIG_VAR), WIRED.includes(env), env);
    assert.ok(!(spec.variables ?? []).includes(REPERTOIRE_CONFIG_VAR), `${env}: never a variable`);
  }
});
