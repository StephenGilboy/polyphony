// TON-0003 (D-231, D-232): the bootstrap's Tonic publish step. It makes each
// environment's publish key pair and KV token and writes them into the
// content source (named only in the local config), and the public key set
// everywhere it is needed. Fakes only: nothing reaches GitHub or Cloudflare.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createPublicKey, createPrivateKey } from "node:crypto";
import { planTonicKey, realGh, runTonicPublish, tonicConfigFindings, tonicTokenSpecs } from "../../../bootstrap/lib/bootstrap.mjs";

const CS = "owner-login/content-example";

// A GitHub repo's environments, secrets and variables; writes are recorded.
function repo(name, { admin = true, secrets = {}, variables = {}, failOn } = {}) {
  const calls = [];
  const envs = new Set([...Object.keys(secrets), ...Object.keys(variables)]);
  return {
    name,
    calls,
    secrets,
    variables,
    envs,
    canAdmin: async () => admin,
    environmentExists: async (env) => envs.has(env),
    ensureEnvironment: async (env, protection) => {
      calls.push(["ensureEnvironment", env, protection]);
      envs.add(env);
    },
    secretNames: async (env) => Object.keys(secrets[env] ?? {}),
    setSecret: async (env, n, v) => {
      if (failOn?.(env, n)) throw new Error(`gh secret set ${n} --env ${env} failed`);
      calls.push(["setSecret", env, n]);
      (secrets[env] ??= {})[n] = v;
    },
    variableNames: async (env) => Object.keys(variables[env] ?? {}),
    variableGet: async (env, n) => variables[env]?.[n],
    setVariable: async (env, n, v) => {
      if (failOn?.(env, n)) throw new Error(`gh variable set ${n} failed`);
      calls.push(["setVariable", env, n]);
      (variables[env] ??= {})[n] = v;
    },
  };
}

function cloudflare() {
  const calls = [];
  const tokens = {};
  return {
    calls,
    findToken: async (name) => tokens[name] ?? null,
    createToken: async ({ name, permissions, expiresInDays }) => {
      calls.push(["createToken", name, permissions.map((p) => `${p.scope}:${p.name}`), expiresInDays]);
      tokens[name] = { id: `id-${name}` };
      return { id: `id-${name}`, value: `kv-token-value-${name}-${calls.length}` };
    },
    rollToken: async (id, { expiresInDays } = {}) => {
      calls.push(["rollToken", id, expiresInDays]);
      return `kv-token-rolled-${id}-${calls.length}`;
    },
  };
}

function setup(over = {}) {
  const gh = over.gh ?? repo("polyphony", { variables: { staging: {}, "production-plan": {}, production: {}, drift: {} } });
  const source = over.source ?? repo(CS);
  const cf = over.cf ?? cloudflare();
  const lines = [];
  const run = (rotate = []) => runTonicPublish({ gh, source, cf, log: (l) => lines.push(l), inputs: { accountId: "acct-example", contentSource: CS }, rotate });
  return { gh, source, cf, lines, run };
}

const setOf = (text) => JSON.parse(text).keys;
const SEED = "TONIC_PUBLISH_PRIVATE_KEY";

function publicOfSeed(seed) {
  const der = Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), Buffer.from(seed, "base64url")]);
  return createPublicKey(createPrivateKey({ key: der, format: "der", type: "pkcs8" })).export({ format: "jwk" }).x;
}

test("given a first run, each environment gets a key pair and KV token in the content source, and the public set everywhere it is needed", async () => {
  const w = setup();
  await w.run();
  for (const env of ["staging", "production"]) {
    const seed = w.source.secrets[env][SEED];
    assert.match(seed, /^[A-Za-z0-9_-]{43}$/);
    assert.match(w.source.secrets[env].CLOUDFLARE_KV_TOKEN, /^kv-token-/);
    assert.equal(w.source.variables[env].TONIC_PUBLISH_KID, `tonic-${env}-1`);
    assert.equal(w.source.variables[env].CLOUDFLARE_ACCOUNT_ID, "acct-example");
    const set = setOf(w.source.variables[env].TONIC_PUBLISH_VERIFYING_KEYS);
    assert.deepEqual(set, [{ kty: "OKP", crv: "Ed25519", kid: `tonic-${env}-1`, x: publicOfSeed(seed) }]);
  }
  assert.deepEqual(setOf(w.gh.variables.staging.TF_VAR_tonic_publish_keys), setOf(w.source.variables.staging.TONIC_PUBLISH_VERIFYING_KEYS));
  for (const env of ["production-plan", "production"]) assert.deepEqual(setOf(w.gh.variables[env].TF_VAR_tonic_publish_keys), setOf(w.source.variables.production.TONIC_PUBLISH_VERIFYING_KEYS));
  assert.deepEqual(setOf(w.source.variables.production.TONIC_STAGING_VERIFYING_KEYS), setOf(w.source.variables.staging.TONIC_PUBLISH_VERIFYING_KEYS));
  assert.deepEqual(w.source.calls.filter((c) => c[0] === "ensureEnvironment"), [
    ["ensureEnvironment", "staging", { reviewer: false }],
    ["ensureEnvironment", "production", { reviewer: true }],
  ]);
  assert.deepEqual(w.cf.calls.map((c) => [c[1], c[2], c[3]]), [
    ["polyphony-tonic-publish-staging", ["account:Workers KV Storage Write"], 90],
    ["polyphony-tonic-publish-production", ["account:Workers KV Storage Write"], 90],
  ]);
});

test("security: the bootstrap prints key ids only, never a seed, token or public key", async () => {
  const w = setup();
  await w.run();
  const text = w.lines.join("\n");
  assert.match(text, /tonic-staging-1/);
  for (const env of ["staging", "production"]) {
    assert.ok(!text.includes(w.source.secrets[env][SEED]));
    assert.ok(!text.includes(w.source.secrets[env].CLOUDFLARE_KV_TOKEN));
  }
  assert.ok(!text.includes(setOf(w.source.variables.staging.TONIC_PUBLISH_VERIFYING_KEYS)[0].x));
});

test("given a second run, everything is kept and nothing is written", async () => {
  const w = setup();
  await w.run();
  const before = [w.gh.calls.length, w.source.calls.filter((c) => c[0] !== "ensureEnvironment").length, w.cf.calls.length];
  await w.run();
  assert.deepEqual([w.gh.calls.length, w.source.calls.filter((c) => c[0] !== "ensureEnvironment").length, w.cf.calls.length], before);
});

test("given a half-made pair (a private key but no public set, or the reverse), the step refuses and changes nothing", async () => {
  for (const [secrets, variables] of [
    [{ staging: { [SEED]: "x" } }, {}],
    [{}, { staging: { TONIC_PUBLISH_KID: "tonic-staging-1", TONIC_PUBLISH_VERIFYING_KEYS: '{"keys":[]}' } }],
  ]) {
    const w = setup({ source: repo(CS, { secrets, variables }) });
    await assert.rejects(w.run(), /staging is half-made.*--rotate tonic-publish-key:staging/);
    assert.deepEqual(w.source.calls.filter((c) => c[0] !== "ensureEnvironment"), []);
    assert.deepEqual(w.cf.calls, []);
  }
});

test("given --rotate tonic-publish-key:<env>, only that key pair is replaced: a new kid, the previous key kept beside it in the content source's set only", async () => {
  const w = setup();
  await w.run();
  const old = setOf(w.source.variables.production.TONIC_PUBLISH_VERIFYING_KEYS)[0];
  const oldSeed = w.source.secrets.production[SEED];
  const stagingSeed = w.source.secrets.staging[SEED];
  const tokens = w.cf.calls.length;
  await w.run(["tonic-publish-key:production"]);
  assert.notEqual(w.source.secrets.production[SEED], oldSeed);
  assert.equal(w.source.secrets.staging[SEED], stagingSeed);
  assert.equal(w.source.variables.production.TONIC_PUBLISH_KID, "tonic-production-2");
  const cs = setOf(w.source.variables.production.TONIC_PUBLISH_VERIFYING_KEYS);
  assert.deepEqual(cs.map((k) => k.kid), ["tonic-production-2", "tonic-production-1"]);
  assert.deepEqual(cs[1], old);
  assert.deepEqual(setOf(w.gh.variables.production.TF_VAR_tonic_publish_keys).map((k) => k.kid), ["tonic-production-2"]);
  assert.equal(w.cf.calls.length, tokens, "the token is kept");
});

test("given --rotate polyphony-tonic-publish-<env>, only that token is replaced (rolled), and the key pair is kept", async () => {
  const w = setup();
  await w.run();
  const seed = w.source.secrets.staging[SEED];
  const token = w.source.secrets.staging.CLOUDFLARE_KV_TOKEN;
  await w.run(["polyphony-tonic-publish-staging"]);
  assert.equal(w.source.secrets.staging[SEED], seed);
  assert.notEqual(w.source.secrets.staging.CLOUDFLARE_KV_TOKEN, token);
  // A roll renews the expiry too: a secret-only roll keeps the old expires_on.
  assert.deepEqual(w.cf.calls.at(-1), ["rollToken", "id-polyphony-tonic-publish-staging", 90]);
});

test("given --rotate tonic-publish:<env>, the key pair and the token are replaced together (the 90-day routine)", async () => {
  const w = setup();
  await w.run();
  const seed = w.source.secrets.staging[SEED];
  const token = w.source.secrets.staging.CLOUDFLARE_KV_TOKEN;
  await w.run(["tonic-publish:staging"]);
  assert.notEqual(w.source.secrets.staging[SEED], seed);
  assert.notEqual(w.source.secrets.staging.CLOUDFLARE_KV_TOKEN, token);
  assert.equal(w.source.variables.staging.TONIC_PUBLISH_KID, "tonic-staging-2");
  assert.deepEqual(w.cf.calls.at(-1), ["rollToken", "id-polyphony-tonic-publish-staging", 90], "the token gets a fresh 90 days");
});

test("given a staging key rotation, then production's copy of staging's public key set is updated in the same run, to the new key only", async () => {
  const w = setup();
  await w.run();
  await w.run(["tonic-publish-key:staging"]);
  assert.deepEqual(setOf(w.source.variables.production.TONIC_STAGING_VERIFYING_KEYS).map((k) => k.kid), ["tonic-staging-2"]);
  assert.deepEqual(setOf(w.source.variables.production.TONIC_STAGING_VERIFYING_KEYS)[0].x, publicOfSeed(w.source.secrets.staging[SEED]));
});

test("security: given a copy the bootstrap can't write, the rotation refuses before the first write", async () => {
  const w = setup();
  await w.run();
  const blocked = setup({ gh: w.gh, source: { ...w.source, canAdmin: async () => false }, cf: w.cf });
  const before = [w.gh.calls.length, w.source.calls.length, w.cf.calls.length];
  await assert.rejects(blocked.run(["tonic-publish-key:staging"]), /can't write .*content source.*nothing was changed/);
  assert.deepEqual([w.gh.calls.length, w.source.calls.length, w.cf.calls.length], before);
  const noPolyphony = setup({ gh: { ...w.gh, canAdmin: async () => false }, source: w.source, cf: w.cf });
  await assert.rejects(noPolyphony.run(["tonic-publish-key:staging"]), /can't write .*nothing was changed/);
  assert.deepEqual([w.gh.calls.length, w.source.calls.length, w.cf.calls.length], before);
});

test("given a rotation that failed part-way, a re-run of the same --rotate converges on the new pair instead of making another", async () => {
  const w = setup();
  await w.run();
  let fail = true;
  const flaky = repo(CS, { secrets: w.source.secrets, variables: w.source.variables, failOn: (env, n) => fail && env === "production" && n === "TONIC_STAGING_VERIFYING_KEYS" });
  const broken = setup({ gh: w.gh, source: flaky, cf: w.cf });
  await assert.rejects(broken.run(["tonic-publish-key:staging"]), /stale: .*TONIC_STAGING_VERIFYING_KEYS.*run the same --rotate again/);
  const newSeed = w.source.secrets.staging[SEED];
  assert.equal(w.source.variables.staging.TONIC_PUBLISH_KID, "tonic-staging-2");
  fail = false;
  await broken.run(["tonic-publish-key:staging"]);
  assert.equal(w.source.secrets.staging[SEED], newSeed, "the new pair is kept, not regenerated");
  assert.equal(w.source.variables.staging.TONIC_PUBLISH_KID, "tonic-staging-2");
  assert.deepEqual(setOf(w.source.variables.production.TONIC_STAGING_VERIFYING_KEYS)[0].kid, "tonic-staging-2");
});

test("planTonicKey: keep, make, rotate, converge and refuse", () => {
  assert.deepEqual(planTonicKey({ env: "staging", hasSeed: true, kid: "tonic-staging-1", copiesAgree: true }), { action: "keep" });
  assert.deepEqual(planTonicKey({ env: "staging", hasSeed: false, kid: null, copiesAgree: true }), { action: "make", kid: "tonic-staging-1" });
  assert.deepEqual(planTonicKey({ env: "staging", hasSeed: true, kid: "tonic-staging-4", copiesAgree: true, rotate: true }), { action: "rotate", kid: "tonic-staging-5" });
  assert.deepEqual(planTonicKey({ env: "staging", hasSeed: true, kid: "tonic-staging-5", copiesAgree: false, rotate: true }), { action: "converge" });
  assert.deepEqual(planTonicKey({ env: "staging", hasSeed: true, kid: "tonic-staging-5", copiesAgree: false }), { action: "converge" });
  assert.match(planTonicKey({ env: "staging", hasSeed: true, kid: null, copiesAgree: true }).refuse, /half-made/);
  assert.deepEqual(planTonicKey({ env: "staging", hasSeed: true, kid: null, copiesAgree: true, rotate: true }), { action: "make", kid: "tonic-staging-1" });
});

test("the config names the content source; a malformed name or an unknown --rotate name is refused, and without one the step is skipped", () => {
  assert.deepEqual(tonicConfigFindings({ content_source: CS }, []), []);
  assert.match(tonicConfigFindings({ content_source: "not a repo" }, []).join(), /content_source/);
  assert.match(tonicConfigFindings({ content_source: CS }, ["tonic-publish-key:local"]).join(), /--rotate tonic-publish-key:local is refused/);
  assert.match(tonicConfigFindings({}, ["tonic-publish:staging"]).join(), /needs content_source/);
  const s = tonicTokenSpecs();
  assert.deepEqual(Object.keys(s), ["polyphony-tonic-publish-staging", "polyphony-tonic-publish-production"]);
  for (const t of Object.values(s)) assert.ok(t.expiresInDays > 0 && t.expiresInDays <= 90);
});

test("security: the real adapter writes the seed on stdin, never in argv, and creates the production environment with Stephen as required reviewer and prevent self-review on", async () => {
  const calls = [];
  const run = (args, input) => {
    calls.push({ args, input });
    if (args[1] === `users/owner-login`) return { status: 0, out: JSON.stringify({ id: 4242 }) };
    if (args[1] === `repos/${CS}`) return { status: 0, out: JSON.stringify({ permissions: { admin: true } }) };
    return { status: 0, out: "{}" };
  };
  const gh = realGh({ repo: CS, run, owner: "owner-login" });
  await gh.setSecret("staging", SEED, "seed-value-example");
  assert.ok(calls.every((c) => !c.args.join(" ").includes("seed-value-example")));
  assert.equal(calls.at(-1).input, "seed-value-example");
  assert.equal(await gh.canAdmin(), true);
  await gh.ensureEnvironment("production", { reviewer: true });
  const put = calls.find((c) => c.args.includes(`repos/${CS}/environments/production`));
  const body = JSON.parse(put.input);
  assert.deepEqual(body.reviewers, [{ type: "User", id: 4242 }]);
  assert.equal(body.prevent_self_review, true);
  assert.deepEqual(body.deployment_branch_policy, { protected_branches: false, custom_branch_policies: true });
  assert.ok(calls.some((c) => c.args.includes("POST") && c.args.includes(`repos/${CS}/environments/production/deployment-branch-policies`) && JSON.parse(c.input).name === "main"));
});

// TON-0005 PR 2b (FU-421): the weekly drift check plans staging and production
// with each root's own public set, so the drift environment holds both copies.
test("given a first run, the drift environment gets each root's public set under its root's prefix", async () => {
  const w = setup();
  await w.run();
  assert.deepEqual(setOf(w.gh.variables.drift.STAGING_TF_VAR_tonic_publish_keys), setOf(w.source.variables.staging.TONIC_PUBLISH_VERIFYING_KEYS));
  assert.deepEqual(setOf(w.gh.variables.drift.PRODUCTION_TF_VAR_tonic_publish_keys), setOf(w.source.variables.production.TONIC_PUBLISH_VERIFYING_KEYS));
  assert.equal(w.gh.variables.drift.TF_VAR_tonic_publish_keys, undefined, "drift plans two roots, so it never holds an unprefixed copy");
});

test("given keys made before the drift copies existed, a re-run keeps the keys and brings every public copy up to date, the drift ones included", async () => {
  const w = setup();
  await w.run();
  const kept = { staging: w.source.secrets.staging[SEED], production: w.source.secrets.production[SEED] };
  delete w.gh.variables.drift.STAGING_TF_VAR_tonic_publish_keys;
  delete w.gh.variables.drift.PRODUCTION_TF_VAR_tonic_publish_keys;
  w.source.calls.length = 0;
  await w.run();
  assert.deepEqual(setOf(w.gh.variables.drift.STAGING_TF_VAR_tonic_publish_keys), setOf(w.source.variables.staging.TONIC_PUBLISH_VERIFYING_KEYS));
  assert.deepEqual(setOf(w.gh.variables.drift.PRODUCTION_TF_VAR_tonic_publish_keys), setOf(w.source.variables.production.TONIC_PUBLISH_VERIFYING_KEYS));
  assert.ok(!w.source.calls.some((c) => c[0] === "setSecret" && c[2] === SEED), "no new key pair");
  assert.match(w.lines.join("\n"), /kept; its public set's copies brought up to date/);
  assert.equal(w.source.secrets.staging[SEED], kept.staging);
  assert.equal(w.source.secrets.production[SEED], kept.production);
});
