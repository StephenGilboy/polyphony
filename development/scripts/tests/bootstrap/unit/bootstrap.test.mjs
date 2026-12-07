// INFRA-0004: the local bootstrap's pieces (D-47, D-172, FU-130, FU-150, FU-151).
import { test } from "node:test";
import assert from "node:assert/strict";
import { agentFindings, probeAnswer, tokenSpecs, runBootstrap } from "../../../bootstrap/lib/bootstrap.mjs";
import { signV4 } from "../../../bootstrap/lib/s3.mjs";

test("given AWS's published SigV4 example (GET object), the signature matches", () => {
  // docs.aws.amazon.com, "Signature Calculations for the Authorization Header", GET Object example.
  const h = signV4({
    method: "GET",
    url: "https://examplebucket.s3.amazonaws.com/test.txt",
    headers: { range: "bytes=0-9" },
    region: "us-east-1",
    accessKeyId: "AKIAIOSFODNN7EXAMPLE",
    secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
    date: new Date("2013-05-24T00:00:00Z"),
  });
  assert.equal(h.authorization, "AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request,SignedHeaders=host;range;x-amz-content-sha256;x-amz-date,Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41");
});

test("given the token specs, staging's deploy token has the Access and notification permissions, production's doesn't, and every read-only token is Read only", () => {
  const s = tokenSpecs();
  const names = (k) => s[k].permissions.map((p) => p.name);
  assert.ok(names("polyphony-deploy-staging").includes("Access: Service Tokens Write"));
  assert.ok(names("polyphony-deploy-staging").includes("Notifications Write"));
  assert.ok(!names("polyphony-deploy-production").some((n) => /^Access|Notifications/.test(n)));
  for (const k of ["polyphony-drift-readonly", "polyphony-plan-readonly-production"]) {
    for (const n of names(k)) assert.match(n, /Read$/, `${k}: ${n}`);
  }
  assert.ok(!names("polyphony-plan-readonly-production").some((n) => /^Access/.test(n)), "no Access reads in the production plan token");
  for (const [k, v] of Object.entries(s)) assert.ok(v.expiresInDays > 0 && v.expiresInDays <= 90, `${k} expires`);
});

test("security: given the agent account with write, never a reviewer, and a token that can't read secrets, the identity checks pass", () => {
  assert.deepEqual(agentFindings({ role: "write", reviewerOn: [], tokenReadsSecrets: false, tokenIsAdmin: false }), []);
});

test("security: given the agent with maintain or admin, as a reviewer, or with a token that reads environment secrets, the bootstrap refuses", () => {
  assert.match(agentFindings({ role: "admin", reviewerOn: [], tokenReadsSecrets: false }).join(), /role is admin/);
  assert.match(agentFindings({ role: "maintain", reviewerOn: [], tokenReadsSecrets: false }).join(), /role is maintain/);
  assert.match(agentFindings({ role: "write", reviewerOn: ["production"], tokenReadsSecrets: false }).join(), /reviewer on production/);
  assert.match(agentFindings({ role: "write", reviewerOn: [], tokenReadsSecrets: true }).join(), /can read environment secrets/);
  assert.match(agentFindings({ role: "write", reviewerOn: [], tokenReadsSecrets: false, tokenIsAdmin: true }).join(), /Administration/);
  assert.match(agentFindings({ role: "write", reviewerOn: [], tokenReadsSecrets: false, tokenWritesDeployments: true }).join(), /Deployments/);
});

// A fake world: GitHub secrets by environment, Cloudflare tokens by name.
function world({ secrets = {}, tokens = {}, agent = "agent-login", drift = "active", deploymentsWrite = false } = {}) {
  const calls = [];
  const shown = [];
  const gh = {
    secretNames: async (env) => Object.keys(secrets[env] ?? {}),
    setSecret: async (env, name, value) => {
      calls.push(["setSecret", env, name]);
      (secrets[env] ??= {})[name] = value;
    },
    variableNames: async () => [],
    setVariable: async (env, name) => calls.push(["setVariable", env, name]),
    agentRole: async () => (agent ? "write" : null),
    reviewersByEnv: async () => ({}),
    agentTokenReadsSecrets: async () => false,
    agentTokenIsAdmin: async () => false,
    agentTokenWritesDeployments: async () => deploymentsWrite,
    workflowState: async () => drift,
    applySettings: async (d) => calls.push(["applySettings", d.environments.production.prevent_self_review]),
    inviteAgent: async () => calls.push(["inviteAgent"]),
  };
  const cf = {
    findToken: async (name) => tokens[name] ?? null,
    createToken: async ({ name }) => {
      calls.push(["createToken", name]);
      tokens[name] = { id: name };
      return { id: name, value: `value-of-${name}` };
    },
    rollToken: async (id) => {
      calls.push(["rollToken", id]);
      return `rolled-${id}`;
    },
  };
  const state = async () => {
    calls.push(["state"]);
    const c = (r) => ({ readWrite: { accessKeyId: `${r}-rw`, secretAccessKey: `${r}-rws` }, readOnly: { accessKeyId: `${r}-ro`, secretAccessKey: `${r}-ros` }, passphrase: `${r}-pass` });
    return { staging: c("staging"), production: c("production"), shared: c("shared") };
  };
  return { calls, shown, secrets, gh, cf, state, show: (t) => shown.push(t) };
}

const inputs = { accountId: "acct", zoneId: "zone", endpoint: "https://r2.example.test", owner: "owner-login", agent: "agent-login", config: { variables: {}, secrets: {} } };

test("given a first run, every environment's secrets are written, and production's TOTP and backup codes are shown once", async () => {
  const w = world();
  await runBootstrap({ ...w, inputs, rotate: [] });
  for (const env of ["staging", "staging-live", "production-plan", "production", "drift"]) assert.ok(Object.keys(w.secrets[env] ?? {}).length > 0, env);
  assert.deepEqual(Object.keys(w.secrets["staging-live"]).sort(), ["AWS_ENDPOINT_URL_S3", "TF_STATE_PASSPHRASE", "TF_STATE_R2_READONLY_ACCESS_KEY_ID", "TF_STATE_R2_READONLY_SECRET_ACCESS_KEY"]);
  assert.equal(w.secrets["staging-live"].TF_STATE_R2_READONLY_ACCESS_KEY_ID, "staging-ro");
  assert.equal(w.secrets.production.SHARED_TF_STATE_PASSPHRASE, "shared-pass");
  assert.match(w.shown.join("\n"), /production TOTP secret/);
  assert.ok(w.calls.some((c) => c[0] === "applySettings" && c[1] === true), "prevent self-review on once the agent checks pass");
});

test("given a second run, nothing is created or written again and it says so", async () => {
  const w = world();
  await runBootstrap({ ...w, inputs, rotate: [] });
  const before = w.calls.length;
  const lines = [];
  await runBootstrap({ ...w, show: () => {}, log: (l) => lines.push(l), inputs, rotate: [] });
  const again = w.calls.slice(before).filter((c) => c[0] !== "applySettings");
  assert.deepEqual(again, []);
  assert.match(lines.join("\n"), /nothing to do/);
});

test("security: given an agent token with Deployments write (it could mark a commit as passed), the bootstrap refuses before any setting changes", async () => {
  const w = world({ deploymentsWrite: true });
  await assert.rejects(runBootstrap({ ...w, log: () => {}, inputs, rotate: [] }), /agent identity: .*Deployments/);
  assert.ok(!w.calls.some((c) => c[0] === "applySettings"), "no settings applied");
});

test("given no agent account yet, the bootstrap applies the settings with prevent self-review off and says D-172's fallback holds", async () => {
  const w = world({ agent: "" });
  const lines = [];
  await runBootstrap({ ...w, log: (l) => lines.push(l), inputs: { ...inputs, agent: "" }, rotate: [] });
  assert.ok(w.calls.some((c) => c[0] === "applySettings" && c[1] === false));
  assert.match(lines.join("\n"), /fallback/);
});

test("security: given drift.yml disabled, the bootstrap fails", async () => {
  const w = world({ drift: "disabled_manually" });
  await assert.rejects(runBootstrap({ ...w, inputs, rotate: [] }), /drift\.yml is disabled_manually/);
});

// The agent-token probes (round 2): an answer means "allowed" or "refused" only
// when GitHub said so; an expired token or a rate limit stops the bootstrap.
const NO_PERMISSION = "Resource not accessible by personal access token";

test("given the deployments write probe's answers, 403 for lack of permission and 404 mean no write, and 409, 422 or a 2xx mean write", () => {
  assert.equal(probeAnswer("write", 403, NO_PERMISSION), false);
  assert.equal(probeAnswer("write", 404, "Not Found"), false);
  for (const status of [201, 202, 409, 422]) assert.equal(probeAnswer("write", status, "Reference does not exist"), true, String(status));
});

test("given the read probes' answers, 200 means allowed, and 403 for lack of permission or 404 mean refused", () => {
  assert.equal(probeAnswer("read", 200, ""), true);
  assert.equal(probeAnswer("read", 403, NO_PERMISSION), false);
  assert.equal(probeAnswer("read", 404, "Not Found"), false);
});

test("security: given a 401 (expired or revoked token), a rate-limit 403, a 429 or a 5xx, every probe fails closed saying it couldn't check", () => {
  const cases = [
    [401, "Bad credentials", /couldn't check.*401.*expired or revoked/],
    [403, "You have exceeded a secondary rate limit. Please wait a few minutes before you try again.", /couldn't check.*403.*rate limit/],
    [403, "API rate limit exceeded for user ID 1.", /couldn't check.*403/],
    [403, "", /couldn't check.*403/],
    [429, "", /couldn't check.*429/],
    [500, "", /couldn't check.*500/],
    [502, "", /couldn't check.*502/],
  ];
  for (const kind of ["read", "write"]) {
    for (const [status, message, re] of cases) assert.throws(() => probeAnswer(kind, status, message), re, `${kind} ${status} ${message}`);
  }
  assert.throws(() => probeAnswer("read", 302, ""), /couldn't check.*302/);
  assert.throws(() => probeAnswer("read", 422, ""), /couldn't check.*422/);
  assert.throws(() => probeAnswer("other", 200, ""), /probe kind/);
});

test("security: given a probe that couldn't check, the bootstrap refuses before any setting changes", async () => {
  const w = world();
  w.gh.agentTokenWritesDeployments = async () => probeAnswer("write", 401, "Bad credentials");
  await assert.rejects(runBootstrap({ ...w, log: () => {}, inputs, rotate: [] }), /couldn't check/);
  assert.ok(!w.calls.some((c) => c[0] === "applySettings"), "no settings applied");
});
