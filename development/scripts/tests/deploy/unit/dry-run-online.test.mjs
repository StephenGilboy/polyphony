// PLAT-0021 PR 2: the production job's dry run, before the first apply.
// factsBeforeApply: production's state facts as they are now, with a named
// stand-in for a fact this run's plan makes. checkRelease: every deployed
// Worker filled, bundled (wrangler deploy --dry-run) and its generated
// secrets planned against its existing names; every gap in one list, names
// only, nothing written.
import { test } from "node:test";
import assert from "node:assert/strict";
import { SECRET_STAND_INS, beforeApprovalVars, checkRelease, factsBeforeApply, releaseLines } from "../../../deploy/lib/dry-run.mjs";
import { SAMPLE_DEPLOY_CONFIG, readDeployConfig } from "../../../../../edge/packages/testkit/src/environments.ts";
import { parsePepper } from "../../../deploy/lib/subject.mjs";
import { totpSecretFits } from "../../../deploy/lib/generated.mjs";
import { readManifest } from "../../../deploy/lib/generated.mjs";
import { readRepertoireConfig, repertoireSourcesFrom } from "../../../environments/lib/repertoire.mjs";
import { PLANTED, library } from "../../environments/unit/repertoire-fixture.mjs";
import { isOutsideKey } from "../../../backup/lib/outside-key.mjs";
import { STORAGE_ID_RE, turnstileKeyProblem } from "../../../environments/lib/rules.mjs";

const SECRET = "SENTINEL-turnstile-secret-value";
const PAIR = { sitekey: "0x4AAAAAAAfixturesitekey01", secret: "0x4AAAAAAAfixturesecret0001" };
const CHAT_PAIR = { sitekey: "0x4AAAAAAAfixturesitekey02", secret: "0x4AAAAAAAfixturesecret0002" };
const PAIRS = { fermata: PAIR, overture: CHAT_PAIR };
const STORAGE = { d1: { fermata: "11111111-2222-4333-8444-555555555555" }, kv: { fermata: "0123456789abcdef0123456789abcdef" } };
const plan = (changes = {}) => ({ output_changes: Object.fromEntries(Object.entries(changes).map(([k, a]) => [k, { actions: a }])) });
const manifest = readManifest({
  workers: {
    cadence: [{ name: "CADENCE_SIGNING_KEY", kind: "ed25519-private", pair: "claims" }],
    "motif-tonic": [{ name: "CADENCE_VERIFYING_KEYS", kind: "ed25519-public", pair: "claims" }],
    fermata: [{ name: "SIGN_IN_LINK_KEY", kind: "random32" }, { name: "TURNSTILE_SECRET", kind: "turnstile-secret" }],
  },
});

test("given production's state facts and a plan that changes neither, they are used as they are and nothing is a stand-in", () => {
  const r = factsBeforeApply({ turnstile: PAIRS, storage: STORAGE, plan: plan({ storage: ["no-op"] }), components: ["fermata"] });
  assert.deepEqual(r.turnstile, PAIRS);
  assert.deepEqual(r.storage, STORAGE);
  assert.deepEqual(r.madeByRun, []);
  assert.deepEqual(r.problems, []);
});

test("given a fact this run's plan makes, a well-formed stand-in is used and named as made by this run", () => {
  const r = factsBeforeApply({ turnstile: null, storage: { d1: {}, kv: {} }, plan: plan({ fermata_turnstile_sitekey: ["create"], fermata_turnstile_secret: ["create"], overture_turnstile_sitekey: ["create"], overture_turnstile_secret: ["create"], storage: ["update"] }), components: ["fermata", "motif-tonic"] });
  for (const c of ["fermata", "overture"]) {
    assert.equal(turnstileKeyProblem(r.turnstile[c].sitekey, "x"), null);
    assert.equal(turnstileKeyProblem(r.turnstile[c].secret, "x"), null);
  }
  assert.match(r.storage.d1.fermata, STORAGE_ID_RE.d1);
  assert.match(r.storage.kv.tonic, STORAGE_ID_RE.kv);
  assert.ok(r.madeByRun.includes("fermata_turnstile_sitekey"));
  assert.ok(r.madeByRun.includes("overture_turnstile_secret"));
  assert.ok(r.madeByRun.includes("storage.d1.fermata"));
  assert.deepEqual(r.problems, []);
});

test("given Fermata's pair in state and the first run that makes Overture's chat widget (OVT-0007), Fermata's is kept and only Overture's is a stand-in", () => {
  const r = factsBeforeApply({ turnstile: { fermata: PAIR }, storage: STORAGE, plan: plan({ overture_turnstile_sitekey: ["create"], overture_turnstile_secret: ["create"] }), components: ["fermata"] });
  assert.deepEqual(r.turnstile.fermata, PAIR);
  assert.notEqual(r.turnstile.overture, undefined);
  assert.deepEqual(r.madeByRun, ["overture_turnstile_sitekey", "overture_turnstile_secret"]);
  assert.deepEqual(r.problems, []);
});

test("given no Turnstile pair in state and a plan that doesn't make one, that is a gap; a storage id missing with storage unchanged is left for the fill to name", () => {
  const r = factsBeforeApply({ turnstile: { overture: CHAT_PAIR }, storage: { d1: {}, kv: {} }, plan: plan({}), components: ["fermata"] });
  assert.equal(r.problems.length, 1);
  assert.match(r.problems[0], /no fermata Turnstile pair/);
  assert.deepEqual(r.storage, { d1: {}, kv: {} });
  assert.deepEqual(r.madeByRun, []);
});

const lists = { env: "production", components: ["motif-tonic", "fermata", "cadence"], stagingOnly: ["motif-echo"], held: [], manifest };
// Production's claims seed, as production's real one would be after the approval (D-388); made here.
const SEED = Buffer.alloc(32, 0x21).toString("base64url");
const secretsFor = { claimsSeed: SEED, subjectPepper: undefined, ownerEmail: undefined, ownerTotpSecret: undefined, turnstileSecrets: { fermata: SECRET } };

test("given every Worker fills and bundles, the dry run passes, listing per Worker the generated secrets it would write, by name only", async () => {
  const bundled = [];
  const r = await checkRelease({
    ...lists,
    fill: () => ({ ok: true }),
    bundle: (c) => (bundled.push(c), 0),
    existing: async (c) => (c === "fermata" ? ["SIGN_IN_LINK_KEY"] : []),
    secretsFor,
  });
  assert.deepEqual(r.problems, []);
  assert.deepEqual(bundled, ["motif-tonic", "fermata", "cadence"]);
  assert.deepEqual(r.workers.find((w) => w.component === "fermata").generated, ["TURNSTILE_SECRET"]);
  assert.deepEqual(r.workers.find((w) => w.component === "cadence").generated, ["CADENCE_SIGNING_KEY"]);
  assert.deepEqual(r.workers.find((w) => w.component === "motif-tonic").generated, ["CADENCE_VERIFYING_KEYS"], "D-388: the claims pair would be written to every user");
  const out = releaseLines("production", r).join("\n");
  assert.match(out, /fermata: config resolved; would write TURNSTILE_SECRET/);
  for (const v of [SECRET, SEED]) {
    assert.ok(!out.includes(v), "a value was printed");
    assert.ok(!JSON.stringify(r).includes(v), "a value was kept");
  }
  assert.doesNotMatch(JSON.stringify(r), /"d":|"x":/, "no key material leaves the plan");
});

test("given gaps in two Workers and a bundle that fails in a third, every gap is named in one run, and nothing past the fill is tried for a Worker that doesn't fill", async () => {
  const bundled = [];
  const r = await checkRelease({
    ...lists,
    fill: (c) => (c === "cadence" ? { ok: true } : { ok: false, reasons: [`${c} gap 1`, `${c} gap 2`] }),
    bundle: (c) => (bundled.push(c), 1),
    existing: async () => [],
    secretsFor,
  });
  assert.deepEqual(bundled, ["cadence"]);
  for (const want of ["motif-tonic: motif-tonic gap 1", "motif-tonic: motif-tonic gap 2", "fermata: fermata gap 1", "fermata: fermata gap 2", "cadence: wrangler deploy --dry-run failed"]) {
    assert.ok(r.problems.includes(want), `${want} not in ${JSON.stringify(r.problems)}`);
  }
  const out = releaseLines("production", r).join("\n");
  assert.doesNotMatch(out, /config resolved/, out);
  for (const c of ["motif-tonic", "fermata", "cadence"]) assert.match(out, new RegExp(`^${c}: config has gaps \\(named below\\)`, "m"), out);
});

test("given a manifest gap (FU-743), it is named with the Workers' gaps", async () => {
  // A generate-once pair: the derived claims pair is exempt from FU-743 (D-388).
  const signer = { cadence: [{ name: "PROFILE_SIGNING_KEY", kind: "ed25519-private", pair: "signer" }], "motif-tonic": [{ name: "PROFILE_VERIFYING_KEYS", kind: "ed25519-public", pair: "signer" }] };
  const m = readManifest({ workers: { ...signer, fermata: [{ name: "OWNER_EMAIL", kind: "owner-email" }] } });
  const r = await checkRelease({ ...lists, components: ["motif-tonic", "fermata"], manifest: m, fill: () => ({ ok: true }), bundle: () => 0, existing: async () => [], secretsFor });
  assert.ok(r.problems.some((p) => /pair signer/.test(p)), JSON.stringify(r.problems));
  const out = releaseLines("production", r).join("\n");
  assert.doesNotMatch(out, /writes no generated secret/, out);
  assert.match(out, /^fermata: config resolved; generated secrets not planned \(gaps below\)$/m, out);
});

test("given a Worker whose secret names can't be listed, that is named, not thrown", async () => {
  const r = await checkRelease({ ...lists, fill: () => ({ ok: true }), bundle: () => 0, existing: async (c) => { if (c === "fermata") throw new Error("fermata: wrangler secret list failed"); return []; }, secretsFor });
  assert.ok(r.problems.includes("fermata: wrangler secret list failed"), JSON.stringify(r.problems));
});

test("given made-by-this-run stand-ins, the lines name them", () => {
  const out = releaseLines("production", { workers: [], notDeployed: [], problems: [], madeByRun: ["storage.d1.fermata"] }).join("\n");
  assert.match(out, /storage\.d1\.fermata: made by this run; a stand-in was used/);
});

test("given the dry run before approval (D-373), the secrets get stand-ins that read as well-formed, are never a sample value, and are each named", () => {
  const vars = Object.fromEntries(Object.entries(SAMPLE_DEPLOY_CONFIG).map(([k, v]) => [k, /HOST|ZONE/.test(k) ? `${v}`.replace(/example/g, "exampel") : `${v} (real)`]));
  for (const n of Object.keys(SECRET_STAND_INS)) delete vars[n];
  const b = beforeApprovalVars(vars);
  assert.deepEqual(b.problems, []);
  const c = readDeployConfig(b.vars);
  assert.ok(c.ok, c.reason);
  assert.ok(parsePepper(SECRET_STAND_INS.POLYPHONY_SUBJECT_PEPPER));
  assert.ok(totpSecretFits(SECRET_STAND_INS.POLYPHONY_OWNER_TOTP_SECRET));
  assert.ok(parsePepper(SECRET_STAND_INS.POLYPHONY_CLAIMS_SEED), "D-388: the seed's stand-in is 32 bytes of unpadded base64url");
  assert.ok(isOutsideKey(SECRET_STAND_INS.POLYPHONY_BACKUP_OUTSIDE_KEY));
  assert.deepEqual(Object.keys(SECRET_STAND_INS).sort(), ["POLYPHONY_ACCESS_OWNER_IDENTITY", "POLYPHONY_BACKUP_OUTSIDE_KEY", "POLYPHONY_BACKUP_SIGNING_ROOT", "POLYPHONY_CLAIMS_SEED", "POLYPHONY_OWNER_EMAIL", "POLYPHONY_OWNER_TOTP_SECRET", "POLYPHONY_REPERTOIRE_CONFIG", "POLYPHONY_SUBJECT_PEPPER"]);
  for (const [n, v] of Object.entries(SECRET_STAND_INS)) {
    assert.notEqual(v, SAMPLE_DEPLOY_CONFIG[n], `${n} isn't the sample's`);
    assert.ok(b.lines.includes(`${n}: checked after approval; a stand-in was used`), n);
  }
});

test("security: given a real value for one of those secrets before approval, the dry run refuses (production-plan must hold none)", () => {
  const b = beforeApprovalVars({ POLYPHONY_OWNER_EMAIL: "someone@real.example" });
  assert.match(b.problems.join("\n"), /POLYPHONY_OWNER_EMAIL is set before the approval/);
  assert.ok(!b.problems.join("\n").includes("someone@real.example"));
});

test("security: given the stand-ins, no stand-in value reaches a filled config or the dry run's lines", async () => {
  const seen = [];
  const r = await checkRelease({ ...lists, fill: (c) => { seen.push(c); return { ok: true }; }, bundle: () => 0, existing: async () => [], secretsFor: { ...secretsFor, subjectPepper: SECRET_STAND_INS.POLYPHONY_SUBJECT_PEPPER, ownerEmail: SECRET_STAND_INS.POLYPHONY_OWNER_EMAIL, ownerTotpSecret: SECRET_STAND_INS.POLYPHONY_OWNER_TOTP_SECRET } });
  const out = releaseLines("production", { ...r, standIns: beforeApprovalVars({}).lines }).join("\n");
  for (const v of Object.values(SECRET_STAND_INS)) assert.ok(!out.includes(v), "no stand-in value in the lines");
  assert.match(out, /POLYPHONY_SUBJECT_PEPPER: checked after approval; a stand-in was used/);
});

// FUG-0011 PR 1 (D-388): production-plan never holds the seed; its dry run plans the claims pair with the stand-in.
test("security: given a real claims seed in production-plan before approval, the dry run refuses, naming the variable only", () => {
  const b = beforeApprovalVars({ POLYPHONY_CLAIMS_SEED: SEED });
  assert.match(b.problems.join("\n"), /POLYPHONY_CLAIMS_SEED is set before the approval; production-plan must not hold it/);
  assert.ok(!b.problems.join("\n").includes(SEED));
  assert.equal(b.vars.POLYPHONY_CLAIMS_SEED, SECRET_STAND_INS.POLYPHONY_CLAIMS_SEED, "the stand-in is used, never the real one");
});

test("given production-plan's dry run with the seed's stand-in, the claims pair is planned for Cadence and Tonic by name, and the stand-in is named in the lines", async () => {
  const b = beforeApprovalVars({});
  assert.ok(b.lines.includes("POLYPHONY_CLAIMS_SEED: checked after approval; a stand-in was used"));
  const r = await checkRelease({ ...lists, fill: () => ({ ok: true }), bundle: () => 0, existing: async () => [], secretsFor: { ...secretsFor, claimsSeed: b.vars.POLYPHONY_CLAIMS_SEED } });
  assert.deepEqual(r.problems, []);
  assert.deepEqual(r.workers.find((w) => w.component === "cadence").generated, ["CADENCE_SIGNING_KEY"]);
  assert.deepEqual(r.workers.find((w) => w.component === "motif-tonic").generated, ["CADENCE_VERIFYING_KEYS"]);
  const out = releaseLines("production", { ...r, standIns: b.lines }).join("\n");
  assert.ok(!out.includes(SECRET_STAND_INS.POLYPHONY_CLAIMS_SEED));
  assert.match(out, /POLYPHONY_CLAIMS_SEED: checked after approval; a stand-in was used/);
});

test("given production's dry run after the approval without the seed, the claims pair is refused there too, naming the variable", async () => {
  const r = await checkRelease({ ...lists, fill: () => ({ ok: true }), bundle: () => 0, existing: async () => [], secretsFor: { ...secretsFor, claimsSeed: undefined } });
  assert.match(r.problems.join("\n"), /pair claims: .*POLYPHONY_CLAIMS_SEED/);
});

// REP-0010 PR 2 (D-400): production-plan never holds the real Library config; its dry run judges a stand-in.
test("given the Library config's stand-in, Repertoire's loader takes it for production with the real content licence, and it holds one made-up private term", () => {
  const b = beforeApprovalVars({ POLYPHONY_CONTENT_LICENCE: "A licence" });
  const r = readRepertoireConfig(b.vars.POLYPHONY_REPERTOIRE_CONFIG, repertoireSourcesFrom(b.vars), "production");
  assert.ok(r.ok, r.reason);
  const v = JSON.parse(r.value);
  assert.equal(v.content_licence, "A licence");
  assert.equal(v.synthetic, undefined, "production refuses a synthetic config");
  assert.deepEqual(v.private_terms, ["dry-run-stand-in-term"]);
  assert.ok(b.lines.includes("POLYPHONY_REPERTOIRE_CONFIG: checked after approval; a stand-in was used"));
});

test("security: given a real Library config before the approval, the dry run refuses naming the variable only, and uses the stand-in", () => {
  const b = beforeApprovalVars({ POLYPHONY_REPERTOIRE_CONFIG: library() });
  assert.match(b.problems.join("\n"), /POLYPHONY_REPERTOIRE_CONFIG is set before the approval; production-plan must not hold it/);
  assert.ok(!JSON.stringify(b).includes(PLANTED));
});

test("given Repertoire deployed to production, the dry run plans its config by name before the approval, and refuses a missing one after it", async () => {
  const components = [...lists.components, "motif-repertoire"];
  const stagingOnly = lists.stagingOnly.filter((c) => c !== "motif-repertoire");
  const withLibrary = readManifest({ workers: { ...manifest.workers, "motif-repertoire": [{ name: "CADENCE_VERIFYING_KEYS", kind: "ed25519-public", pair: "claims" }, { name: "REPERTOIRE_CONFIG", kind: "repertoire-config" }] } });
  const vars = beforeApprovalVars({ POLYPHONY_CONTENT_LICENCE: "A licence" }).vars;
  const run = (repertoireConfig) => checkRelease({ ...lists, components, stagingOnly, manifest: withLibrary, fill: () => ({ ok: true }), bundle: () => 0, existing: async () => [], secretsFor: { ...secretsFor, repertoireConfig } });
  const before = await run(readRepertoireConfig(vars.POLYPHONY_REPERTOIRE_CONFIG, repertoireSourcesFrom(vars), "production"));
  assert.deepEqual(before.workers.find((w) => w.component === "motif-repertoire").generated, ["REPERTOIRE_CONFIG", "CADENCE_VERIFYING_KEYS"]);
  assert.ok(!releaseLines("production", before).join("\n").includes("dry-run-stand-in-term"));
  const after = await run(undefined);
  assert.match(after.problems.join("\n"), /motif-repertoire\.REPERTOIRE_CONFIG: repertoire-config needs the production environment's POLYPHONY_REPERTOIRE_CONFIG secret/);
});
