// PLAT-0021 PR 2: the production job's dry run, before the first apply.
// factsBeforeApply: production's state facts as they are now, with a named
// stand-in for a fact this run's plan makes. checkRelease: every deployed
// Worker filled, bundled (wrangler deploy --dry-run) and its generated
// secrets planned against its existing names; every gap in one list, names
// only, nothing written.
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkRelease, factsBeforeApply, releaseLines } from "../../../deploy/lib/dry-run.mjs";
import { readManifest } from "../../../deploy/lib/generated.mjs";
import { STORAGE_ID_RE, turnstileKeyProblem } from "../../../environments/lib/rules.mjs";

const SECRET = "SENTINEL-turnstile-secret-value";
const PAIR = { sitekey: "0x4AAAAAAAfixturesitekey01", secret: "0x4AAAAAAAfixturesecret0001" };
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
  const r = factsBeforeApply({ turnstile: PAIR, storage: STORAGE, plan: plan({ storage: ["no-op"] }), components: ["fermata"] });
  assert.deepEqual(r.turnstile, PAIR);
  assert.deepEqual(r.storage, STORAGE);
  assert.deepEqual(r.madeByRun, []);
  assert.deepEqual(r.problems, []);
});

test("given a fact this run's plan makes, a well-formed stand-in is used and named as made by this run", () => {
  const r = factsBeforeApply({ turnstile: null, storage: { d1: {}, kv: {} }, plan: plan({ fermata_turnstile_sitekey: ["create"], fermata_turnstile_secret: ["create"], storage: ["update"] }), components: ["fermata", "motif-tonic"] });
  assert.equal(turnstileKeyProblem(r.turnstile.sitekey, "x"), null);
  assert.equal(turnstileKeyProblem(r.turnstile.secret, "x"), null);
  assert.match(r.storage.d1.fermata, STORAGE_ID_RE.d1);
  assert.match(r.storage.kv.tonic, STORAGE_ID_RE.kv);
  assert.ok(r.madeByRun.includes("fermata_turnstile_sitekey"));
  assert.ok(r.madeByRun.includes("storage.d1.fermata"));
  assert.deepEqual(r.problems, []);
});

test("given no Turnstile pair in state and a plan that doesn't make one, that is a gap; a storage id missing with storage unchanged is left for the fill to name", () => {
  const r = factsBeforeApply({ turnstile: null, storage: { d1: {}, kv: {} }, plan: plan({}), components: ["fermata"] });
  assert.equal(r.problems.length, 1);
  assert.match(r.problems[0], /Turnstile pair/);
  assert.deepEqual(r.storage, { d1: {}, kv: {} });
  assert.deepEqual(r.madeByRun, []);
});

const lists = { env: "production", components: ["motif-tonic", "fermata", "cadence"], stagingOnly: ["motif-echo"], held: [], manifest };
const secretsFor = { subjectPepper: undefined, ownerEmail: undefined, ownerTotpSecret: undefined, turnstileSecret: SECRET };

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
  const out = releaseLines("production", r).join("\n");
  assert.match(out, /fermata: config resolved; would write TURNSTILE_SECRET/);
  assert.ok(!out.includes(SECRET), "a value was printed");
  assert.ok(!JSON.stringify(r).includes(SECRET), "a value was kept");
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
  const m = readManifest({ workers: { ...manifest.workers, fermata: [{ name: "OWNER_EMAIL", kind: "owner-email" }] } });
  const r = await checkRelease({ ...lists, components: ["motif-tonic", "fermata"], manifest: m, fill: () => ({ ok: true }), bundle: () => 0, existing: async () => [], secretsFor });
  assert.ok(r.problems.some((p) => /pair claims/.test(p)), JSON.stringify(r.problems));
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
