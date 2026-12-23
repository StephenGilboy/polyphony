// INFRA-0004: the local bootstrap's pieces (D-47, D-172, FU-130, FU-150, FU-151).
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EMAIL_SETUP_TOKEN, agentFindings, missingPermissionGroups, samePolicies, tokenPolicies, buildEnv, emailSetupTokenSpec, makeDeriver, planSubjectPepper, probeAnswer, realCf, realGh, subjectConfigFindings, tokenSpecs, runBootstrap } from "../../../bootstrap/lib/bootstrap.mjs";
import { SIGNERS, backupVariableProblems, newIdentity, publicHalves, recipientEntry, signingRootOf } from "../../../backup/lib/recovery-keys.mjs";
import { parsePepper, subjectIdOf } from "../../../deploy/lib/subject.mjs";
import { PRIVATE_CONFIG } from "../../../environments/lib/guard.mjs";
import { signV4 } from "../../../bootstrap/lib/s3.mjs";

test("given the token specs, both deploy tokens can make and change Queues, and the plan and drift tokens read them (FUG-0011 PR 3: Fugue's Queue)", () => {
  const s = tokenSpecs();
  const names = (k) => s[k].permissions.map((p) => p.name);
  for (const k of ["polyphony-deploy-staging", "polyphony-deploy-production"]) {
    assert.ok(names(k).includes("Queues Write"), k);
    assert.equal(s[k].permissions.find((p) => p.name === "Queues Write").scope, "account", k);
  }
  for (const k of ["polyphony-plan-readonly-production", "polyphony-drift-readonly"]) {
    assert.ok(names(k).includes("Queues Read"), k);
    assert.ok(!names(k).includes("Queues Write"), k);
  }
});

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

test("given the token specs, both deploy tokens can write notification policies, only staging's has Access, and every read-only token is Read only", () => {
  const s = tokenSpecs();
  const names = (k) => s[k].permissions.map((p) => p.name);
  assert.ok(names("polyphony-deploy-staging").includes("Access: Service Tokens Write"));
  assert.ok(names("polyphony-deploy-staging").includes("Notifications Write"));
  assert.ok(!names("polyphony-deploy-production").some((n) => /^Access/.test(n)));
  // OPS-0004: production's job applies the shared root's alerts; its plan token reads them.
  assert.ok(names("polyphony-deploy-production").includes("Notifications Write"));
  assert.ok(names("polyphony-plan-readonly-production").includes("Notifications Read"));
  for (const k of ["polyphony-drift-readonly", "polyphony-plan-readonly-production"]) {
    for (const n of names(k)) assert.match(n, /Read$/, `${k}: ${n}`);
  }
  assert.ok(!names("polyphony-plan-readonly-production").some((n) => /^Access/.test(n)), "no Access reads in the production plan token");
  // FU-635 (D-365): production applies the zone's rate limiting rule; its plan and the drift check read it; staging never touches it.
  assert.ok(names("polyphony-deploy-production").includes("Zone WAF Write"));
  assert.ok(names("polyphony-plan-readonly-production").includes("Zone WAF Read"));
  assert.ok(names("polyphony-drift-readonly").includes("Zone WAF Read"));
  assert.ok(!names("polyphony-drift-readonly").includes("Zone WAF Write"));
  assert.ok(!names("polyphony-deploy-staging").some((n) => /^Zone WAF/.test(n)), "staging's token can't change the shared zone's rate limiting rule");
  for (const [k, v] of Object.entries(s)) assert.ok(v.expiresInDays > 0 && v.expiresInDays <= 90, `${k} expires`);
});

test("security: given Cloudflare lists a permission name twice, once per scope, each token policy gets the group of its own scope, whatever the list's order", () => {
  // Cloudflare's /user/tokens/permission_groups, 2026-12-09: "Access: Apps and Policies Write"
  // is listed with zone scope first, then account scope; the zone one in an account policy grants nothing.
  const ZONE = "com.cloudflare.api.account.zone", ACCOUNT = "com.cloudflare.api.account";
  const groups = [
    { id: "apw-zone", name: "Access: Apps and Policies Write", scopes: [ZONE] },
    { id: "apw-account", name: "Access: Apps and Policies Write", scopes: [ACCOUNT] },
    { id: "zone-read", name: "Zone Read", scopes: [ZONE] },
  ];
  const perms = [{ name: "Access: Apps and Policies Write", scope: "account" }, { name: "Zone Read", scope: "zone" }];
  for (const list of [groups, [...groups].reverse()]) {
    const p = tokenPolicies(perms, list, { accountId: "acct", zoneId: "zone" });
    assert.deepEqual(p.map((x) => [Object.keys(x.resources)[0], x.permission_groups.map((g) => g.id)]), [
      ["com.cloudflare.api.account.acct", ["apw-account"]],
      ["com.cloudflare.api.account.zone.zone", ["zone-read"]],
    ]);
  }
  assert.throws(() => tokenPolicies([{ name: "Zone Read", scope: "account" }], groups, { accountId: "a", zoneId: "z" }), /no account-scoped permission group named Zone Read/);
  assert.throws(() => tokenPolicies(perms, [...groups, { id: "apw-account-2", name: "Access: Apps and Policies Write", scopes: [ACCOUNT] }], { accountId: "a", zoneId: "z" }), /2 account-scoped permission groups named Access: Apps and Policies Write/);
});

test("given every token spec, each permission resolves to exactly one group of its scope in a list shaped like Cloudflare's", () => {
  const ZONE = "com.cloudflare.api.account.zone", ACCOUNT = "com.cloudflare.api.account";
  for (const [k, v] of Object.entries(tokenSpecs())) {
    const list = v.permissions.flatMap((p, i) => [{ id: `z${i}`, name: p.name, scopes: [ZONE] }, { id: `a${i}`, name: p.name, scopes: [ACCOUNT] }]);
    const p = tokenPolicies(v.permissions, list, { accountId: "a", zoneId: "z" });
    for (const pol of p) {
      const zone = Object.keys(pol.resources)[0].startsWith(`${ZONE}.`);
      for (const g of pol.permission_groups) assert.equal(g.id[0], zone ? "z" : "a", `${k}: ${g.id}`);
    }
  }
});

test("given the zone check reads URL normalization, every token asks for Sanitize Read on the zone, the one permission that read accepts besides Sanitize Write", () => {
  // developers.cloudflare.com/api/resources/url_normalization/methods/get, 2026-12-09:
  // accepted token permissions are Sanitize Read and Sanitize Write only.
  for (const [k, v] of Object.entries(tokenSpecs())) {
    assert.ok(v.permissions.some((p) => p.name === "Sanitize Read" && p.scope === "zone"), `${k} can read URL normalization`);
    assert.ok(!v.permissions.some((p) => p.name === "Sanitize Write"), `${k} never writes it`);
  }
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

// A fake world: GitHub secrets and variables by environment, Cloudflare
// tokens by name, and a derive adapter computing D-207 with node:crypto (a
// stand-in for the subject-id tool: it trims and lower-cases ASCII only).
// Like GitHub, an environment exists only once applySettings has created it
// (or it was given with secrets or variables): listing a missing one's
// secrets or variables fails as `gh` does on its 404. afterSettings(world)
// runs once applySettings has created the environments (round 2: a pepper
// that "appears" there, as one on an environment the plan missed would).
// githubCase: store names in capitals, as GitHub does with every secret and
// variable name.
/** A whole recovery key, not a text that only says how one starts (D-437). */
const SHOWN_KEY = /AGE-SECRET-KEY-PQ-1[0-9A-Z]{58}/g;
const SCOPE = { account: "com.cloudflare.api.account", zone: "com.cloudflare.api.account.zone" };

function world({ unoffered = [], groups: groupsOver, stale = [], secrets = {}, variables = {}, tokens = {}, agent = "agent-login", drift = "active", deploymentsWrite = false, typed = [], afterSettings, githubCase = false, mail = {} } = {}) {
  const stored = (name) => (githubCase ? name.toUpperCase() : name);
  const calls = [];
  const shown = [];
  const derived = [];
  const environments = new Set([...Object.keys(secrets), ...Object.keys(variables)].filter((e) => e !== "repo"));
  const mustExist = (env, what) => {
    if (env && !environments.has(env)) throw new Error(`gh ${what} list --env ${env} failed (HTTP 404: Not Found)`);
  };
  const gh = {
    environmentExists: async (env) => environments.has(env),
    secretNames: async (env) => {
      mustExist(env, "secret");
      return Object.keys(secrets[env] ?? {});
    },
    setSecret: async (env, name, value) => {
      calls.push(["setSecret", env, name]);
      (secrets[env] ??= {})[stored(name)] = value;
    },
    deleteSecret: async (env, name) => {
      calls.push(["deleteSecret", env, name]);
      const key = Object.keys(secrets[env] ?? {}).find((k) => k.toUpperCase() === name.toUpperCase());
      if (key === undefined) throw new Error(`gh secret delete ${name} --env ${env} failed (HTTP 404)`);
      delete secrets[env][key];
    },
    variableNames: async (env) => {
      mustExist(env, "variable");
      return Object.keys(variables[env ?? "repo"] ?? {});
    },
    variableGet: async (env, name) => variables[env]?.[name],
    setVariable: async (env, name, value) => {
      calls.push(["setVariable", env, name]);
      (variables[env ?? "repo"] ??= {})[stored(name)] = value;
    },
    deleteVariable: async (env, name) => {
      calls.push(["deleteVariable", env, name]);
      const key = Object.keys(variables[env] ?? {}).find((k) => k.toUpperCase() === name.toUpperCase());
      if (key === undefined) throw new Error(`gh variable delete ${name} --env ${env} failed (HTTP 404)`);
      delete variables[env][key];
    },
    agentRole: async () => (agent ? "write" : null),
    reviewersByEnv: async () => ({}),
    agentTokenReadsSecrets: async () => false,
    agentTokenIsAdmin: async () => false,
    agentTokenWritesDeployments: async () => deploymentsWrite,
    workflowState: async () => drift,
    applySettings: async (d) => {
      calls.push(["applySettings", d.environments["production-gate"].prevent_self_review]);
      for (const env of Object.keys(d.environments)) environments.add(env);
      afterSettings?.({ secrets, variables });
    },
    inviteAgent: async () => calls.push(["inviteAgent"]),
  };
  // Every permission group the specs name, at its scope, less `unoffered` (OPS-0004 review, #71).
  const pairs = new Map([...Object.values(tokenSpecs()), emailSetupTokenSpec()].flatMap((t) => t.permissions.map((p) => [`${p.name}|${p.scope}`, p])));
  const offered = [...pairs.values()].filter((p) => !unoffered.includes(p.name)).map((p, i) => ({ id: `g${i}`, name: p.name, scopes: [SCOPE[p.scope]] }));
  const cf = {
    permissionGroups: async () => groupsOver ?? offered,
    findToken: async (name) => tokens[name] ?? null,
    createToken: async ({ name }) => {
      calls.push(["createToken", name]);
      tokens[name] = { id: name };
      return { id: name, value: `value-of-${name}` };
    },
    // stale: token ids minted under an older spec (OPS-0004).
    ensureTokenPermissions: async (id, permissions) => {
      if (!stale.includes(id)) return false;
      calls.push(["ensureTokenPermissions", id, permissions.map((p) => p.name)]);
      stale.splice(stale.indexOf(id), 1);
      return true;
    },
    rollToken: async (id, { expiresInDays } = {}) => {
      calls.push(["rollToken", id, expiresInDays]);
      return `rolled-${id}`;
    },
    // INFRA-0007: staging's mail set-up, through a one-off token.
    deleteToken: async (id) => {
      calls.push(["deleteToken", id]);
      if (mail.deleteFails) throw new Error("Cloudflare API DELETE token answered 503");
      delete tokens[id];
    },
    withToken: (value) => {
      calls.push(["withToken", value]);
      const m = { apex: true, routing: [], sending: [], ...mail };
      const fail = (what) => {
        if (m.failOn === what) throw new Error(`Cloudflare API POST ${what} answered 500`);
      };
      return {
        emailRoutingEnabled: async () => m.apex,
        routingDnsReady: async (name) => m.routing.includes(name),
        enableRoutingDns: async (name) => {
          calls.push(["enableRoutingDns", name]);
          fail("routing");
          m.routing.push(name);
        },
        sendingSubdomains: async () => [...m.sending],
        addSendingSubdomain: async (name) => {
          calls.push(["addSendingSubdomain", name]);
          fail("sending");
          m.sending.push(name);
        },
      };
    },
  };
  const state = async () => {
    calls.push(["state"]);
    const c = (r) => ({ readWrite: { accessKeyId: `${r}-rw`, secretAccessKey: `${r}-rws` }, readOnly: { accessKeyId: `${r}-ro`, secretAccessKey: `${r}-ros` }, passphrase: `${r}-pass` });
    return { staging: c("staging"), production: c("production"), shared: c("shared") };
  };
  const derive = async ({ pepper, email }) => {
    derived.push({ pepper, email });
    const normalised = email.trim().toLowerCase();
    return { email: normalised, subject_id: subjectIdOf(parsePepper(pepper), normalised) };
  };
  const confirm = async (prompt) => {
    calls.push(["confirm", prompt]);
    return typed.shift() ?? "";
  };
  // The Owner pastes back the recovery key he was last shown (OPS-0005), unless a test answers otherwise.
  const ask = async (prompt) => {
    calls.push(["ask", prompt]);
    return shown.join("\n").match(SHOWN_KEY)?.at(-1) ?? "";
  };
  return { calls, shown, derived, secrets, variables, gh, cf, state, derive, confirm, ask, show: (t) => shown.push(t) };
}

const TYPED_EMAIL = { staging: "  Owner+Staging@Example.TEST ", production: "Owner@Example.Test" };
const NORMALISED = { staging: "owner+staging@example.test", production: "owner@example.test" };
const ownerSecrets = () => ({ staging: { POLYPHONY_OWNER_EMAIL: TYPED_EMAIL.staging }, production: { POLYPHONY_OWNER_EMAIL: TYPED_EMAIL.production } });
const inputs = { accountId: "acct", zoneId: "zone", endpoint: "https://r2.example.test", owner: "owner-login", agent: "agent-login", config: { variables: {}, secrets: ownerSecrets() } };

test("given a first run, every environment's secrets are written, and production's TOTP secret is shown once", async () => {
  const w = world();
  await runBootstrap({ ...w, inputs, rotate: [] });
  for (const env of ["staging", "staging-live", "production-plan", "production", "drift"]) assert.ok(Object.keys(w.secrets[env] ?? {}).length > 0, env);
  assert.deepEqual(Object.keys(w.secrets["staging-live"]).sort(), ["AWS_ENDPOINT_URL_S3", "TF_STATE_PASSPHRASE", "TF_STATE_R2_READONLY_ACCESS_KEY_ID", "TF_STATE_R2_READONLY_SECRET_ACCESS_KEY"]);
  assert.equal(w.secrets["staging-live"].TF_STATE_R2_READONLY_ACCESS_KEY_ID, "staging-ro");
  assert.equal(w.secrets.production.SHARED_TF_STATE_PASSPHRASE, "shared-pass");
  assert.match(w.shown.join("\n"), /production TOTP secret/);
  assert.ok(w.calls.some((c) => c[0] === "applySettings" && c[1] === true), "prevent self-review on once the agent checks pass");
  assert.ok(!Object.keys(w.secrets.production).some((n) => /BACKUP_CODE/.test(n)), "no backup codes (D-355)");
});

test("given --rotate owner-totp, a new secret is shown once and the output says Fermata keeps the old one until the next production deploy (FU-703)", async () => {
  const w = world();
  await runBootstrap({ ...w, inputs, rotate: [] });
  const old = w.secrets.production.POLYPHONY_OWNER_TOTP_SECRET;
  const lines = [];
  w.shown.length = 0;
  await runBootstrap({ ...w, log: (l) => lines.push(l), inputs, rotate: ["owner-totp"] });
  assert.notEqual(w.secrets.production.POLYPHONY_OWNER_TOTP_SECRET, old);
  assert.match(w.shown.join("\n"), /production TOTP secret/);
  assert.match(lines.join("\n"), /old secret until the next production deploy is approved.*FU-703/);
  const first = [];
  await runBootstrap({ ...world(), log: (l) => first.push(l), inputs, rotate: [] });
  assert.doesNotMatch(first.join("\n"), /FU-703/, "a first run makes the secret; nothing old to keep");
});

// FER-0012 PR 4 (D-374): staging's Owner TOTP secret comes from the bootstrap too, never derived.
test("given the bootstrap runs without staging's TOTP secret, it makes one in the staging environment and shows it once; a re-run keeps it", async () => {
  const w = world();
  await runBootstrap({ ...w, log: () => {}, inputs, rotate: [] });
  const secret = w.secrets.staging.POLYPHONY_OWNER_TOTP_SECRET;
  assert.match(secret, /^[A-Z2-7]{32}$/, "20 random bytes, unpadded base32");
  assert.notEqual(secret, w.secrets.production.POLYPHONY_OWNER_TOTP_SECRET, "staging and production have their own");
  const shown = w.shown.filter((t) => /staging TOTP secret/.test(t));
  assert.equal(shown.length, 1);
  assert.ok(shown[0].includes(secret));
  assert.ok(!w.shown.filter((t) => /production TOTP secret/.test(t)).some((t) => t.includes(secret)), "staging's secret is shown only in its own block");
  w.shown.length = 0;
  await runBootstrap({ ...w, log: () => {}, inputs, rotate: [] });
  assert.equal(w.secrets.staging.POLYPHONY_OWNER_TOTP_SECRET, secret);
  assert.deepEqual(w.shown.filter((t) => /TOTP secret/.test(t)), []);
});

test("given --rotate owner-totp-staging, only staging's TOTP secret is replaced and shown, and production's is untouched; --rotate owner-totp leaves staging's", async () => {
  const w = world();
  await runBootstrap({ ...w, log: () => {}, inputs, rotate: [] });
  const staging = w.secrets.staging.POLYPHONY_OWNER_TOTP_SECRET;
  const production = w.secrets.production.POLYPHONY_OWNER_TOTP_SECRET;
  w.shown.length = 0;
  const lines = [];
  await runBootstrap({ ...w, log: (l) => lines.push(l), inputs, rotate: ["owner-totp-staging"] });
  assert.notEqual(w.secrets.staging.POLYPHONY_OWNER_TOTP_SECRET, staging);
  assert.equal(w.secrets.production.POLYPHONY_OWNER_TOTP_SECRET, production);
  assert.equal(w.shown.filter((t) => /TOTP secret/.test(t)).length, 1);
  assert.match(w.shown.join("\n"), /staging TOTP secret/);
  assert.match(lines.join("\n"), /staging TOTP: Fermata takes codes from the old secret until the next staging deploy runs.*FU-703/);
  const rotatedStaging = w.secrets.staging.POLYPHONY_OWNER_TOTP_SECRET;
  await runBootstrap({ ...w, log: () => {}, inputs, rotate: ["owner-totp"] });
  assert.equal(w.secrets.staging.POLYPHONY_OWNER_TOTP_SECRET, rotatedStaging);
  assert.notEqual(w.secrets.production.POLYPHONY_OWNER_TOTP_SECRET, production);
});

test("security: staging's TOTP secret is random, not derived from staging's state passphrase (D-374): two fresh worlds make two different secrets", async () => {
  const a = world();
  const b = world();
  await runBootstrap({ ...a, log: () => {}, inputs, rotate: [] });
  await runBootstrap({ ...b, log: () => {}, inputs, rotate: [] });
  assert.notEqual(a.secrets.staging.POLYPHONY_OWNER_TOTP_SECRET, b.secrets.staging.POLYPHONY_OWNER_TOTP_SECRET);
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

test("given GitHub keeps every name in capitals, a second run still writes nothing, lower-case names in settings.json and the config included", async () => {
  const w = world({ githubCase: true });
  const config = {
    variables: { staging: { POLYPHONY_SITE_NAME: "site" }, repo: { polyphony_upstream_owner_names: "owner" } },
    secrets: { ...ownerSecrets(), staging: { ...ownerSecrets().staging, TF_VAR_access_owner_emails: '["owner@example.test"]' } },
  };
  await runBootstrap({ ...w, log: () => {}, inputs: { ...inputs, config }, rotate: [] });
  assert.ok("TF_VAR_ZONE_ID" in w.secrets.staging, "the fake stores names as GitHub does");
  const before = w.calls.length;
  const lines = [];
  await runBootstrap({ ...w, show: () => {}, log: (l) => lines.push(l), inputs: { ...inputs, config }, rotate: [] });
  assert.deepEqual(w.calls.slice(before).filter((c) => c[0] !== "applySettings"), []);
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

// ------------------------------------------- INFRA-0006: the Subject pepper (D-206, D-207)

const writes = (w) => w.calls.filter((c) => ["setSecret", "deleteSecret", "setVariable", "deleteVariable", "applySettings", "inviteAgent", "createToken", "ensureTokenPermissions", "rollToken", "state", "deleteToken", "enableRoutingDns", "addSendingSubdomain"].includes(c[0]));
const PEPPER_WRITES = (w) => w.calls.filter((c) => (c[0] === "setSecret" || c[0] === "setVariable") && /SUBJECT|OWNER_EMAIL/.test(c[2]));
const withConfig = (config) => ({ ...inputs, config: { variables: {}, secrets: ownerSecrets(), ...config } });
const madeAlready = () => {
  const secrets = { staging: { POLYPHONY_SUBJECT_PEPPER: "x", POLYPHONY_OWNER_EMAIL: NORMALISED.staging }, production: { POLYPHONY_SUBJECT_PEPPER: "y", POLYPHONY_OWNER_EMAIL: NORMALISED.production } };
  const variables = { staging: { POLYPHONY_OWNER_SUBJECT_ID: "s".repeat(43) }, production: { POLYPHONY_OWNER_SUBJECT_ID: "p".repeat(43) } };
  return { secrets, variables };
};

// Every way a 32-byte value could be written out, for the leakage sweeps.
const encodings = (b64url) => {
  const b = Buffer.from(b64url, "base64url");
  return [b64url, b.toString("base64"), b.toString("base64").replace(/=+$/, ""), b.toString("hex"), b.toString("hex").toUpperCase()];
};

test("given a fresh staging and production, the bootstrap makes each Subject pepper, stores the Owner email normalised, then sets the Owner SubjectId derived from them", async () => {
  const w = world();
  const lines = [];
  await runBootstrap({ ...w, log: (l) => lines.push(l), inputs, rotate: [] });
  for (const env of ["staging", "production"]) {
    const pepper = w.secrets[env].POLYPHONY_SUBJECT_PEPPER;
    assert.ok(parsePepper(pepper), `${env}: 32 bytes of unpadded base64url`);
    assert.equal(w.secrets[env].POLYPHONY_OWNER_EMAIL, NORMALISED[env], `${env}: the normalised email`);
    assert.equal(w.variables[env].POLYPHONY_OWNER_SUBJECT_ID, subjectIdOf(parsePepper(pepper), NORMALISED[env]), `${env}: derived`);
    const order = PEPPER_WRITES(w).filter((c) => c[1] === env).map((c) => c[2]);
    assert.deepEqual(order, ["POLYPHONY_OWNER_EMAIL", "POLYPHONY_SUBJECT_PEPPER", "POLYPHONY_OWNER_SUBJECT_ID"], `${env}: email, pepper, then the variable`);
  }
  assert.notEqual(w.secrets.staging.POLYPHONY_SUBJECT_PEPPER, w.secrets.production.POLYPHONY_SUBJECT_PEPPER, "each environment's own pepper");
  for (const env of ["staging-live", "production-plan", "drift"]) assert.equal(w.secrets[env]?.POLYPHONY_SUBJECT_PEPPER, undefined, env);
  assert.match(lines.join("\n"), /staging: Subject pepper made/);
  assert.equal(w.variables["production-plan"].POLYPHONY_OWNER_SUBJECT_ID, w.variables.production.POLYPHONY_OWNER_SUBJECT_ID, "D-373: the SubjectId made in this run is mirrored in the same run");
  assert.ok(!lines.some((l) => l.includes(w.variables.production.POLYPHONY_OWNER_SUBJECT_ID)), "the mirror logs names, never a value");
});

test("security: given a fresh run, the Owner email is written only once per environment and only in its normalised form, never as typed", async () => {
  const w = world();
  const written = [];
  const set = w.gh.setSecret;
  w.gh.setSecret = async (env, name, value) => {
    if (name === "POLYPHONY_OWNER_EMAIL") written.push([env, value]);
    return set(env, name, value);
  };
  await runBootstrap({ ...w, log: () => {}, inputs, rotate: [] });
  assert.deepEqual(written.sort(), [["production", NORMALISED.production], ["staging", NORMALISED.staging]]);
});

test("given a fresh repo where staging and production don't exist yet (listing their secrets 404s until the settings create them), the first run makes both peppers", async () => {
  const w = world();
  for (const env of ["staging", "production"]) assert.equal(await w.gh.environmentExists(env), false, `a fresh repo has no ${env}`);
  await assert.rejects(w.gh.secretNames("staging"), /404/, "the fake answers like gh on a missing environment");
  await runBootstrap({ ...w, log: () => {}, inputs, rotate: [] });
  for (const env of ["staging", "production"]) {
    assert.ok(parsePepper(w.secrets[env].POLYPHONY_SUBJECT_PEPPER), `${env}: pepper made`);
    assert.equal(w.variables[env].POLYPHONY_OWNER_SUBJECT_ID, subjectIdOf(parsePepper(w.secrets[env].POLYPHONY_SUBJECT_PEPPER), NORMALISED[env]), `${env}: derived`);
  }
});

test("security: given a fresh repo with no Owner email for production, the bootstrap refuses before any setting, environment or secret is written", async () => {
  const w = world();
  const config = { variables: {}, secrets: { staging: { POLYPHONY_OWNER_EMAIL: TYPED_EMAIL.staging } } };
  await assert.rejects(runBootstrap({ ...w, log: () => {}, inputs: { ...inputs, config }, rotate: [] }), /production: POLYPHONY_OWNER_EMAIL is not in your config/);
  assert.deepEqual(writes(w), [], "nothing written, no environment created");
  for (const env of ["staging", "production"]) assert.equal(await w.gh.environmentExists(env), false, `${env} not created`);
});

test("given an environment that already has its Subject pepper and Owner SubjectId, a re-run keeps both, writes no email, and says so", async () => {
  const w = world();
  await runBootstrap({ ...w, log: () => {}, inputs, rotate: [] });
  const before = w.calls.length;
  const kept = { staging: w.secrets.staging.POLYPHONY_SUBJECT_PEPPER, production: w.secrets.production.POLYPHONY_SUBJECT_PEPPER };
  const lines = [];
  await runBootstrap({ ...w, show: () => {}, log: (l) => lines.push(l), inputs, rotate: [] });
  assert.deepEqual(w.calls.slice(before).filter((c) => c[0] !== "applySettings"), []);
  for (const env of ["staging", "production"]) {
    assert.equal(w.secrets[env].POLYPHONY_SUBJECT_PEPPER, kept[env]);
    assert.match(lines.join("\n"), new RegExp(`${env}: Subject pepper and Owner SubjectId kept`));
  }
  assert.match(lines.join("\n"), /nothing to do/);
});

test("given the Owner email, the bootstrap derives through the derive adapter only, once per made environment, with the email as typed", async () => {
  const w = world();
  await runBootstrap({ ...w, log: () => {}, inputs, rotate: [] });
  assert.deepEqual(w.derived.map((d) => d.email).sort(), [TYPED_EMAIL.production, TYPED_EMAIL.staging].sort());
});

test("security: given a half-made environment (a pepper without the variable, or the variable without a pepper), the bootstrap refuses before changing anything", async () => {
  for (const half of [{ secrets: { staging: { POLYPHONY_SUBJECT_PEPPER: "x" } } }, { variables: { production: { POLYPHONY_OWNER_SUBJECT_ID: "p".repeat(43) } } }]) {
    const w = world(half);
    await assert.rejects(runBootstrap({ ...w, log: () => {}, inputs, rotate: [] }), /half-made .*nothing was changed.*--rotate subject-pepper:/);
    assert.deepEqual(writes(w), [], JSON.stringify(half));
    assert.deepEqual(w.derived, []);
  }
});

test("security: given --rotate subject-pepper:<env> on a half-made environment, it remakes it only when Stephen types that environment's name", async () => {
  const wrong = world({ secrets: { staging: { POLYPHONY_SUBJECT_PEPPER: "x" } }, typed: ["production"] });
  await assert.rejects(runBootstrap({ ...wrong, log: () => {}, inputs, rotate: ["subject-pepper:staging"] }), /staging not confirmed; nothing was changed/);
  assert.deepEqual(writes(wrong), []);
  const right = world({ secrets: { staging: { POLYPHONY_SUBJECT_PEPPER: "x" } }, typed: ["staging"] });
  await runBootstrap({ ...right, log: () => {}, inputs, rotate: ["subject-pepper:staging"] });
  assert.ok(right.calls.some((c) => c[0] === "confirm" && /Type "staging"/.test(c[1])));
  assert.notEqual(right.secrets.staging.POLYPHONY_SUBJECT_PEPPER, "x");
  assert.equal(right.variables.staging.POLYPHONY_OWNER_SUBJECT_ID, subjectIdOf(parsePepper(right.secrets.staging.POLYPHONY_SUBJECT_PEPPER), NORMALISED.staging));
});

test("security: given an environment with both, --rotate subject-pepper:<env>, --rotate POLYPHONY_SUBJECT_PEPPER or --rotate POLYPHONY_OWNER_EMAIL never replaces the pepper or rewrites the Owner SubjectId", async () => {
  for (const rotate of [["subject-pepper:staging"], ["POLYPHONY_SUBJECT_PEPPER"], ["POLYPHONY_OWNER_EMAIL"], ["POLYPHONY_OWNER_SUBJECT_ID"], ["subject-pepper:drift"]]) {
    const w = world({ ...madeAlready(), typed: ["staging"] });
    await assert.rejects(runBootstrap({ ...w, log: () => {}, inputs, rotate }), /refused/, rotate.join());
    assert.deepEqual(writes(w), [], rotate.join());
    assert.equal(w.secrets.staging.POLYPHONY_SUBJECT_PEPPER, "x");
    assert.equal(w.variables.staging.POLYPHONY_OWNER_SUBJECT_ID, "s".repeat(43));
  }
});

test("security: given a config that supplies a pepper or a filled Owner SubjectId, or an Owner email outside staging and production, the bootstrap refuses before changing anything", async () => {
  const cases = [
    { secrets: { ...ownerSecrets(), staging: { ...ownerSecrets().staging, POLYPHONY_SUBJECT_PEPPER: Buffer.alloc(32, 1).toString("base64url") } } },
    { variables: { production: { POLYPHONY_OWNER_SUBJECT_ID: "p".repeat(43) } } },
    { secrets: { ...ownerSecrets(), drift: { POLYPHONY_OWNER_EMAIL: "owner@example.test" } } },
  ];
  for (const config of cases) {
    const w = world();
    await assert.rejects(runBootstrap({ ...w, log: () => {}, inputs: withConfig(config), rotate: [] }), /^Error: config: /, JSON.stringify(config));
    assert.deepEqual(writes(w), []);
  }
  for (const [env, problem] of [["staging", /remove it/], ["production", /makes it now/], ["drift", /staging and production only/]]) {
    assert.ok(subjectConfigFindings(withConfig(cases[["staging", "production", "drift"].indexOf(env)]).config).problems.some((p) => problem.test(p)), env);
  }
});

test("given an old config whose Owner SubjectId is empty, the bootstrap ignores it, says so, and derives it", async () => {
  const w = world();
  const lines = [];
  await runBootstrap({ ...w, log: (l) => lines.push(l), inputs: withConfig({ variables: { staging: { POLYPHONY_OWNER_SUBJECT_ID: "" }, production: { POLYPHONY_OWNER_SUBJECT_ID: "" } } }), rotate: [] });
  assert.match(lines.join("\n"), /staging: POLYPHONY_OWNER_SUBJECT_ID in the config is empty and ignored/);
  assert.match(w.variables.staging.POLYPHONY_OWNER_SUBJECT_ID, /^[A-Za-z0-9_-]{43}$/);
});

test("given a fresh environment with no Owner email in the config, the bootstrap refuses naming it, before changing anything", async () => {
  const w = world();
  await assert.rejects(runBootstrap({ ...w, log: () => {}, inputs: withConfig({ secrets: { staging: ownerSecrets().staging } }), rotate: [] }), /production: POLYPHONY_OWNER_EMAIL is not in your config's secrets\.production/);
  assert.deepEqual(writes(w), []);
});

test("security: given staging's and production's Owner SubjectIds come out equal (both made, or one kept and one made), the bootstrap refuses before any write", async () => {
  const same = Buffer.alloc(32, 9).toString("base64url");
  const both = world();
  await assert.rejects(runBootstrap({ ...both, log: () => {}, inputs: withConfig({ secrets: { staging: { POLYPHONY_OWNER_EMAIL: "owner@example.test" }, production: { POLYPHONY_OWNER_EMAIL: "owner@example.test" } } }), randomPepper: () => same, rotate: [] }), /Owner SubjectIds are equal.*nothing was changed/);
  assert.deepEqual(writes(both), []);
  const id = subjectIdOf(parsePepper(same), "owner@example.test");
  const kept = world({ secrets: { staging: { POLYPHONY_SUBJECT_PEPPER: "x" } }, variables: { staging: { POLYPHONY_OWNER_SUBJECT_ID: id } } });
  await assert.rejects(runBootstrap({ ...kept, log: () => {}, inputs: withConfig({ secrets: { production: { POLYPHONY_OWNER_EMAIL: "Owner@example.test" } } }), randomPepper: () => same, rotate: [] }), /Owner SubjectIds are equal/);
  assert.deepEqual(writes(kept), []);
});

test("security: given a run that makes, keeps and refuses peppers, no log line, shown text or error carries a pepper in any encoding, or the Owner email", async () => {
  const captured = [];
  const w = world();
  const run = (extra = {}) => runBootstrap({ ...w, show: (t) => { w.shown.push(t); captured.push(t); }, log: (l) => captured.push(l), inputs, rotate: [], ...extra });
  await run();
  await run();
  await run({ rotate: ["subject-pepper:staging"] }).catch((e) => captured.push(e.message));
  const peppers = ["staging", "production"].map((e) => w.secrets[e].POLYPHONY_SUBJECT_PEPPER);
  const text = captured.join("\n");
  for (const p of peppers) for (const enc of encodings(p)) assert.ok(!text.includes(enc), "a pepper reached the output");
  for (const e of [...Object.values(TYPED_EMAIL).map((x) => x.trim()), ...Object.values(NORMALISED)]) assert.ok(!text.toLowerCase().includes(e.toLowerCase()), "an Owner email reached the output");
  assert.ok(!w.shown.join("\n").includes("SUBJECT_PEPPER"), "the pepper is never shown");
});

test("given each pepper state, the plan is make, keep or a refusal, and a remake needs the half-made state", () => {
  const plan = (o) => planSubjectPepper({ env: "staging", ownerEmailGiven: true, ...o });
  assert.deepEqual(plan({ hasPepper: false, hasSubjectId: false }), { action: "make" });
  assert.deepEqual(plan({ hasPepper: true, hasSubjectId: true }), { action: "keep" });
  assert.match(plan({ hasPepper: true, hasSubjectId: false }).refuse, /half-made/);
  assert.match(plan({ hasPepper: false, hasSubjectId: true }).refuse, /half-made/);
  assert.equal(plan({ hasPepper: true, hasSubjectId: false, remake: true }).action, "make");
  assert.match(plan({ hasPepper: true, hasSubjectId: true, remake: true }).refuse, /orphan every Subject/);
  assert.match(plan({ hasPepper: false, hasSubjectId: false, remake: true }).refuse, /only for a half-made/);
  assert.match(plan({ hasPepper: false, hasSubjectId: false, ownerEmailGiven: false }).refuse, /POLYPHONY_OWNER_EMAIL is not in your config/);
});

// ------------- round 2: whether an environment, its pepper or its SubjectId exists

const SERVER_ERROR = () => new Error("gh api failed (HTTP 502)");

test("security: given GitHub can't say whether staging or production exists (any answer but a 404), the bootstrap refuses with nothing written", async () => {
  for (const seeded of [{}, madeAlready()]) {
    const w = world(seeded);
    w.gh.environmentExists = async () => {
      throw SERVER_ERROR();
    };
    await assert.rejects(runBootstrap({ ...w, log: () => {}, inputs, rotate: [] }), /502/);
    assert.deepEqual(writes(w), [], "nothing written, no environment created");
  }
});

test("security: given listing an existing environment's secrets or variables fails, the bootstrap refuses with nothing written, never reading it as 'no pepper'", async () => {
  for (const which of ["secretNames", "variableNames"]) {
    for (const env of ["staging", "production"]) {
      const w = world(madeAlready());
      const kept = { ...w.secrets[env] };
      const real = w.gh[which];
      w.gh[which] = async (e) => {
        if (e === env) throw SERVER_ERROR();
        return real(e);
      };
      await assert.rejects(runBootstrap({ ...w, log: () => {}, inputs, rotate: [] }), /502/, `${which} ${env}`);
      assert.deepEqual(writes(w), [], `${which} ${env}: nothing written`);
      assert.deepEqual(w.secrets[env], kept, `${which} ${env}: the pepper is untouched`);
    }
  }
});

test("security: given an environment missing when the peppers were planned whose pepper or SubjectId is there once the settings are applied, the bootstrap refuses before writing any pepper, email or SubjectId", async () => {
  const appear = [
    ["staging", "secrets", "POLYPHONY_SUBJECT_PEPPER"],
    ["production", "secrets", "POLYPHONY_SUBJECT_PEPPER"],
    ["staging", "variables", "POLYPHONY_OWNER_SUBJECT_ID"],
    ["production", "variables", "POLYPHONY_OWNER_SUBJECT_ID"],
  ];
  for (const [env, kind, name] of appear) {
    const w = world({
      afterSettings: (s) => {
        (s[kind][env] ??= {})[name] = "already-there";
      },
    });
    await assert.rejects(runBootstrap({ ...w, log: () => {}, inputs, rotate: [] }), new RegExp(`${env}: .*${name}.* appeared`), `${env} ${name}`);
    assert.deepEqual(PEPPER_WRITES(w), [], `${env} ${name}: no pepper, email or SubjectId written in any environment`);
    assert.equal(w[kind][env][name], "already-there", `${env} ${name}: kept`);
  }
});

test("security: given a half-made environment being remade, a pepper or SubjectId that changes after the plan makes the bootstrap refuse before writing", async () => {
  const w = world({
    secrets: { staging: { POLYPHONY_SUBJECT_PEPPER: "x" } },
    typed: ["staging"],
    afterSettings: (s) => {
      s.variables.staging = { POLYPHONY_OWNER_SUBJECT_ID: "s".repeat(43) };
    },
  });
  await assert.rejects(runBootstrap({ ...w, log: () => {}, inputs, rotate: ["subject-pepper:staging"] }), /staging: .*POLYPHONY_OWNER_SUBJECT_ID.* appeared/);
  assert.deepEqual(PEPPER_WRITES(w), []);
  assert.equal(w.secrets.staging.POLYPHONY_SUBJECT_PEPPER, "x");
  const gone = world({
    secrets: { staging: { POLYPHONY_SUBJECT_PEPPER: "x" } },
    typed: ["staging"],
    afterSettings: (s) => {
      delete s.secrets.staging.POLYPHONY_SUBJECT_PEPPER;
    },
  });
  await assert.rejects(runBootstrap({ ...gone, log: () => {}, inputs, rotate: ["subject-pepper:staging"] }), /staging: POLYPHONY_SUBJECT_PEPPER went away/);
  assert.deepEqual(PEPPER_WRITES(gone), []);
});

// The real gh adapter against a fake `gh` (run(args, input) -> { status, out }):
// a repo with 150 environments, so GitHub's pages hold 100 at most and
// staging and production sit on page 2. --include puts the HTTP status line
// first in stdout, as gh does, on a refusal too.
function fakeGhRun({ count = 150, place = { staging: 130, production: 140 }, reviewers = {}, answer = {} } = {}) {
  const names = Array.from({ length: count }, (_, i) => `env-${i}`);
  for (const [n, i] of Object.entries(place)) names[i] = n;
  const env = (name) => ({ name, protection_rules: reviewers[name] ? [{ type: "required_reviewers", reviewers: reviewers[name].map((login) => ({ reviewer: { login } })) }] : [] });
  const asked = [];
  const included = (code, reason, body) => `HTTP/2.0 ${code} ${reason}\r\nContent-Type: application/json; charset=utf-8\r\n\r\n${JSON.stringify(body)}`;
  const run = (args) => {
    asked.push(args.join(" "));
    const path = args.find((a) => a.startsWith("repos/"));
    const one = /^repos\/o\/r\/environments\/([^/?]+)$/.exec(path ?? "");
    if (one) {
      const name = decodeURIComponent(one[1]);
      assert.ok(args.includes("--include"), "an environment lookup reads the HTTP status");
      if (answer[name]) return { status: 1, out: included(answer[name], "Error", { message: "nope" }) };
      return names.includes(name) ? { status: 0, out: included(200, "OK", env(name)) } : { status: 1, out: included(404, "Not Found", { message: "Not Found" }) };
    }
    const list = /^repos\/o\/r\/environments\?(.*)$/.exec(path ?? "");
    if (list) {
      const q = new URLSearchParams(list[1]);
      const per = Math.min(Number(q.get("per_page") ?? 30), 100);
      const page = Number(q.get("page") ?? 1);
      return { status: 0, out: JSON.stringify({ total_count: names.length, environments: names.slice((page - 1) * per, page * per).map(env) }) };
    }
    throw new Error(`fake gh: unexpected ${args.join(" ")}`);
  };
  return { run, asked };
}

test("given a repo whose staging and production would be on the environment list's second page, the real adapter finds both, and a missing one only on GitHub's 404", async () => {
  const f = fakeGhRun();
  const gh = realGh({ repo: "o/r", agent: "agent-login", agentToken: "t", run: f.run });
  assert.equal(await gh.environmentExists("staging"), true);
  assert.equal(await gh.environmentExists("production"), true);
  const fresh = realGh({ repo: "o/r", run: fakeGhRun({ place: {} }).run });
  assert.equal(await fresh.environmentExists("staging"), false, "a 404 means missing");
});

test("security: given any environment lookup answer but 200 or 404 (401, a 403, 429, a 5xx, no HTTP status), the real adapter throws instead of reading it as missing", async () => {
  for (const code of [401, 403, 429, 500, 502]) {
    const gh = realGh({ repo: "o/r", run: fakeGhRun({ answer: { staging: code } }).run });
    await assert.rejects(gh.environmentExists("staging"), new RegExp(`couldn't tell whether the staging environment exists.*${code}`), String(code));
  }
  const silent = realGh({ repo: "o/r", run: () => ({ status: 1, out: "" }) });
  await assert.rejects(silent.environmentExists("staging"), /couldn't tell whether the staging environment exists/);
  const other = realGh({ repo: "o/r", run: () => ({ status: 0, out: 'HTTP/2.0 200 OK\r\n\r\n{"name":"production"}' }) });
  await assert.rejects(other.environmentExists("staging"), /couldn't tell whether the staging environment exists/, "a 200 for another name doesn't count");
  const failed = realGh({ repo: "o/r", run: () => ({ status: 1, out: 'HTTP/2.0 200 OK\r\n\r\n{"name":"staging"}' }) });
  await assert.rejects(failed.environmentExists("staging"), /couldn't tell whether the staging environment exists/, "gh failing after a 200 doesn't count");
});

test("security: given an agent account that is a reviewer on an environment past the list's first page, the real adapter reports it", async () => {
  const f = fakeGhRun({ reviewers: { "env-120": ["agent-login"], staging: ["owner-login"] } });
  const gh = realGh({ repo: "o/r", run: f.run });
  const r = await gh.reviewersByEnv();
  assert.equal(Object.keys(r).length, 150, "every page read");
  assert.deepEqual(r["env-120"], ["agent-login"]);
  assert.deepEqual(r.staging, ["owner-login"]);
  assert.deepEqual(r["env-0"], []);
});

// The real derive adapter, against a stub cargo that leaves a stub binary.
// Both record their argv, environment and stdin into this test's scratch dir.
function stubTools() {
  const dir = mkdtempSync(join(tmpdir(), "subject-id-stub-"));
  const bin = join(dir, "bin");
  mkdirSync(bin);
  const record = join(dir, "record.jsonl");
  const node = process.execPath;
  // The stub binary computes the real answer with node:crypto, so the test
  // also checks the adapter reads what the tool writes.
  const tool = `#!${node}
const fs = require("node:fs"), { createHmac } = require("node:crypto");
const input = fs.readFileSync(0, "utf8");
fs.appendFileSync(${JSON.stringify(record)}, JSON.stringify({ who: "subject-id", argv: process.argv.slice(2), env: process.env, stdinBytes: input.length }) + "\\n");
const { pepper, email } = JSON.parse(input);
const e = email.trim().toLowerCase();
process.stdout.write(JSON.stringify({ email: e, subject_id: createHmac("sha256", Buffer.from(pepper, "base64url")).update(e).digest("base64url") }) + "\\n");
`;
  writeFileSync(join(bin, "cargo"), `#!${node}
const fs = require("node:fs"), path = require("node:path");
const argv = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(record)}, JSON.stringify({ who: "cargo", argv, env: process.env, cwd: process.cwd() }) + "\\n");
const t = argv[argv.indexOf("--target-dir") + 1];
fs.mkdirSync(path.join(t, "debug"), { recursive: true });
fs.writeFileSync(path.join(t, "debug", "subject-id"), ${JSON.stringify(tool)}, { mode: 0o755 });
`, { mode: 0o755 });
  const read = () => readFileSync(record, "utf8").trim().split("\n").map((l) => JSON.parse(l));
  return { dir, bin, read };
}

test("security: given the real derive adapter, cargo builds with only PATH, HOME and the Rust tool homes and an explicit target dir, and the tool runs with an empty environment and the input on stdin only", async () => {
  const t = stubTools();
  const SENT = "sentinel-bootstrap-env-5d1e";
  const parent = { PATH: `${t.bin}:/usr/bin:/bin`, HOME: t.dir, CARGO_HOME: join(t.dir, "cargo"), RUSTUP_HOME: join(t.dir, "rustup"), BOOTSTRAP_CF_TOKEN: SENT, BOOTSTRAP_AGENT_TOKEN: SENT, GH_TOKEN: SENT, GITHUB_TOKEN: SENT, CARGO_TARGET_DIR: join(t.dir, "elsewhere"), HTTPS_PROXY: "http://proxy.example.test" };
  const derive = makeDeriver({ repo: t.dir, env: parent });
  const pepper = Buffer.alloc(32, 3).toString("base64url");
  const a = await derive({ pepper, email: " Owner@Example.Test " });
  const b = await derive({ pepper, email: "other@example.test" });
  assert.equal(a.email, "owner@example.test");
  assert.equal(a.subject_id, subjectIdOf(parsePepper(pepper), "owner@example.test"));
  assert.equal(b.email, "other@example.test");
  const rec = t.read();
  const cargo = rec.filter((r) => r.who === "cargo");
  assert.equal(cargo.length, 1, "built once per run");
  assert.deepEqual(cargo[0].argv, ["build", "--quiet", "--locked", "-p", "subject-id", "--target-dir", join(t.dir, "target")]);
  assert.equal(cargo[0].cwd, t.dir);
  const cargoEnv = Object.keys(cargo[0].env).filter((k) => !/^(PWD|SHLVL|_|OLDPWD)$/.test(k));
  for (const k of cargoEnv) assert.ok(["PATH", "HOME", "CARGO_HOME", "RUSTUP_HOME"].includes(k), `cargo got ${k}`);
  for (const r of rec.filter((x) => x.who === "subject-id")) {
    assert.deepEqual(r.argv, [], "nothing in argv");
    assert.deepEqual(Object.keys(r.env).filter((k) => !/^(PWD|SHLVL|_)$/.test(k)), [], "an empty environment");
    assert.ok(r.stdinBytes > 0, "the input came on stdin");
  }
  const all = JSON.stringify(rec.map((r) => ({ argv: r.argv, env: r.env })));
  assert.ok(!all.includes(SENT), "a token reached cargo or the tool");
  assert.ok(!all.includes(pepper) && !all.toLowerCase().includes("owner@example.test"), "the pepper or the email in an argv or environment");
  rmSync(t.dir, { recursive: true, force: true });
});

test("security: given the tool refuses the email, the adapter fails with the reason code only, and nothing in its error quotes the input", async () => {
  const dir = mkdtempSync(join(tmpdir(), "subject-id-refuse-"));
  const pepper = Buffer.alloc(32, 4).toString("base64url");
  const run = (cmd) => (cmd === "cargo" ? { status: 0 } : { status: 1, stdout: "", stderr: "subject-id: invalid email: non-ASCII character\n" });
  const derive = makeDeriver({ repo: dir, env: { PATH: "/usr/bin" }, run });
  await assert.rejects(derive({ pepper, email: "Kelvin@example.test" }), (e) => /invalid email: non-ASCII character/.test(e.message) && !e.message.includes(pepper) && !e.message.includes("elvin"));
  const failing = makeDeriver({ repo: dir, env: { PATH: "/usr/bin" }, run: () => ({ status: 101 }) });
  await assert.rejects(failing({ pepper, email: "owner@example.test" }), /cargo build -p subject-id failed/);
  rmSync(dir, { recursive: true, force: true });
});

test("given a parent environment, buildEnv keeps only PATH, HOME, CARGO_HOME and RUSTUP_HOME", () => {
  assert.deepEqual(buildEnv({ PATH: "/p", HOME: "/h", CARGO_HOME: "/c", RUSTUP_HOME: "/r", CARGO_TARGET_DIR: "/t", BOOTSTRAP_CF_TOKEN: "t", RUSTFLAGS: "x", HTTPS_PROXY: "y" }), { PATH: "/p", HOME: "/h", CARGO_HOME: "/c", RUSTUP_HOME: "/r" });
  assert.deepEqual(buildEnv({ PATH: "/p", HOME: "/h" }), { PATH: "/p", HOME: "/h" });
});

test("given --rotate on an API token, the token is rolled with a fresh expiry from its spec", async () => {
  const w = world();
  await runBootstrap({ ...w, inputs, rotate: [] });
  await runBootstrap({ ...w, show: () => {}, log: () => {}, inputs, rotate: ["polyphony-deploy-staging"] });
  assert.deepEqual(w.calls.filter((c) => c[0] === "rollToken"), [["rollToken", "polyphony-deploy-staging", 90]]);
});

test("given a token roll against Cloudflare's API, the token's expires_on is renewed (policies kept) before its value is rolled", async () => {
  const sent = [];
  const policies = [{ effect: "allow", resources: { "com.cloudflare.api.account.acct": "*" }, permission_groups: [{ id: "g1" }] }];
  const fetch = async (url, init) => {
    const body = init.body ? JSON.parse(init.body) : undefined;
    sent.push([init.method, new URL(url).pathname, body]);
    const result = init.method === "GET" ? { id: "t1", name: "polyphony-deploy-staging", status: "active", policies, expires_on: "2026-01-01T00:00:00Z" } : init.method === "PUT" && url.endsWith("/value") ? "new-secret" : { id: "t1" };
    return new Response(JSON.stringify({ success: true, result }), { status: 200 });
  };
  const cf = realCf({ token: "t", accountId: "acct", zoneId: "zone", fetch });
  // A fixed clock (FU-543): with the real one, the call could cross a second
  // boundary after `before` was read, and expires_on (whole seconds) then
  // landed a fraction of a second past 90 days.
  const before = Date.parse("2027-01-01T00:00:00.700Z");
  const realNow = Date.now;
  Date.now = () => before;
  try {
    assert.equal(await cf.rollToken("t1", { expiresInDays: 90 }), "new-secret");
  } finally {
    Date.now = realNow;
  }
  assert.deepEqual(sent.map(([m, p]) => `${m} ${p}`), ["GET /client/v4/user/tokens/t1", "PUT /client/v4/user/tokens/t1", "PUT /client/v4/user/tokens/t1/value"]);
  const update = sent[1][2];
  assert.equal(update.name, "polyphony-deploy-staging");
  assert.deepEqual(update.policies, policies);
  assert.equal(update.expires_on, "2027-04-01T00:00:00Z", "90 days on, in whole seconds");
});

// OPS-0004: a token minted under an older spec (production's, before it had
// Notifications Write) is brought in line on a re-run, its value kept.
test("given production's deploy token minted before OPS-0004, a re-run gives it the spec's permissions and keeps its value and secret", async () => {
  const w = world();
  await runBootstrap({ ...w, inputs, rotate: [] });
  const w2 = world({ secrets: w.secrets, variables: w.variables, tokens: { "polyphony-deploy-production": { id: "polyphony-deploy-production" } }, stale: ["polyphony-deploy-production"] });
  const logged = [];
  await runBootstrap({ ...w2, show: () => {}, log: (l) => logged.push(l), inputs, rotate: [] });
  const ensured = w2.calls.filter((c) => c[0] === "ensureTokenPermissions");
  assert.equal(ensured.length, 1);
  assert.equal(ensured[0][1], "polyphony-deploy-production");
  assert.ok(ensured[0][2].includes("Notifications Write"));
  assert.deepEqual(w2.calls.filter((c) => ["rollToken", "createToken"].includes(c[0]) || (c[0] === "setSecret" && c[2] === "CLOUDFLARE_API_TOKEN")), [], "no roll, no new token, no secret write");
  assert.match(logged.join("\n"), /polyphony-deploy-production: permissions brought in line/);
  const w3 = world({ secrets: w2.secrets, variables: w2.variables, tokens: { "polyphony-deploy-production": { id: "polyphony-deploy-production" } } });
  await runBootstrap({ ...w3, show: () => {}, log: () => {}, inputs, rotate: [] });
  assert.deepEqual(w3.calls.filter((c) => ["ensureTokenPermissions", "rollToken", "createToken"].includes(c[0])), [], "a third run changes no token");
});

test("given two policy lists, samePolicies compares effect, resources and permission group ids in any order", () => {
  const p = (ids, res = "com.cloudflare.api.account.acct") => ({ effect: "allow", resources: { [res]: "*" }, permission_groups: ids.map((id) => ({ id, name: `n-${id}` })) });
  assert.ok(samePolicies([p(["a", "b"]), p(["z"], "com.cloudflare.api.account.zone.zone")], [p(["z"], "com.cloudflare.api.account.zone.zone"), p(["b", "a"])]));
  assert.ok(!samePolicies([p(["a"])], [p(["a", "b"])]), "a missing group");
  assert.ok(!samePolicies([p(["a"])], [p(["a"], "com.cloudflare.api.account.other")]), "another resource");
  assert.ok(!samePolicies([p(["a"])], [{ ...p(["a"]), effect: "deny" }]), "another effect");
});

test("given a token against Cloudflare's API, ensureTokenPermissions writes the spec's policies (expiry kept) only when they differ, and never rolls the value", async () => {
  const groups = [{ id: "g-workers", name: "Workers Scripts Write", scopes: ["com.cloudflare.api.account"] }, { id: "g-notify", name: "Notifications Write", scopes: ["com.cloudflare.api.account"] }];
  const run = async (current) => {
    const sent = [];
    const fetch = async (url, init) => {
      const path = new URL(url).pathname;
      const body = init.body ? JSON.parse(init.body) : undefined;
      sent.push([init.method, path, body]);
      const result = path.endsWith("/permission_groups") ? groups : init.method === "GET" ? { id: "t1", name: "polyphony-deploy-production", status: "active", policies: current, expires_on: "2027-03-01T00:00:00Z" } : { id: "t1" };
      return new Response(JSON.stringify({ success: true, result }), { status: 200 });
    };
    const cf = realCf({ token: "t", accountId: "acct", zoneId: "zone", fetch });
    const changed = await cf.ensureTokenPermissions("t1", [{ name: "Workers Scripts Write", scope: "account" }, { name: "Notifications Write", scope: "account" }]);
    return { changed, sent };
  };
  const res = { "com.cloudflare.api.account.acct": "*" };
  const old = await run([{ id: "p1", effect: "allow", resources: res, permission_groups: [{ id: "g-workers", name: "Workers Scripts Write" }] }]);
  assert.equal(old.changed, true);
  const put = old.sent.filter(([m]) => m === "PUT");
  assert.equal(put.length, 1);
  assert.equal(put[0][1], "/client/v4/user/tokens/t1", "the token, not its value");
  assert.deepEqual(put[0][2].policies, [{ effect: "allow", resources: res, permission_groups: [{ id: "g-workers" }, { id: "g-notify" }] }]);
  assert.equal(put[0][2].expires_on, "2027-03-01T00:00:00Z");
  assert.equal(put[0][2].name, "polyphony-deploy-production");
  const same = await run([{ id: "p1", effect: "allow", resources: res, permission_groups: [{ id: "g-notify" }, { id: "g-workers" }] }]);
  assert.equal(same.changed, false);
  assert.deepEqual(same.sent.filter(([m]) => m !== "GET"), [], "nothing written");
});

// INFRA-0007 (Dec 10 decision): staging's Email Routing DNS and Email Sending
// subdomain, made once with the Owner's token through a one-off token that is
// deleted again, never with CI's.
const STAGING_HOST = "staging.example.test";
const withHost = (host = STAGING_HOST) => withConfig({ variables: { staging: { POLYPHONY_STAGING_HOST: host } } });
const mailCalls = (w) => w.calls.filter((c) => ["createToken", "withToken", "enableRoutingDns", "addSendingSubdomain", "deleteToken"].includes(c[0]) && (c[0] !== "createToken" || c[1] === EMAIL_SETUP_TOKEN));

test("given staging's host and Email Routing on the apex, the bootstrap enables routing DNS and the sending subdomain on staging's host through a one-off token, deletes it, and records the host", async () => {
  const w = world();
  await runBootstrap({ ...w, log: () => {}, inputs: withHost(), rotate: [] });
  assert.deepEqual(mailCalls(w), [
    ["createToken", EMAIL_SETUP_TOKEN],
    ["withToken", `value-of-${EMAIL_SETUP_TOKEN}`],
    ["enableRoutingDns", STAGING_HOST],
    ["addSendingSubdomain", STAGING_HOST],
    ["deleteToken", EMAIL_SETUP_TOKEN],
  ]);
  assert.equal(w.variables.staging.POLYPHONY_STAGING_MAIL_HOST, STAGING_HOST);
});

test("given the one-off token's spec, it holds only Zone Settings Write on the zone and Email Sending Write on the account (the only scope Cloudflare offers it at), for a day", () => {
  const spec = emailSetupTokenSpec();
  assert.deepEqual(spec.permissions, [{ name: "Zone Settings Write", scope: "zone" }, { name: "Email Sending Write", scope: "account" }]);
  assert.equal(spec.expiresInDays, 1);
  for (const t of Object.values(tokenSpecs())) assert.ok(!t.permissions.some((p) => p.name === "Zone Settings Write" || p.name === "Email Sending Write"), "no CI token gets them (Dec 10 decision)");
});

test("given a second run, the mail set-up is not repeated: no token is minted and nothing is enabled", async () => {
  const w = world();
  await runBootstrap({ ...w, log: () => {}, inputs: withHost(), rotate: [] });
  const before = mailCalls(w).length;
  const lines = [];
  await runBootstrap({ ...w, log: (l) => lines.push(l), inputs: withHost(), rotate: [] });
  assert.equal(mailCalls(w).length, before);
  assert.match(lines.join("\n"), /staging mail: already set up for staging's host/);
});

test("given routing DNS or the sending subdomain already there, the bootstrap enables only what is missing", async () => {
  const w = world({ mail: { routing: [STAGING_HOST], sending: [{ name: STAGING_HOST }] } });
  await runBootstrap({ ...w, log: () => {}, inputs: withHost(), rotate: [] });
  assert.deepEqual(mailCalls(w).map((c) => c[0]), ["createToken", "withToken", "deleteToken"]);
  assert.equal(w.variables.staging.POLYPHONY_STAGING_MAIL_HOST, STAGING_HOST);
});

test("security: given Email Routing off on the apex, the bootstrap refuses before any GitHub write, never onboards the apex, and deletes the one-off token", async () => {
  const w = world({ mail: { apex: false } });
  await assert.rejects(runBootstrap({ ...w, log: () => {}, inputs: withHost(), rotate: [] }), /staging mail: Email Routing is not on for the zone's apex.*FU-135/);
  assert.deepEqual(mailCalls(w).map((c) => c[0]), ["createToken", "withToken", "deleteToken"]);
  assert.deepEqual(writes(w).filter((c) => !["createToken", "deleteToken"].includes(c[0])), []);
});

test("security: given a Cloudflare failure part way, the one-off token is still deleted and the host is not recorded", async () => {
  for (const failOn of ["routing", "sending"]) {
    const w = world({ mail: { failOn } });
    await assert.rejects(runBootstrap({ ...w, log: () => {}, inputs: withHost(), rotate: [] }), /answered 500/);
    assert.equal(mailCalls(w).at(-1)[0], "deleteToken", failOn);
    assert.equal(w.variables.staging?.POLYPHONY_STAGING_MAIL_HOST, undefined, failOn);
  }
});

test("security: given a one-off token left by a run that died before deleting it, the bootstrap deletes it first and mints a new one, never reusing it", async () => {
  const w = world({ tokens: { [EMAIL_SETUP_TOKEN]: { id: "leftover-id" } } });
  await runBootstrap({ ...w, log: () => {}, inputs: withHost(), rotate: [] });
  assert.deepEqual(mailCalls(w).slice(0, 3), [["deleteToken", "leftover-id"], ["createToken", EMAIL_SETUP_TOKEN], ["withToken", `value-of-${EMAIL_SETUP_TOKEN}`]]);
});

test("given a Cloudflare failure and then a failed token delete, the bootstrap reports the first failure and says the next run deletes the token", async () => {
  const w = world({ mail: { failOn: "routing", deleteFails: true } });
  const lines = [];
  await assert.rejects(runBootstrap({ ...w, log: (l) => lines.push(l), inputs: withHost(), rotate: [] }), /POST routing answered 500/);
  assert.match(lines.join("\n"), /staging mail: couldn't delete the one-off token .*the next run deletes it/);
});

test("given a recorded host that differs from staging's host now, or --rotate staging-mail, the set-up runs again", async () => {
  const w = world({ variables: { staging: { POLYPHONY_STAGING_MAIL_HOST: "old.example.test" } } });
  await runBootstrap({ ...w, log: () => {}, inputs: withHost(), rotate: [] });
  assert.ok(mailCalls(w).some((c) => c[0] === "enableRoutingDns"));
  const before = mailCalls(w).length;
  await runBootstrap({ ...w, log: () => {}, inputs: withHost(), rotate: ["staging-mail"] });
  assert.ok(mailCalls(w).length > before, "re-checked on --rotate staging-mail");
});

test("given no staging host in the config or in GitHub yet, the mail set-up is skipped and says so", async () => {
  const w = world();
  const lines = [];
  await runBootstrap({ ...w, log: (l) => lines.push(l), inputs, rotate: [] });
  assert.deepEqual(mailCalls(w), []);
  assert.match(lines.join("\n"), /staging mail: no POLYPHONY_STAGING_HOST yet; skipped/);
});

test("security: given a staging host that isn't a plain lower-case DNS name, the bootstrap refuses before changing anything", async () => {
  const w = world();
  await assert.rejects(runBootstrap({ ...w, log: () => {}, inputs: withHost("Staging.Example.test/x"), rotate: [] }), /POLYPHONY_STAGING_HOST is not a lower-case DNS name/);
  assert.deepEqual(writes(w), []);
});

test("given the real adapter, the mail calls use the zone's Email Routing and Email Sending paths with the one-off token, and a token is deleted by id", async () => {
  const sent = [];
  const fetch = async (url, init) => {
    const u = new URL(url);
    sent.push([init.method, u.pathname + u.search, init.headers.Authorization, init.body ? JSON.parse(init.body) : undefined]);
    const result =
      u.pathname.endsWith("/email/routing") ? { enabled: true, status: "ready" } :
      u.pathname.endsWith("/email/routing/dns") && init.method === "GET" ? { errors: [{ code: "missing" }], record: [] } :
      u.pathname.endsWith("/email/sending/subdomains") && init.method === "GET" ? [{ name: "other.example.test" }] : {};
    return new Response(JSON.stringify({ success: true, result }), { status: 200 });
  };
  const cf = realCf({ token: "bootstrap", accountId: "acct", zoneId: "zone", fetch });
  const mail = cf.withToken("one-off");
  assert.equal(await mail.emailRoutingEnabled(), true);
  assert.equal(await mail.routingDnsReady(STAGING_HOST), false);
  await mail.enableRoutingDns(STAGING_HOST);
  assert.deepEqual(await mail.sendingSubdomains(), [{ name: "other.example.test" }]);
  await mail.addSendingSubdomain(STAGING_HOST);
  await cf.deleteToken("t9");
  assert.deepEqual(sent.map(([m, p, a, b]) => [m, p, a, b]), [
    ["GET", "/client/v4/zones/zone/email/routing", "Bearer one-off", undefined],
    ["GET", `/client/v4/zones/zone/email/routing/dns?subdomain=${STAGING_HOST}`, "Bearer one-off", undefined],
    ["POST", "/client/v4/zones/zone/email/routing/dns", "Bearer one-off", { name: STAGING_HOST }],
    ["GET", "/client/v4/zones/zone/email/sending/subdomains", "Bearer one-off", undefined],
    ["POST", "/client/v4/zones/zone/email/sending/subdomains", "Bearer one-off", { name: STAGING_HOST }],
    ["DELETE", "/client/v4/user/tokens/t9", "Bearer bootstrap", undefined],
  ]);
});

test("given Cloudflare's routing DNS answer with no missing record and records present, the subdomain counts as ready; anything else does not", async () => {
  const answer = (result) => async () => new Response(JSON.stringify({ success: true, result }), { status: 200 });
  const ready = (result) => realCf({ token: "b", accountId: "a", zoneId: "z", fetch: answer(result) }).withToken("o").routingDnsReady(STAGING_HOST);
  assert.equal(await ready({ errors: [], record: [{ type: "MX" }] }), true);
  assert.equal(await ready({ errors: [{ code: "missing" }], record: [{ type: "MX" }] }), false);
  assert.equal(await ready({ errors: [], record: [] }), false);
  assert.equal(await ready([]), false);
  assert.equal(await ready(null), false);
});


// OPS-0004: TF_VAR_access_alert_emails became TF_VAR_alert_emails.
test("given staging still holding the retired alert secret, it is removed only once its replacement is there, and a re-run removes nothing", async () => {
  const w = world();
  await runBootstrap({ ...w, inputs, rotate: [] });
  w.secrets.staging.TF_VAR_ACCESS_ALERT_EMAILS = "old";
  const logged = [];
  const w2 = world({ secrets: w.secrets, variables: w.variables, tokens: {} });
  await runBootstrap({ ...w2, show: () => {}, log: (l) => logged.push(l), inputs, rotate: [] });
  assert.deepEqual(w2.calls.filter((c) => c[0] === "deleteSecret"), [], "kept while TF_VAR_alert_emails is missing");
  const withAlerts = { ...inputs, config: { ...inputs.config, secrets: { ...inputs.config.secrets, staging: { ...inputs.config.secrets.staging, TF_VAR_alert_emails: "[]" } } } };
  const w3 = world({ secrets: w2.secrets, variables: w2.variables, tokens: {} });
  await runBootstrap({ ...w3, show: () => {}, log: (l) => logged.push(l), inputs: withAlerts, rotate: [] });
  assert.deepEqual(w3.calls.filter((c) => c[0] === "deleteSecret"), [["deleteSecret", "staging", "TF_VAR_access_alert_emails"]]);
  assert.ok(!Object.keys(w3.secrets.staging).some((k) => k.toUpperCase() === "TF_VAR_ACCESS_ALERT_EMAILS"));
  assert.match(logged.join("\n"), /staging: removed the retired secret TF_VAR_access_alert_emails/);
  assert.ok(!logged.join("\n").includes("old"), "no value logged");
  const w4 = world({ secrets: w3.secrets, variables: w3.variables, tokens: {} });
  await runBootstrap({ ...w4, show: () => {}, log: () => {}, inputs: withAlerts, rotate: [] });
  assert.deepEqual(w4.calls.filter((c) => c[0] === "deleteSecret"), []);
});

// #71 review round 1: the pre-check applies tokenPolicies' rule (name, scope, exactly one), so a
// refusal never lands after the first write, and every problem is named at once.
test("security: given only the zone-scoped twin of an account permission and a duplicated group, the bootstrap names both and writes nothing", async () => {
  const pairs = new Map([...Object.values(tokenSpecs()), emailSetupTokenSpec()].flatMap((t) => t.permissions.map((p) => [`${p.name}|${p.scope}`, p])));
  const groups = [...pairs.values()]
    .map((p, i) => ({ id: `g${i}`, name: p.name, scopes: [SCOPE[p.name === "Access: Apps and Policies Write" ? "zone" : p.scope]] }))
    .concat([{ id: "dup", name: "Zone Read", scopes: [SCOPE.zone] }]);
  const w = world({ groups, tokens: { "polyphony-deploy-staging": { id: "polyphony-deploy-staging" } }, stale: ["polyphony-deploy-staging"] });
  // withHost(): staging's mail step runs too, the run's first writer, so a pre-check after it would fail here.
  await assert.rejects(runBootstrap({ ...w, show: () => {}, log: () => {}, inputs: withHost(), rotate: [] }), (e) => {
    assert.match(e.message, /Access: Apps and Policies Write \(account; Cloudflare offers it at zone scope\)/);
    assert.match(e.message, /Zone Read \(zone, 2 groups\)/);
    assert.match(e.message, /nothing was changed/);
    return true;
  });
  assert.deepEqual(writes(w), [], "no write before the refusal");
  assert.deepEqual(w.calls.filter((c) => ["ensureTokenPermissions", "createToken", "enableRoutingDns", "addSendingSubdomain"].includes(c[0])), []);
});

test("security: given Cloudflare's look-alike groups, createToken posts the account policy with the account-scoped group", async () => {
  const groups = [
    { id: "apw-zone", name: "Access: Apps and Policies Write", scopes: [SCOPE.zone] },
    { id: "apw-account", name: "Access: Apps and Policies Write", scopes: [SCOPE.account] },
    { id: "zone-read", name: "Zone Read", scopes: [SCOPE.zone] },
  ];
  const sent = [];
  const fetch = async (url, init) => {
    const path = new URL(url).pathname;
    sent.push([init.method, path, init.body ? JSON.parse(init.body) : undefined]);
    return new Response(JSON.stringify({ success: true, result: path.endsWith("/permission_groups") ? groups : { id: "t-new", value: "v" } }), { status: 200 });
  };
  const cf = realCf({ token: "t", accountId: "acct", zoneId: "zone", fetch });
  await cf.createToken({ name: "polyphony-deploy-staging", permissions: [{ name: "Access: Apps and Policies Write", scope: "account" }, { name: "Zone Read", scope: "zone" }] });
  const [post] = sent.filter(([m, p]) => m === "POST" && p.endsWith("/user/tokens"));
  assert.deepEqual(
    post[2].policies.map((p) => [Object.keys(p.resources), p.permission_groups]),
    [
      [["com.cloudflare.api.account.acct"], [{ id: "apw-account" }]],
      [["com.cloudflare.api.account.zone.zone"], [{ id: "zone-read" }]],
    ],
  );
});

// OPS-0004 review round 1 (FU-560's permission groups): one read-only check, every gap at once.
test("given permission groups the account doesn't offer, the bootstrap names every one at once and writes nothing", async () => {
  const w = world({ unoffered: ["Notifications Read", "Notifications Write"], tokens: { "polyphony-deploy-staging": { id: "polyphony-deploy-staging" } }, stale: ["polyphony-deploy-staging"] });
  await assert.rejects(runBootstrap({ ...w, show: () => {}, log: () => {}, inputs, rotate: [] }), (e) => {
    assert.match(e.message, /Notifications Read \(account; Cloudflare offers no group by that name\), Notifications Write \(account; Cloudflare offers no group by that name\)/);
    assert.match(e.message, /nothing was changed/);
    return true;
  });
  assert.deepEqual(writes(w), [], "no write before the refusal");
  assert.deepEqual(w.calls.filter((c) => c[0] === "ensureTokenPermissions"), []);
});

test("given the account's groups, missingPermissionGroups lists each permission without exactly one group at its scope, sorted and once each", () => {
  assert.deepEqual(missingPermissionGroups([]).includes("Workers Scripts Write (account; Cloudflare offers no group by that name)"), true);
  const pairs = new Map([...Object.values(tokenSpecs()), emailSetupTokenSpec()].flatMap((t) => t.permissions.map((p) => [`${p.name}|${p.scope}`, p])));
  const all = [...pairs.values()].map((p, i) => ({ id: `g${i}`, name: p.name, scopes: [SCOPE[p.scope]] }));
  assert.deepEqual(missingPermissionGroups(all), []);
  const less = all.filter((g) => !["D1 Write", "Zone Settings Write"].includes(g.name));
  assert.deepEqual(missingPermissionGroups(less), ["D1 Write (account; Cloudflare offers no group by that name)", "Zone Settings Write (zone; Cloudflare offers no group by that name)"]);
  // A scope that is neither account nor zone matches no group, so the pre-check refuses it before any write.
  assert.deepEqual(missingPermissionGroups(all, [{ permissions: [{ name: "D1 Write", scope: "user" }] }]), ["D1 Write (user; Cloudflare offers it at account scope)"]);
  // A name offered only at the other scope is missing, and the problem says where it is offered; a group carrying both scopes serves either.
  const flipped = all.map((g) => (g.name === "Access: Apps and Policies Write" ? { ...g, scopes: [SCOPE.zone] } : g));
  assert.deepEqual(missingPermissionGroups(flipped), ["Access: Apps and Policies Write (account; Cloudflare offers it at zone scope)"]);
  const both = all.map((g) => (g.name === "Access: Apps and Policies Write" ? { ...g, scopes: [SCOPE.zone, SCOPE.account] } : g));
  assert.deepEqual(missingPermissionGroups(both), []);
  // Two groups at one scope with one name are as bad as none: the lookup can't choose.
  const twice = [...all, { id: "dup", name: "D1 Write", scopes: [SCOPE.account] }];
  assert.deepEqual(missingPermissionGroups(twice), ["D1 Write (account, 2 groups)"]);
});

test("security: given a token holding the zone-scoped twin of an account permission, bringing it in line swaps in the account-scoped group, and a token already right is left alone", async () => {
  // Dec 11, 2026: a bootstrap that matched by name alone put the zone-scoped
  // "Access: Apps and Policies Write" back on the staging token, and its
  // Access policy reads were refused (403, code 1010).
  const ZONE = "com.cloudflare.api.account.zone", ACCOUNT = "com.cloudflare.api.account";
  const groups = [
    { id: "apw-zone", name: "Access: Apps and Policies Write", scopes: [ZONE] },
    { id: "apw-account", name: "Access: Apps and Policies Write", scopes: [ACCOUNT] },
  ];
  const res = { "com.cloudflare.api.account.acct": "*" };
  const run = async (heldId) => {
    const sent = [];
    const fetch = async (url, init) => {
      const path = new URL(url).pathname;
      sent.push([init.method, path, init.body ? JSON.parse(init.body) : undefined]);
      const result = path.endsWith("/permission_groups") ? groups : init.method === "GET"
        ? { id: "t1", name: "polyphony-deploy-staging", status: "active", expires_on: "2027-03-01T00:00:00Z", policies: [{ effect: "allow", resources: res, permission_groups: [{ id: heldId }] }] }
        : { id: "t1" };
      return new Response(JSON.stringify({ success: true, result }), { status: 200 });
    };
    const cf = realCf({ token: "t", accountId: "acct", zoneId: "zone", fetch });
    return { changed: await cf.ensureTokenPermissions("t1", [{ name: "Access: Apps and Policies Write", scope: "account" }]), sent };
  };
  const wrong = await run("apw-zone");
  assert.equal(wrong.changed, true);
  const put = wrong.sent.filter(([m]) => m === "PUT");
  assert.deepEqual(put.map(([, , b]) => b.policies[0].permission_groups), [[{ id: "apw-account" }]]);
  const right = await run("apw-account");
  assert.equal(right.changed, false);
  assert.ok(!right.sent.some(([m]) => m === "PUT"), "nothing written for a token already right");
});

test("given Cloudflare's groups as they were on Dec 11, 2026 (Email Sending Write at account scope only), the pre-flight passes, and the old zone-scoped spec is refused naming where the group is offered", () => {
  const pairs = new Map([...Object.values(tokenSpecs()), emailSetupTokenSpec()].flatMap((t) => t.permissions.map((p) => [`${p.name}|${p.scope}`, p])));
  const groups = [...pairs.values()].map((p, i) => ({ id: `g${i}`, name: p.name, scopes: [SCOPE[p.scope]] }));
  assert.deepEqual(groups.filter((g) => g.name === "Email Sending Write").map((g) => g.scopes), [[SCOPE.account]]);
  assert.deepEqual(missingPermissionGroups(groups), []);
  const old = [{ permissions: [{ name: "Zone Settings Write", scope: "zone" }, { name: "Email Sending Write", scope: "zone" }] }];
  assert.deepEqual(missingPermissionGroups(groups, old), ["Email Sending Write (zone; Cloudflare offers it at account scope)"]);
  // The one-off token gets one policy per scope: Zone Settings Write on the zone, Email Sending Write on the account.
  const policies = tokenPolicies(emailSetupTokenSpec().permissions, groups, { accountId: "acct", zoneId: "zone" });
  assert.deepEqual(policies.map((p) => Object.keys(p.resources)), [[`${SCOPE.account}.acct`], [`${SCOPE.zone}.zone`]]);
  assert.deepEqual(policies.map((p) => p.permission_groups.length), [1, 1]);
});

// ------------------------------------------ TON-0007: the retired Tonic publish step

const RETIRED_VARS = { staging: ["TF_VAR_tonic_publish_keys"], "production-plan": ["TF_VAR_tonic_publish_keys"], production: ["TF_VAR_tonic_publish_keys"], drift: ["STAGING_TF_VAR_tonic_publish_keys", "PRODUCTION_TF_VAR_tonic_publish_keys"] };
const RETIRED_TOKENS = ["polyphony-tonic-publish-staging", "polyphony-tonic-publish-production"];
const KEY_SET = JSON.stringify({ keys: [] });
const retiredWorld = (over = {}) => {
  const variables = Object.fromEntries(Object.entries(RETIRED_VARS).map(([env, names]) => [env, { POLYPHONY_SITE_NAME: "Example", ...Object.fromEntries(names.map((n) => [n, KEY_SET])) }]));
  const tokens = Object.fromEntries([...RETIRED_TOKENS, "polyphony-deploy-staging"].map((n) => [n, { id: n }]));
  return world({ variables, tokens, ...over });
};

test("given the variables and KV tokens the retired Tonic step made, the bootstrap removes each one once, says so, and a second run leaves the rest alone", async () => {
  const w = retiredWorld();
  const lines = [];
  await runBootstrap({ ...w, log: (l) => lines.push(l), inputs, rotate: [] });
  const removed = w.calls.filter((c) => c[0] === "deleteVariable").map((c) => `${c[1]}/${c[2]}`);
  assert.deepEqual(removed.sort(), Object.entries(RETIRED_VARS).flatMap(([env, names]) => names.map((n) => `${env}/${n}`)).sort());
  assert.deepEqual(w.calls.filter((c) => c[0] === "deleteToken").map((c) => c[1]).sort(), [...RETIRED_TOKENS].sort());
  for (const env of Object.keys(RETIRED_VARS)) assert.equal(await w.gh.variableGet(env, "POLYPHONY_SITE_NAME"), "Example", `${env}'s other variables stay`);
  assert.ok(await w.cf.findToken("polyphony-deploy-staging"), "the deploy token stays");
  for (const n of [...new Set(Object.values(RETIRED_VARS).flat()), ...RETIRED_TOKENS]) assert.ok(lines.some((l) => l.includes(n)), `the run names ${n}`);
  const before = w.calls.length;
  await runBootstrap({ ...w, log: () => {}, inputs, rotate: [] });
  assert.deepEqual(w.calls.slice(before).filter((c) => c[0] === "deleteVariable" || c[0] === "deleteToken"), [], "nothing left to remove");
});

test("given the retired variables as GitHub keeps them, in capitals, they are still found and removed", async () => {
  const variables = Object.fromEntries(Object.entries(RETIRED_VARS).map(([env, names]) => [env, Object.fromEntries(names.map((n) => [n.toUpperCase(), KEY_SET]))]));
  const w = world({ variables, githubCase: true });
  await runBootstrap({ ...w, log: () => {}, inputs, rotate: [] });
  assert.equal(w.calls.filter((c) => c[0] === "deleteVariable").length, 5);
  for (const [env, names] of Object.entries(RETIRED_VARS)) assert.deepEqual((await w.gh.variableNames(env)).filter((n) => names.some((r) => r.toUpperCase() === n)), [], `${env} holds none of them`);
});

test("security: given an older config that still names private settings, the bootstrap writes none of them, says which command does, and shows no value (D-428)", async () => {
  const old = Object.fromEntries(PRIVATE_CONFIG.map((n, i) => [n, `{"limit":9999${i}}`]));
  const variables = { staging: { ...old, POLYPHONY_SITE_NAME: "Example" }, "production-plan": old, production: { ...old, polyphony_cadence_grant_limit: "{}" } };
  for (const rotate of [[], [PRIVATE_CONFIG[0]]]) {
    const w = world();
    const lines = [];
    await runBootstrap({ ...w, log: (l) => lines.push(l), inputs: withConfig({ variables, secrets: { ...ownerSecrets(), production: { ...ownerSecrets().production, ...old } } }), rotate });
    for (const env of ["staging", "production-plan", "production"]) {
      for (const [kind, names] of [["variable", await w.gh.variableNames(env)], ["secret", await w.gh.secretNames(env)]]) assert.deepEqual(names.filter((n) => PRIVATE_CONFIG.includes(n.toUpperCase())), [], `${env}: no private ${kind}`);
      assert.ok(lines.some((l) => l.startsWith(`${env}: skipped `) && l.includes("private-config.sh")), env);
    }
    assert.ok((await w.gh.variableNames("staging")).includes("POLYPHONY_SITE_NAME"), "a public one is still written");
    assert.ok(!lines.join("\n").includes("9999"), "no value");
  }
});

test("security: given a --rotate name of the retired Tonic step, the bootstrap refuses before anything changes", async () => {
  for (const name of ["tonic-publish:staging", "tonic-publish-key:production", "polyphony-tonic-publish-staging"]) {
    const w = retiredWorld();
    await assert.rejects(runBootstrap({ ...w, log: () => {}, inputs, rotate: [name] }), new RegExp(`--rotate ${name} is refused: Tonic's publish step is retired`), name);
    assert.deepEqual(writes(w), [], `${name}: nothing written`);
  }
});

test("given content_source still in the config, the bootstrap says to remove it and reads nothing of it", async () => {
  const w = world();
  const lines = [];
  await runBootstrap({ ...w, log: (l) => lines.push(l), inputs: withConfig({ content_source: "someone/profile-content" }), rotate: [] });
  assert.ok(lines.some((l) => /content_source in the config is ignored/.test(l)));
  assert.ok(!lines.some((l) => l.includes("someone/profile-content")), "the config's value is never echoed");
});

// ------------------------------------------ FER-0008 PR 5 (D-355): Fermata makes every backup set

const RETIRED_CODES = ["POLYPHONY", "OWNER", "BACKUP", "CODES"].join("_");

test("given a first run or --rotate owner-totp, only the TOTP secret is made and shown, and the output says to make backup codes on the Grants page", async () => {
  const w = world();
  await runBootstrap({ ...w, log: () => {}, inputs, rotate: [] });
  await runBootstrap({ ...w, log: () => {}, inputs, rotate: ["owner-totp"] });
  assert.equal(w.shown.filter((t) => /production TOTP secret/.test(t)).length, 2);
  for (const t of w.shown.filter((x) => /production TOTP secret/.test(x))) {
    assert.match(t, /backup codes: make a set on Fermata's Grants page/);
    assert.doesNotMatch(t, /keep them offline; each works once/, "no codes are shown");
  }
  assert.deepEqual(w.calls.filter((c) => c[0] === "setSecret" && /BACKUP_CODE/i.test(c[2])), [], "no backup codes written");
});

test("given production still holding the retired backup codes, the bootstrap deletes them once, says so without the value, and a re-run removes nothing", async () => {
  const w = world();
  await runBootstrap({ ...w, log: () => {}, inputs, rotate: [] });
  w.secrets.production[RETIRED_CODES] = '["aaaaa-bbbbb"]';
  const lines = [];
  const before = w.calls.length;
  await runBootstrap({ ...w, show: () => {}, log: (l) => lines.push(l), inputs, rotate: [] });
  assert.deepEqual(w.calls.slice(before).filter((c) => c[0] === "deleteSecret"), [["deleteSecret", "production", RETIRED_CODES]]);
  assert.ok(!(RETIRED_CODES in w.secrets.production));
  assert.match(lines.join("\n"), new RegExp(`production: removed the retired secret ${RETIRED_CODES}; Fermata makes backup codes`));
  assert.ok(!lines.join("\n").includes("aaaaa"), "no value logged");
  const again = w.calls.length;
  await runBootstrap({ ...w, show: () => {}, log: () => {}, inputs, rotate: [] });
  assert.deepEqual(w.calls.slice(again).filter((c) => c[0] === "deleteSecret"), []);
});

test("given the retired codes as GitHub keeps them, in capitals, they are still found and deleted", async () => {
  const w = world({ githubCase: true });
  await runBootstrap({ ...w, log: () => {}, inputs, rotate: [] });
  w.secrets.production[RETIRED_CODES] = "x";
  await runBootstrap({ ...w, show: () => {}, log: () => {}, inputs, rotate: [] });
  assert.ok(!Object.keys(w.secrets.production).some((n) => n.toUpperCase() === RETIRED_CODES));
});

test("security: given --rotate of the retired backup codes, the bootstrap refuses before anything changes", async () => {
  for (const name of [RETIRED_CODES, RETIRED_CODES.toLowerCase()]) {
    const w = world();
    await assert.rejects(runBootstrap({ ...w, log: () => {}, inputs, rotate: [name] }), new RegExp(`--rotate ${name} is refused: backup codes are made only by Fermata`), name);
    assert.deepEqual(writes(w), [], `${name}: nothing written`);
  }
});

// FUG-0011 PR 1 (D-388): production's claims seed, made by the bootstrap, production's only, never shown.
test("given a first run, production's claims seed is made once in the production environment alone, 32 random bytes of unpadded base64url, and never shown or logged", async () => {
  const w = world();
  const lines = [];
  await runBootstrap({ ...w, log: (l) => lines.push(l), inputs, rotate: [] });
  const seed = w.secrets.production.POLYPHONY_CLAIMS_SEED;
  assert.match(seed, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(Buffer.from(seed, "base64url").length, 32);
  for (const env of ["staging", "staging-live", "production-plan", "drift"]) assert.equal(w.secrets[env]?.POLYPHONY_CLAIMS_SEED, undefined, env);
  assert.deepEqual(w.calls.filter((c) => c[0] === "setSecret" && c[2] === "POLYPHONY_CLAIMS_SEED").map((c) => c[1]), ["production"]);
  assert.ok(!w.shown.join("\n").includes(seed), "never shown");
  assert.ok(!lines.join("\n").includes(seed), "never logged");
  assert.match(lines.join("\n"), /production claims seed: made \(never shown\).*D-388/);
  const other = world();
  await runBootstrap({ ...other, log: () => {}, inputs, rotate: [] });
  assert.notEqual(other.secrets.production.POLYPHONY_CLAIMS_SEED, seed, "random: two fresh worlds make two seeds");
});

test("given a re-run, production's claims seed is kept; only --rotate claims replaces it, says nothing changes until an approved production run, and leaves every other secret", async () => {
  const w = world();
  await runBootstrap({ ...w, log: () => {}, inputs, rotate: [] });
  const seed = w.secrets.production.POLYPHONY_CLAIMS_SEED;
  const totp = w.secrets.production.POLYPHONY_OWNER_TOTP_SECRET;
  w.calls.length = 0;
  await runBootstrap({ ...w, log: () => {}, inputs, rotate: [] });
  assert.equal(w.secrets.production.POLYPHONY_CLAIMS_SEED, seed);
  assert.deepEqual(w.calls.filter((c) => c[0] === "setSecret" && c[2] === "POLYPHONY_CLAIMS_SEED"), [], "kept, not rewritten");
  const lines = [];
  w.shown.length = 0;
  await runBootstrap({ ...w, log: (l) => lines.push(l), inputs, rotate: ["claims"] });
  const rotated = w.secrets.production.POLYPHONY_CLAIMS_SEED;
  assert.notEqual(rotated, seed);
  assert.match(rotated, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(w.secrets.production.POLYPHONY_OWNER_TOTP_SECRET, totp, "--rotate claims leaves the TOTP secret");
  assert.match(lines.join("\n"), /production claims seed: replaced \(never shown\); nothing changes until an approved production run.*workflow_dispatch on main \(D-388\)/);
  assert.ok(![...w.shown, ...lines].join("\n").includes(rotated), "the new seed is never shown or logged");
  for (const env of ["staging", "production-plan", "drift"]) assert.equal(w.secrets[env]?.POLYPHONY_CLAIMS_SEED, undefined, env);
});

// OPS-0005 PR 2 (D-397): the recovery keys. savedKeys: what the Owner was shown, staging's then production's.
const savedKeys = (w) => w.shown.join("\n").match(SHOWN_KEY) ?? [];
const BACKUP_NAMES = ["POLYPHONY_RECOVERY_KEY", "POLYPHONY_BACKUP_SIGNING_ROOT", "POLYPHONY_BACKUP_RECIPIENTS", "POLYPHONY_BACKUP_VERIFYING_KEYS"];
const backupWrites = (w) => w.calls.filter((c) => /^set/.test(c[0]) && /RECOVERY|BACKUP/.test(c[2]));
const silent = { log: () => {}, inputs, rotate: [] };

test("security: given a first run, each environment gets its own recovery key, shown once, and the Owner's is in no secret, variable or log line", async () => {
  const w = world();
  const lines = [];
  await runBootstrap({ ...w, ...silent, log: (l) => lines.push(l) });
  const keys = savedKeys(w);
  assert.equal(keys.length, 2);
  assert.notEqual(keys[0], keys[1]);
  for (const [i, env] of ["staging", "production"].entries()) {
    assert.equal(w.secrets[env].POLYPHONY_BACKUP_SIGNING_ROOT, signingRootOf(env, keys[i]));
    const github = JSON.parse(w.secrets[env].POLYPHONY_RECOVERY_KEY);
    assert.deepEqual(JSON.parse(w.variables[env].POLYPHONY_BACKUP_RECIPIENTS), [recipientEntry("owner", keys[i]), recipientEntry("github", github.current.identity)]);
    assert.deepEqual(backupVariableProblems({ env, recipients: w.variables[env].POLYPHONY_BACKUP_RECIPIENTS, verifyingKeys: w.variables[env].POLYPHONY_BACKUP_VERIFYING_KEYS, root: w.secrets[env].POLYPHONY_BACKUP_SIGNING_ROOT }), []);
    assert.equal(w.variables.drift[`${env.toUpperCase()}_POLYPHONY_BACKUP_VERIFYING_KEYS`], w.variables[env].POLYPHONY_BACKUP_VERIFYING_KEYS);
    assert.ok(![...w.shown, ...lines].join("\n").includes(github.current.identity), "GitHub's key is never shown");
    assert.ok(![...w.shown, ...lines].join("\n").includes(w.secrets[env].POLYPHONY_BACKUP_SIGNING_ROOT), "nor the root");
  }
  const stored = JSON.stringify([w.secrets, w.variables, lines, w.calls]);
  for (const k of keys) assert.ok(!stored.includes(k));
});

test("security: given a first run, production's recovery key and signing root are secrets of production alone; the plan, live and drift environments get public halves only", async () => {
  const w = world();
  await runBootstrap({ ...w, ...silent });
  for (const env of ["staging-live", "production-plan", "drift"]) for (const n of BACKUP_NAMES.slice(0, 2)) assert.equal(w.secrets[env]?.[n], undefined, `${env} ${n}`);
  assert.equal(w.variables["production-plan"].POLYPHONY_BACKUP_VERIFYING_KEYS, w.variables.production.POLYPHONY_BACKUP_VERIFYING_KEYS);
  assert.ok(!JSON.stringify(w.variables).includes('"d"'), "no private half in a variable");
});

test("given a key that is never pasted back, nothing about it is stored, and the error names no key", async () => {
  const w = world();
  let asked = 0;
  await assert.rejects(runBootstrap({ ...w, ...silent, ask: async () => (asked++, "not it") }), (e) => /staging recovery key: not pasted back.*nothing about it was stored/.test(e.message) && !/AGE-SECRET-KEY/.test(e.message));
  assert.equal(asked, 3);
  assert.deepEqual(backupWrites(w), []);
  w.shown.length = 0;
  await runBootstrap({ ...w, ...silent });
  assert.equal(savedKeys(w).length, 2, "the next run starts afresh");
});

test("given a mistyped paste and then the right one, the run goes on", async () => {
  const w = world();
  let n = 0;
  await runBootstrap({ ...w, ...silent, ask: async (p) => (n++ === 0 ? "AGE-SECRET-KEY-PQ-1TYPO" : ` ${await w.ask(p)}\n`) });
  assert.ok(w.secrets.production.POLYPHONY_RECOVERY_KEY);
});

test("given a re-run, both environments' keys are kept: nothing is shown, asked or written", async () => {
  const w = world();
  await runBootstrap({ ...w, ...silent });
  w.calls.length = 0;
  w.shown.length = 0;
  await runBootstrap({ ...w, ...silent });
  assert.deepEqual(savedKeys(w), []);
  assert.deepEqual(w.calls.filter((c) => c[0] === "ask"), []);
  assert.deepEqual(backupWrites(w), []);
});

test("given a run that stopped after any of its writes, the next run finishes from the saved key alone, and never makes the Owner a second one", async () => {
  for (let stop = 1; stop <= 4; stop++) {
    const w = world();
    let n = 0;
    const failing = (f) => async (env, name, value) => {
      if (env === "staging" && BACKUP_NAMES.includes(name) && ++n === stop + 1) throw new Error("stopped");
      return f(env, name, value);
    };
    const gh = { ...w.gh, setSecret: failing(w.gh.setSecret), setVariable: failing(w.gh.setVariable) };
    if (stop < 4) await assert.rejects(runBootstrap({ ...w, ...silent, gh }), /stopped/);
    else await runBootstrap({ ...w, ...silent, gh });
    const [saved] = savedKeys(w);
    w.shown.length = 0;
    await runBootstrap({ ...w, ...silent, ask: async (p) => (/staging/.test(p) ? saved : w.ask(p)) });
    assert.ok(!savedKeys(w).some((k) => w.shown.find((s) => s.includes(k))?.startsWith("staging")), `stop ${stop}`);
    const recipients = JSON.parse(w.variables.staging.POLYPHONY_BACKUP_RECIPIENTS);
    assert.deepEqual(recipients[0], recipientEntry("owner", saved), `stop ${stop}`);
    assert.deepEqual(recipients[1], recipientEntry("github", JSON.parse(w.secrets.staging.POLYPHONY_RECOVERY_KEY).current.identity), `stop ${stop}`);
    assert.deepEqual(backupVariableProblems({ env: "staging", recipients: JSON.stringify(recipients), verifyingKeys: w.variables.staging.POLYPHONY_BACKUP_VERIFYING_KEYS, root: w.secrets.staging.POLYPHONY_BACKUP_SIGNING_ROOT }), []);
  }
});

test("security: given staging's saved key pasted when production's is asked for, nothing about production's keys is stored", async () => {
  const w = world();
  const ask = async (p) => (/production/.test(p) ? savedKeys(w)[0] : w.ask(p));
  await assert.rejects(runBootstrap({ ...w, ...silent, ask }), /production recovery key: not pasted back/);
  assert.ok(w.secrets.staging.POLYPHONY_RECOVERY_KEY, "staging's went through");
  for (const n of BACKUP_NAMES) assert.equal(w.secrets.production[n] ?? w.variables.production[n], undefined, n);
  assert.equal(w.variables.drift.PRODUCTION_POLYPHONY_BACKUP_VERIFYING_KEYS, undefined);
});

// staging with one or more of its four values gone, and the Owner's saved key.
async function damaged(...gone) {
  const w = world();
  await runBootstrap({ ...w, ...silent });
  const [saved, productions] = savedKeys(w);
  for (const n of gone) {
    delete w.secrets.staging[n];
    delete w.variables.staging[n];
  }
  w.calls.length = 0;
  w.shown.length = 0;
  return { w, saved, productions };
}

test("security: given a repair of any of the four values, cut off at any of its writes, GitHub's secret and the recipients never disagree in an environment that looks complete, and the next run finishes", async () => {
  for (const gone of BACKUP_NAMES) {
    for (let stop = 1, cut = true; cut; stop++) {
      const at = `${gone}, stop ${stop}`;
      const { w, saved } = await damaged(gone);
      const ask = async () => saved;
      let n = 0;
      const failing = (f) => async (env, name, value) => {
        if (BACKUP_NAMES.includes(name) && ++n === stop) throw new Error("stopped");
        return f(env, name, value);
      };
      const gh = { ...w.gh, setSecret: failing(w.gh.setSecret), setVariable: failing(w.gh.setVariable), deleteSecret: failing(w.gh.deleteSecret) };
      cut = await runBootstrap({ ...w, ...silent, ask, gh }).then(() => false, (e) => (assert.match(e.message, /stopped/), true));
      await runBootstrap({ ...w, ...silent, ask });
      const recipients = JSON.parse(w.variables.staging.POLYPHONY_BACKUP_RECIPIENTS);
      assert.deepEqual(recipients, [recipientEntry("owner", saved), recipientEntry("github", JSON.parse(w.secrets.staging.POLYPHONY_RECOVERY_KEY).current.identity)], at);
      assert.deepEqual(backupVariableProblems({ env: "staging", recipients: JSON.stringify(recipients), verifyingKeys: w.variables.staging.POLYPHONY_BACKUP_VERIFYING_KEYS, root: w.secrets.staging.POLYPHONY_BACKUP_SIGNING_ROOT }), [], at);
      assert.deepEqual(savedKeys(w), [], `${at}: no second key is shown`);
    }
  }
});

test("security: given both public variables gone, the saved key is checked against drift's copy; another environment's key, or any key once that copy is gone too, writes nothing", async () => {
  const { w, saved, productions } = await damaged("POLYPHONY_BACKUP_RECIPIENTS", "POLYPHONY_BACKUP_VERIFYING_KEYS");
  const root = w.secrets.staging.POLYPHONY_BACKUP_SIGNING_ROOT;
  await assert.rejects(runBootstrap({ ...w, ...silent, ask: async () => productions }), /staging recovery key: no key given matches/);
  assert.deepEqual(backupWrites(w), []);
  assert.equal(w.secrets.staging.POLYPHONY_BACKUP_SIGNING_ROOT, root);
  const copy = w.variables.drift.STAGING_POLYPHONY_BACKUP_VERIFYING_KEYS;
  for (const left of [undefined, "not json", JSON.stringify({ current: [], accepted: [] })]) {
    if (left === undefined) delete w.variables.drift.STAGING_POLYPHONY_BACKUP_VERIFYING_KEYS;
    else w.variables.drift.STAGING_POLYPHONY_BACKUP_VERIFYING_KEYS = left;
    await assert.rejects(runBootstrap({ ...w, ...silent, ask: async () => saved }), /staging recovery key: .*can't be checked.*bootstrap\.md/);
    assert.deepEqual(backupWrites(w), []);
    assert.deepEqual(w.calls.filter((c) => c[0] === "deleteSecret"), []);
  }
  w.variables.drift.STAGING_POLYPHONY_BACKUP_VERIFYING_KEYS = copy;
  await runBootstrap({ ...w, ...silent, ask: async () => saved });
  assert.equal(w.secrets.staging.POLYPHONY_BACKUP_SIGNING_ROOT, root);
  assert.equal(w.variables.staging.POLYPHONY_BACKUP_VERIFYING_KEYS, copy);
});

test("security: given all four values gone while drift still holds the public halves, no new key is made or shown and nothing is written; with drift's copy gone too, a new one is", async () => {
  const { w } = await damaged(...BACKUP_NAMES);
  const copy = w.variables.drift.STAGING_POLYPHONY_BACKUP_VERIFYING_KEYS;
  for (const left of [copy, "not json"]) {
    w.variables.drift.STAGING_POLYPHONY_BACKUP_VERIFYING_KEYS = left;
    await assert.rejects(runBootstrap({ ...w, ...silent }), /staging: its four recovery values are gone.*STAGING_POLYPHONY_BACKUP_VERIFYING_KEYS.*no new key was made.*bootstrap\.md/);
    assert.deepEqual(backupWrites(w), []);
    assert.deepEqual(savedKeys(w), []);
    assert.deepEqual(w.calls.filter((c) => c[0] === "ask"), []);
  }
  delete w.variables.drift.STAGING_POLYPHONY_BACKUP_VERIFYING_KEYS;
  await runBootstrap({ ...w, ...silent });
  assert.equal(savedKeys(w).length, 1);
});

test("security: given a first run cut off right after the recipients, a wrong key is refused against them and writes nothing; the saved one finishes", async () => {
  const w = world();
  const gh = { ...w.gh, setSecret: async (env, name, value) => {
    if (BACKUP_NAMES.includes(name)) throw new Error("stopped");
    return w.gh.setSecret(env, name, value);
  } };
  await assert.rejects(runBootstrap({ ...w, ...silent, gh }), /stopped/);
  const [saved] = savedKeys(w);
  assert.ok(w.variables.staging.POLYPHONY_BACKUP_RECIPIENTS);
  w.calls.length = 0;
  await assert.rejects(runBootstrap({ ...w, ...silent, ask: async () => newIdentity() }), /staging recovery key: no key given matches/);
  assert.deepEqual(backupWrites(w), []);
  await runBootstrap({ ...w, ...silent, ask: async (p) => (/staging/.test(p) ? saved : w.ask(p)) });
  assert.equal(w.secrets.staging.POLYPHONY_BACKUP_SIGNING_ROOT, signingRootOf("staging", saved));
});

test("given a public variable that doesn't read, the bootstrap stops, names it and the runbook, and changes nothing", async () => {
  for (const n of BACKUP_NAMES.slice(2)) {
    const { w, saved } = await damaged();
    w.variables.staging[n] = "not json";
    await assert.rejects(runBootstrap({ ...w, ...silent, ask: async () => saved }), new RegExp(`staging: ${n} doesn't read.*bootstrap\\.md`));
    assert.deepEqual(backupWrites(w), []);
  }
});

test("given drift's copy changed or gone, a re-run puts it back without asking for a key", async () => {
  for (const left of [undefined, "changed"]) {
    const { w } = await damaged();
    if (left === undefined) delete w.variables.drift.STAGING_POLYPHONY_BACKUP_VERIFYING_KEYS;
    else w.variables.drift.STAGING_POLYPHONY_BACKUP_VERIFYING_KEYS = left;
    await runBootstrap({ ...w, ...silent });
    assert.equal(w.variables.drift.STAGING_POLYPHONY_BACKUP_VERIFYING_KEYS, w.variables.staging.POLYPHONY_BACKUP_VERIFYING_KEYS);
    assert.deepEqual(w.calls.filter((c) => c[0] === "ask"), []);
  }
});

test("given a signer added later, the bootstrap asks for the saved key and adds its public half; GitHub's key and older accepted keys stay", async () => {
  const w = world();
  await runBootstrap({ ...w, ...silent });
  const [saved] = savedKeys(w);
  const before = JSON.parse(w.variables.staging.POLYPHONY_BACKUP_VERIFYING_KEYS);
  const old = { component: "fermata", kid: "fermata-old", x: "old" };
  w.variables.staging.POLYPHONY_BACKUP_VERIFYING_KEYS = JSON.stringify({ current: before.current.slice(1), accepted: [old] });
  const github = w.secrets.staging.POLYPHONY_RECOVERY_KEY;
  await assert.rejects(runBootstrap({ ...w, ...silent, ask: async () => savedKeys(w)[1] }), /staging recovery key: no key given matches/, "production's key isn't staging's");
  await runBootstrap({ ...w, ...silent, ask: async () => saved });
  const after = JSON.parse(w.variables.staging.POLYPHONY_BACKUP_VERIFYING_KEYS);
  assert.deepEqual(after.current.map((k) => k.component), SIGNERS);
  assert.deepEqual(after.accepted, [old]);
  assert.equal(w.secrets.staging.POLYPHONY_RECOVERY_KEY, github);
});

// OPS-0010 (D-437): keys of the older kind, replaced once, before production's first copy.
// Public halves of throwaway keys the standard age tool made (`age-keygen`), nobody's.
const OLDER = ["age199xxekg67a0zmcd9wcgyjkykephk7xvgeqk98hyfqljxwpk7c3sssw09ad", "age1h2zmmzkr33y6cej60hn8frd69sqfjvu0ly4mw0j0ttpjert7dgls777gfl"];
const OLDER_GITHUB = "older-github-recovery-key";
const driftName = (env) => `${env.toUpperCase()}_POLYPHONY_BACKUP_VERIFYING_KEYS`;

/** Both environments complete, with those in `which` on keys of the older kind. */
async function olderWorld(which = ["staging", "production"]) {
  const w = world();
  await runBootstrap({ ...w, ...silent });
  w.olderRoots = {};
  for (const env of which) {
    const root = randomBytes(32).toString("base64url");
    w.olderRoots[env] = root;
    w.secrets[env].POLYPHONY_RECOVERY_KEY = JSON.stringify({ current: { id: "github-0lder", identity: OLDER_GITHUB }, accepted: [] });
    w.secrets[env].POLYPHONY_BACKUP_SIGNING_ROOT = root;
    w.variables[env].POLYPHONY_BACKUP_RECIPIENTS = JSON.stringify([{ id: "owner-0lder", recipient: OLDER[0] }, { id: "github-0lder", recipient: OLDER[1] }]);
    w.variables[env].POLYPHONY_BACKUP_VERIFYING_KEYS = JSON.stringify({ current: publicHalves(env, root), accepted: [{ component: "fermata", kid: "fermata-older", x: "older" }] });
    w.variables.drift[driftName(env)] = w.variables[env].POLYPHONY_BACKUP_VERIFYING_KEYS;
  }
  w.calls.length = 0;
  w.shown.length = 0;
  return w;
}
const backupCalls = (w) => w.calls.filter((c) => /^(set|delete)/.test(c[0]) && /RECOVERY|BACKUP/.test(c[2]));
/** An environment the next run would report as kept. */
const looksComplete = (w, env) => BACKUP_NAMES.every((n) => (w.secrets[env][n] ?? w.variables[env][n]) !== undefined) && !w.variables[env].POLYPHONY_BACKUP_RECIPIENTS.includes(OLDER[0]);
/** Everything in it follows from `saved`, and nothing of the older keys is left. */
function assertBelongsTogether(w, env, saved, at) {
  const { POLYPHONY_BACKUP_RECIPIENTS: recipients, POLYPHONY_BACKUP_VERIFYING_KEYS: verifyingKeys } = w.variables[env];
  const github = JSON.parse(w.secrets[env].POLYPHONY_RECOVERY_KEY);
  assert.deepEqual(JSON.parse(recipients), [recipientEntry("owner", saved), recipientEntry("github", github.current.identity)], at);
  assert.equal(w.secrets[env].POLYPHONY_BACKUP_SIGNING_ROOT, signingRootOf(env, saved), at);
  assert.deepEqual(backupVariableProblems({ env, recipients, verifyingKeys, root: w.secrets[env].POLYPHONY_BACKUP_SIGNING_ROOT }), [], at);
  assert.deepEqual(JSON.parse(verifyingKeys).accepted, [], `${at}: what the older root signed isn't accepted, on purpose`);
}
/** The Owner: pastes the newest key he was shown for the environment that is asked about. */
const ownerPastes = (w) => async (p) => {
  const env = /staging/.test(p) ? "staging" : "production";
  return w.shown.filter((t) => t.startsWith(`${env}'s recovery key`)).at(-1)?.match(SHOWN_KEY)?.[0] ?? "";
};
/** gh, stopping before the nth change to one environment's recovery values or drift's copy of them. */
function stopping(w, env, stop) {
  let n = 0;
  const cut = (f) => async (at, name, value) => {
    if (((at === env && BACKUP_NAMES.includes(name)) || name === driftName(env)) && ++n === stop) throw new Error("stopped");
    return f(at, name, value);
  };
  return { ...w.gh, setSecret: cut(w.gh.setSecret), setVariable: cut(w.gh.setVariable), deleteSecret: cut(w.gh.deleteSecret) };
}
const stoppedOr = (run) => run.then(() => false, (e) => (assert.match(e.message, /^stopped$/), true));

test("security: given a replacement cut off before any of its writes, and the run that finishes it cut off too, an environment that looks complete always belongs together, and the last run finishes", async () => {
  for (const env of ["staging", "production"]) {
    let cuts = 0;
    for (let first = 1, cutFirst = true; cutFirst; first++) {
      for (let second = 1, cutSecond = true; cutSecond; second++) {
        const at = `${env}, stopped at ${first}, then at ${second}`;
        const w = await olderWorld([env]);
        const lines = [];
        const run = (gh) => runBootstrap({ ...w, ...silent, log: (l) => lines.push(l), ask: ownerPastes(w), gh });
        const whole = async () => {
          if (looksComplete(w, env)) assertBelongsTogether(w, env, await ownerPastes(w)(env), at);
        };
        cutFirst = await stoppedOr(run(stopping(w, env, first)));
        await whole();
        cutSecond = await stoppedOr(run(stopping(w, env, second)));
        await whole();
        await run(w.gh);
        assertBelongsTogether(w, env, await ownerPastes(w)(env), at);
        assert.equal(w.variables.drift[driftName(env)], w.variables[env].POLYPHONY_BACKUP_VERIFYING_KEYS, at);
        const said = [...lines, JSON.stringify(w.calls)].join("\n");
        for (const secret of [...savedKeys(w), OLDER_GITHUB, w.olderRoots[env], JSON.parse(w.secrets[env].POLYPHONY_RECOVERY_KEY).current.identity, w.secrets[env].POLYPHONY_BACKUP_SIGNING_ROOT]) assert.ok(!said.includes(secret), `${at}: a key or root in a log line`);
        cuts++;
      }
    }
    assert.ok(cuts > 25, `${env}: ${cuts} pairs of cut-offs`);
  }
});

test("security: given a replacement, GitHub's older key goes first and its new one is the last thing written", async () => {
  const w = await olderWorld();
  await runBootstrap({ ...w, ...silent });
  for (const env of ["staging", "production"]) {
    const writes = backupCalls(w).filter((c) => c[1] === env || c[2] === driftName(env)).map((c) => `${c[0]} ${c[1]} ${c[2]}`);
    assert.equal(writes[0], `deleteSecret ${env} POLYPHONY_RECOVERY_KEY`);
    assert.equal(writes.at(-1), `setSecret ${env} POLYPHONY_RECOVERY_KEY`);
    assert.ok(writes.includes(`setVariable drift ${driftName(env)}`));
  }
});

test("given older keys in both environments, the Owner saves each new key beside the older one, and the run says which older key can go now and which still opens copies", async () => {
  const w = await olderWorld();
  const lines = [];
  await runBootstrap({ ...w, ...silent, log: (l) => lines.push(l) });
  assert.equal(savedKeys(w).length, 2);
  for (const env of ["staging", "production"]) {
    const shown = w.shown.find((t) => t.startsWith(`${env}'s recovery key`));
    assert.match(shown, /as a new entry.*beside the older one, never over it/);
    assert.match(shown, /older one starts AGE-SECRET-KEY-1, the new one AGE-SECRET-KEY-PQ-1/);
    assert.ok(lines.some((l) => l.startsWith(`${env} recovery keys: `) && /assumes production has no copies/.test(l)), env);
  }
  const said = (env) => lines.filter((l) => l.startsWith(`${env} recovery keys: `)).at(-1);
  assert.match(said("production"), /older key .*AGE-SECRET-KEY-1.* opens nothing.*delete it/);
  assert.match(said("staging"), /keep .*older key .*AGE-SECRET-KEY-1.* until .*90 days/);
  assert.ok(!lines.some((l) => /void/.test(l)), "no earlier attempt, so nothing is void");
  w.calls.length = 0;
  await runBootstrap({ ...w, ...silent, log: (l) => lines.push(l) });
  assert.deepEqual(backupCalls(w), [], "a second run keeps them");
});

test("given a replacement cut off before the recipients, the next run says a key saved from that attempt is void; cut off after them, it finishes from the saved key and still says what to do with the older one", async () => {
  const early = await olderWorld(["staging"]);
  await assert.rejects(runBootstrap({ ...early, ...silent, gh: stopping(early, "staging", 2) }), /stopped/);
  let lines = [];
  await runBootstrap({ ...early, ...silent, log: (l) => lines.push(l) });
  assert.match(lines.join("\n"), /staging recovery keys: .*new key you saved from an earlier attempt is void/);
  assert.equal(savedKeys(early).length, 2);
  const late = await olderWorld(["staging"]);
  await assert.rejects(runBootstrap({ ...late, ...silent, gh: stopping(late, "staging", 3) }), /stopped/);
  lines = [];
  await runBootstrap({ ...late, ...silent, log: (l) => lines.push(l) });
  assert.equal(savedKeys(late).length, 1, "no second key");
  assert.match(lines.join("\n"), /keep .*older key .* until/);
});

test("security: given a new key that isn't pasted back, the older keys stay as they were", async () => {
  const w = await olderWorld();
  const before = JSON.stringify([w.secrets, w.variables]);
  await assert.rejects(runBootstrap({ ...w, ...silent, ask: async () => "not it" }), /staging recovery key: not pasted back/);
  assert.equal(JSON.stringify([w.secrets, w.variables]), before);
});

test("security: given one older recipient beside a new one, that is not a pair to replace: the run stops and changes nothing", async () => {
  const w = await olderWorld(["staging"]);
  const [owner, github] = JSON.parse(w.variables.staging.POLYPHONY_BACKUP_RECIPIENTS);
  for (const mixed of [[owner, recipientEntry("github", newIdentity())], [recipientEntry("owner", newIdentity()), github]]) {
    w.variables.staging.POLYPHONY_BACKUP_RECIPIENTS = JSON.stringify(mixed);
    await assert.rejects(runBootstrap({ ...w, ...silent }), /staging: POLYPHONY_BACKUP_RECIPIENTS doesn't read; nothing about its recovery keys was changed/);
    assert.deepEqual(backupCalls(w), []);
  }
});

// The replacement is safe only while production has no copies, so OPS-0005 PR 4, which takes
// `backup` off staging-only.json, removes it. This looks at what the step does, not at its names.
test("security: given the backup Worker may go to production, older recovery keys make the bootstrap change nothing", async () => {
  const { workers } = JSON.parse(readFileSync(new URL("../../../deploy/staging-only.json", import.meta.url), "utf8"));
  for (const env of ["staging", "production"]) {
    const w = await olderWorld([env]);
    const said = await runBootstrap({ ...w, ...silent }).then(() => "", (e) => e.message);
    const changed = backupCalls(w).length > 0;
    if (!changed) assert.match(said, new RegExp(`${env}: POLYPHONY_BACKUP_RECIPIENTS doesn't read; nothing`), "it stopped at the keys, not before them");
    assert.ok(!changed || workers.includes("backup"), `the bootstrap still replaces ${env}'s older recovery keys while the backup Worker may go to production, where that would strand every copy: remove the replacement (OPS-0010's plan, points 10 and 11)`);
  }
});

test("security: given a Node that can't make the new keys, the bootstrap stops before anything is written or asked", async () => {
  const w = world();
  await assert.rejects(runBootstrap({ ...w, ...silent, nodeProblem: () => "this Node can't" }), /^Error: this Node can't$/);
  assert.deepEqual([w.calls, w.shown, w.derived], [[], [], []]);
});

test("security: given a recovery value in the config file, or a --rotate for one, the bootstrap refuses before any write", async () => {
  for (const [change, rotate] of [[{ secrets: { staging: { POLYPHONY_RECOVERY_KEY: "x" } } }, []], [{ variables: { drift: { STAGING_POLYPHONY_BACKUP_VERIFYING_KEYS: "x" } } }, []], [{}, ["recovery-owner"]], [{}, ["POLYPHONY_BACKUP_SIGNING_ROOT"]]]) {
    const w = world();
    await assert.rejects(runBootstrap({ ...w, log: () => {}, inputs: { ...inputs, config: { ...inputs.config, ...change } }, rotate }), /never comes from a file|isn't built yet/);
    assert.deepEqual(w.calls, []);
  }
});

test("given what the later backup parts do, the tokens' permissions already cover it: write the stores and the bucket's lock from the deploy, read them from the plan and drift jobs (OPS-0005)", () => {
  const stores = ["Workers Scripts", "D1", "Workers KV Storage", "Workers R2 Storage"];
  for (const [k, v] of Object.entries(tokenSpecs())) {
    const mode = /^polyphony-deploy-/.test(k) ? "Write" : "Read";
    for (const n of stores) assert.ok(v.permissions.some((p) => p.name === `${n} ${mode}` && p.scope === "account"), `${k}: ${n} ${mode}`);
  }
});
