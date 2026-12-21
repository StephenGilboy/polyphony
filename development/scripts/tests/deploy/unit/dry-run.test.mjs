// PLAT-0021 PR 1: the offline dry run. What a release would deploy and the
// generated secrets each Worker would get, from the repo alone, with every
// gap in one list. FU-743: a pair whose verifier is deployed while its
// holder isn't is refused, deliberately whatever the holder already holds
// (the deploy lists secrets only for Workers it deploys, so it can't see a
// held holder's private key, and would make a new pair no one signs with).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { manifestProblems, planGenerated, readManifest } from "../../../deploy/lib/generated.mjs";
import { resolveRelease } from "../../../deploy/lib/dry-run.mjs";
import { componentsFor, listComponents, repoComponentsFor } from "../../../deploy/lib/workers.mjs";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../..");
const repoManifest = () => readManifest(JSON.parse(readFileSync(join(REPO, "development/scripts/deploy/secrets.json"), "utf8")));
const manifest = (workers) => readManifest({ workers });
// A generate-once pair (FU-743 guards it). The derived claims pair is exempt in both environments (D-328, D-388; below).
const CLAIMS = {
  cadence: [{ name: "CADENCE_SIGNING_KEY", kind: "ed25519-private", pair: "signer" }],
  "motif-tonic": [{ name: "CADENCE_VERIFYING_KEYS", kind: "ed25519-public", pair: "signer" }],
  "motif-echo": [{ name: "CADENCE_VERIFYING_KEYS", kind: "ed25519-public", pair: "signer" }],
};
const DERIVED = Object.fromEntries(Object.entries(CLAIMS).map(([c, rows]) => [c, rows.map((r) => ({ ...r, pair: "claims" }))]));
const ALL = listComponents(join(REPO, "edge/workers"));

test("given main's deploy lists and secrets manifest, production resolves with no problem, and Echo's row is not deployed there", () => {
  const r = resolveRelease({ env: "production", ...repoComponentsFor(REPO, "production"), manifest: repoManifest() });
  assert.deepEqual(r.problems, []);
  assert.ok(r.workers.some((w) => w.component === "cadence" && w.secrets.includes("CADENCE_SIGNING_KEY")));
  assert.ok(r.notDeployed.includes("motif-echo.CADENCE_VERIFYING_KEYS"));
  assert.ok(!r.workers.some((w) => w.component === "motif-echo"));
});

test("given main, staging resolves with no problem too", () => {
  assert.deepEqual(resolveRelease({ env: "staging", ...repoComponentsFor(REPO, "staging"), manifest: repoManifest() }).problems, []);
});

test("FU-743: given a generate-once pair's holder held while a verifier is deployed, the release is refused, naming the pair, holder and verifier", () => {
  const lists = componentsFor("production", ALL, { workers: ["mail-capture", "motif-echo"] }, { workers: ["motif-fugue", "cadence"] });
  const r = resolveRelease({ env: "production", ...lists, manifest: manifest(CLAIMS) });
  assert.equal(r.problems.length, 1);
  assert.match(r.problems[0], /pair signer/);
  assert.match(r.problems[0], /cadence\.CADENCE_SIGNING_KEY/);
  assert.match(r.problems[0], /motif-tonic\.CADENCE_VERIFYING_KEYS/);
  assert.match(r.problems[0], /held/);
});

test("FU-743: given the holder staging-only while a verifier is deployed to production, the release is refused", () => {
  const lists = componentsFor("production", ALL, { workers: ["mail-capture", "motif-echo", "cadence"] }, { workers: ["motif-fugue"] });
  const r = resolveRelease({ env: "production", ...lists, manifest: manifest(CLAIMS) });
  assert.equal(r.problems.length, 1);
  assert.match(r.problems[0], /staging-only/);
});

test("FU-743: the deploy's own secret plan refuses it too, even when the held holder already has its private key", () => {
  const m = manifest(CLAIMS);
  const r = planGenerated({ manifest: m, env: "production", existing: { cadence: ["CADENCE_SIGNING_KEY"] }, deployed: ["motif-tonic"] });
  assert.deepEqual(r.put, {});
  assert.match(r.problems.join("\n"), /pair signer: .*motif-tonic\.CADENCE_VERIFYING_KEYS.*cadence\.CADENCE_SIGNING_KEY.*not deployed/);
});

// FUG-0011 PR 1 (D-388): production's claims pair is derived, so a verifier deployed without its holder gets the pair the holder signs with.
test("given production's derived claims pair, a verifier deployed while Cadence is held is no FU-743 problem, and it gets the seed's pair", () => {
  const lists = componentsFor("production", ALL, { workers: ["mail-capture", "motif-echo"] }, { workers: ["motif-fugue", "cadence"] });
  assert.deepEqual(resolveRelease({ env: "production", ...lists, manifest: manifest(DERIVED) }).problems, []);
  const claimsSeed = Buffer.alloc(32, 9).toString("base64url");
  const r = planGenerated({ manifest: manifest(DERIVED), env: "production", existing: {}, deployed: ["motif-tonic"], claimsSeed });
  assert.deepEqual(r.problems, []);
  const full = planGenerated({ manifest: manifest(DERIVED), env: "production", existing: {}, deployed: ["motif-tonic", "cadence"], claimsSeed });
  assert.equal(r.put["motif-tonic"].CADENCE_VERIFYING_KEYS, full.put["motif-tonic"].CADENCE_VERIFYING_KEYS);
});

test("given a pair with no private row or two, the manifest rules and the secret plan refuse it by name, and nothing is made", () => {
  const none = manifest({ "motif-tonic": CLAIMS["motif-tonic"] });
  const two = manifest({ ...CLAIMS, "motif-tonic": [{ name: "CADENCE_SIGNING_KEY", kind: "ed25519-private", pair: "signer" }] });
  for (const [m, n] of [[none, 0], [two, 2]]) {
    const want = `pair signer: needs exactly one ed25519-private row, has ${n}`;
    assert.deepEqual(manifestProblems({ manifest: m, env: "production", deployed: ["cadence", "motif-tonic"] }), [want]);
    const r = planGenerated({ manifest: m, env: "production", existing: {}, deployed: ["cadence", "motif-tonic"] });
    assert.deepEqual(r.put, {});
    assert.deepEqual(r.problems, [want]);
  }
});

test("given a verifier not deployed while the holder is, nothing is refused (Echo off production)", () => {
  assert.deepEqual(manifestProblems({ manifest: manifest(CLAIMS), env: "production", deployed: ["cadence", "motif-tonic"] }), []);
});

test("given a Worker this run doesn't deploy, its non-pair rows are not planned", () => {
  const m = manifest({ fermata: [{ name: "SIGN_IN_LINK_KEY", kind: "random32" }, { name: "OWNER_EMAIL", kind: "owner-email" }] });
  const r = planGenerated({ manifest: m, env: "production", existing: {}, deployed: ["cadence"] });
  assert.deepEqual(r.put, {});
  assert.deepEqual(r.problems, []);
  const d = resolveRelease({ env: "production", components: ["cadence"], stagingOnly: [], held: ["fermata"], prepare: [], manifest: m });
  assert.deepEqual(d.notDeployed, ["fermata.OWNER_EMAIL", "fermata.SIGN_IN_LINK_KEY"]);
});

test("security: given production, a staging-only derived kind is unknown to the manifest (FER-0012, D-374), and a pair gap is still listed", () => {
  assert.throws(() => manifest({ ...CLAIMS, fermata: [{ name: "TOTP_SECRET", kind: "derived-totp" }] }), /unknown kind "derived-totp"/);
  const lists = componentsFor("production", ALL, { workers: ["mail-capture", "motif-echo"] }, { workers: ["motif-fugue", "cadence"] });
  const r = resolveRelease({ env: "production", ...lists, manifest: manifest({ ...CLAIMS }) });
  assert.equal(r.problems.length, 1);
  assert.ok(r.problems.some((p) => /pair signer/.test(p)));
});

test("given no deploy list, the secret plan and the manifest rules refuse to guess", () => {
  assert.throws(() => planGenerated({ manifest: manifest(CLAIMS), env: "production", existing: {} }), /deployed/);
  assert.throws(() => manifestProblems({ manifest: manifest(CLAIMS), env: "production" }), /deployed/);
});

test("security: the dry run's result holds secret names and components, never a value", () => {
  const r = resolveRelease({ env: "production", ...repoComponentsFor(REPO, "production"), manifest: repoManifest() });
  for (const w of r.workers) for (const s of w.secrets) assert.match(s, /^[A-Z][A-Z0-9_]*$/);
});

test("given main, the offline dry run command passes for both environments and prints names only", async () => {
  const { spawnSync } = await import("node:child_process");
  for (const env of ["staging", "production"]) {
    const r = spawnSync(process.execPath, [join(REPO, "development/scripts/deploy/lib/cli.mjs"), "dry-run", "--offline", env], { encoding: "utf8", env: { PATH: process.env.PATH } });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, new RegExp(`dry-run: fermata: deploys to ${env}`));
    if (env === "staging") assert.doesNotMatch(r.stdout, /TURNSTILE_SECRET/);
  }
});

test("given a bad call, the dry run command says how to call it", async () => {
  const { spawnSync } = await import("node:child_process");
  const r = spawnSync(process.execPath, [join(REPO, "development/scripts/deploy/lib/cli.mjs"), "dry-run", "production"], { encoding: "utf8" });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /usage: dry-run --offline/);
});
