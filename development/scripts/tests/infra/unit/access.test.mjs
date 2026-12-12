// INFRA-0005: the Access check (another application admitting our tokens,
// the expiry guard), the token reader and the rotation command's tfvars
// edit; the agents' token (INFRA-0008, D-285). Security scenarios first (D-35).
import { test } from "node:test";
import assert from "node:assert/strict";
import { assertAccess, renewalsFromPlan, hostCovers, permissionsFromTofuError } from "../../../infra/lib/access-assert.mjs";
import { selectPair, githubEnvLines, agentEnvLines, stagingHost } from "../../../infra/lib/access-tokens.mjs";
import { parseAccessVars, rotate } from "../../../infra/lib/access-rotate.mjs";

const HOST = "staging.example.test";
const PROD = "example.test";
const DAY = 86400000;
const NOW = Date.parse("2027-01-01T00:00:00Z");
const at = (days) => new Date(NOW + days * DAY).toISOString();
const ID = { ci: "0".repeat(30) + "c1", owner: "0".repeat(30) + "c2", canary: "0".repeat(30) + "c3", agent: "0".repeat(30) + "c4" };
const rule = (r = {}) => ({ any_valid_service_token: false, everyone: false, service_token: null, service_token_tag: null, group: null, ...r });
const ours = () => ({
  id: "app-ours",
  name: "polyphony-access-staging",
  domains: [HOST],
  policies: [
    { id: "pol-owner", name: "polyphony-accessowner-staging", decision: "allow", include: [rule()] },
    { id: "pol-tokens", name: "polyphony-accesstokens-staging", decision: "non_identity", include: [rule({ service_token: ID.ci }), rule({ service_token: ID.owner }), rule({ service_token: ID.canary })] },
  ],
});
const facts = (extra = {}) => ({
  host: HOST,
  production_host: PROD,
  tag: { key: "environment", value: "staging" },
  expiry_warning_days: 30,
  agent_expiry_warning_days: 7,
  disabled: [],
  strict_service_token_auth: true,
  names: { application: "polyphony-access-staging", tokens: { ci: "polyphony-ci-staging", owner: "polyphony-owner-staging", agent: "polyphony-agent-staging", canary: "polyphony-canary-staging" } },
  applications: [ours()],
  policies: [
    { id: "pol-tokens", name: "polyphony-accesstokens-staging", decision: "non_identity", include: [rule({ service_token: ID.ci }), rule({ service_token: ID.owner }), rule({ service_token: ID.canary })] },
  ],
  groups: [],
  tokens: [
    { id: ID.ci, name: "polyphony-ci-staging", expires_at: at(80), tags: { environment: "staging" } },
    { id: ID.owner, name: "polyphony-owner-staging", expires_at: at(80), tags: { environment: "staging" } },
    { id: ID.canary, name: "polyphony-canary-staging", expires_at: at(80), tags: { environment: "staging" } },
    { id: ID.agent, name: "polyphony-agent-staging", expires_at: at(25), tags: { environment: "staging" } },
  ],
  ...extra,
});
const other = (policies, domains = ["other.example.test"]) => ({ id: "app-other", name: "someone-else", domains, policies });
const run = (f, opts = {}) => assertAccess(f, { now: NOW, drift: true, ...opts });

// ---------------------------------------------------------------- security

test("security: given another application that admits any valid service token, the drift check fails naming it", () => {
  const f = facts();
  f.applications.push(other([{ id: "p9", name: "theirs", decision: "non_identity", include: [rule({ any_valid_service_token: true })] }]));
  const { findings } = run(f);
  assert.equal(findings.length, 1, findings.join("\n"));
  assert.match(findings[0], /application someone-else \(app-other\).*any valid service token/);
});

test("security: given another application whose reusable policy admits the staging tag, the drift check fails naming it", () => {
  const f = facts();
  f.applications.push(other([{ id: "p9", name: "theirs", decision: "non_identity", include: [] }]));
  f.policies.push({ id: "p9", name: "theirs", decision: "non_identity", include: [rule({ service_token_tag: { key: "environment", value: "staging" } })] });
  const { findings } = run(f);
  assert.equal(findings.length, 1, findings.join("\n"));
  assert.match(findings[0], /someone-else.*tag environment=staging/);
});

test("security: given another application that includes a staging token id, or attaches our token policy, the drift check fails naming it", () => {
  for (const pol of [
    { id: "p9", name: "theirs", decision: "non_identity", include: [rule({ service_token: ID.owner })] },
    { id: "p10", name: "theirs-too", decision: "non_identity", include: [rule({ service_token: ID.agent })] },
    { id: "pol-tokens", name: "polyphony-accesstokens-staging", decision: "non_identity", include: [] },
  ]) {
    const f = facts();
    f.applications.push(other([pol]));
    const { findings } = run(f);
    assert.equal(findings.length, 1, findings.join("\n"));
    assert.match(findings[0], pol.id === "p10" ? /someone-else.*polyphony-agent-staging/ : /someone-else.*polyphony-owner-staging|someone-else.*staging token/);
  }
});

test("security: given another application whose policy includes a group that admits a staging token, the drift check fails", () => {
  const f = facts();
  f.groups.push({ id: "g1", name: "robots", include: [rule({ service_token: ID.ci })] });
  f.applications.push(other([{ id: "p9", name: "theirs", decision: "non_identity", include: [rule({ group: "g1" })] }]));
  const { findings } = run(f);
  assert.equal(findings.length, 1, findings.join("\n"));
  assert.match(findings[0], /someone-else.*group robots/);
});

test("security: given another application that covers the production host or the staging host, the drift check fails naming it", () => {
  for (const d of [PROD, `${PROD}/mcp`, "*.example.test", HOST, `https://${HOST}/oauth`]) {
    const f = facts();
    f.applications.push(other([], [d]));
    const { findings } = run(f);
    assert.equal(findings.length, 1, `${d}: ${findings.join("\n")}`);
    assert.match(findings[0], /someone-else.*covers/);
  }
});

test("security: given a second application with our name on our host, the drift check fails rather than guess which is ours", () => {
  const f = facts();
  f.applications.push({ ...ours(), id: "app-copy" });
  assert.ok(run(f).findings.some((x) => /app-copy/.test(x)));
});

test("security: given a token outside ours tagged environment=staging, it is reported, and our policy still admits only ids", () => {
  const f = facts();
  f.tokens.push({ id: "0".repeat(30) + "ff", name: "a-robot", expires_at: at(300), tags: { environment: "staging" } });
  const { findings, report } = run(f);
  assert.deepEqual(findings, []);
  assert.ok(report.some((r) => /^1 other service token is tagged environment=staging but not admitted/.test(r)), report.join("\n"));
  assert.ok(!report.some((r) => /a-robot|0{30}ff/.test(r)), `a non-failing line names another token: ${report.join("\n")}`);
});

test("security: given an application policy the provider shows without tag selectors, it is reported as not fully read", () => {
  const f = facts();
  f.applications.push(other([{ id: "inline-1", name: "inline", decision: "allow", include: [rule()] }]));
  const { findings, report } = run(f);
  assert.deepEqual(findings, []);
  assert.ok(report.some((r) => /^1 other application has application-only policies.*tag selectors aren't readable.*FU-159/.test(r)), report.join("\n"));
  assert.ok(!report.some((r) => /someone-else|app-other|inline/.test(r)), `a non-failing line names another application: ${report.join("\n")}`);
});

test("security: the non-failing lines (report and warnings) give counts and never name or identify another application, policy or token (D-06: the logs are public)", () => {
  const f = facts();
  f.applications.push({ id: "app-a", name: "secret-app-a", domains: ["a.other.test"], policies: [{ id: "pol-a1", name: "pol-name-a1", decision: "allow", include: [rule()] }, { id: "pol-a2", name: "pol-name-a2", decision: "allow", include: [rule()] }] });
  f.applications.push({ id: "app-b", name: "secret-app-b", domains: ["b.other.test"], policies: [{ id: "pol-b1", name: "pol-name-b1", decision: "allow", include: [rule()] }] });
  f.tokens.push({ id: "tok-x", name: "secret-token-x", expires_at: at(300), tags: { environment: "staging" } });
  f.tokens.push({ id: "tok-y", name: "secret-token-y", expires_at: at(300), tags: { environment: "staging" } });
  f.tokens.push({ id: "tok-z", name: "secret-token-z", expires_at: at(300), tags: { environment: "prod" } });
  for (const drift of [true, false]) {
    const { findings, warnings, report } = run(f, { drift });
    assert.deepEqual(findings, []);
    const lines = [...report, ...warnings].join("\n");
    assert.doesNotMatch(lines, /secret-|app-a|app-b|pol-|tok-/);
    assert.match(lines, /2 other applications have application-only policies/);
    assert.match(lines, /2 other service tokens are tagged environment=staging but not admitted/);
  }
});

test("security: a FAIL line still names the other application it is about", () => {
  const f = facts();
  f.applications.push(other([{ id: "inline-1", name: "inline", decision: "allow", include: [rule({ any_valid_service_token: true })] }]));
  const { findings, report } = run(f);
  assert.equal(findings.length, 1, findings.join("\n"));
  assert.match(findings[0], /application someone-else \(app-other\)/);
  assert.ok(!report.some((r) => /someone-else|app-other/.test(r)), report.join("\n"));
});

test("security: given a token expiring 29 days out with a 30-day window, the drift check fails; 31 days out passes", () => {
  const f = facts();
  f.tokens[0].expires_at = at(29);
  const { findings } = run(f);
  assert.equal(findings.length, 1, findings.join("\n"));
  assert.match(findings[0], /polyphony-ci-staging expires .* within 30 days.*access-rotate\.sh ci --renew/);
  f.tokens[0].expires_at = at(31);
  assert.deepEqual(run(f).findings, []);
  f.tokens[1].expires_at = at(-1);
  assert.match(run(f).findings.join("\n"), /polyphony-owner-staging (expired|expires)/);
});

test("security: given an expired or expiring canary, the drift check never fails on it", () => {
  const f = facts();
  f.tokens[2].expires_at = at(-5);
  assert.deepEqual(run(f).findings, []);
  f.tokens[2].expires_at = at(2);
  assert.deepEqual(run(f).findings, []);
});

test("security: given a live token missing from the account, the drift check fails", () => {
  const f = facts();
  f.tokens = f.tokens.filter((t) => t.name !== "polyphony-owner-staging");
  assert.match(run(f).findings.join("\n"), /polyphony-owner-staging .*not on the account/);
});

test("given a PR plan (not --drift) with a token expiring soon, it is a warning, not a failure", () => {
  const f = facts();
  f.tokens[0].expires_at = at(10);
  const { findings, warnings } = run(f, { drift: false });
  assert.deepEqual(findings, []);
  assert.match(warnings.join("\n"), /polyphony-ci-staging expires/);
});

test("given the renewal PR's own plan (its generation changes), the expiring token is reported as being renewed and nothing fails", () => {
  const f = facts();
  f.tokens[0].expires_at = at(10);
  for (const drift of [false, true]) {
    const { findings, warnings, report } = run(f, { drift, renewing: new Set(["ci"]) });
    assert.deepEqual(findings, []);
    assert.deepEqual(warnings, []);
    assert.ok(report.some((r) => /polyphony-ci-staging .*renewed or rotated in this plan/.test(r)), report.join("\n"));
  }
});

test("given a plan, the tokens it renews or rotates are read from its resource changes", () => {
  const rc = (address, actions) => ({ address, mode: "managed", change: { actions } });
  const plan = { resource_changes: [
    rc('module.access.terraform_data.generation["ci"]', ["update"]),
    rc('module.access.cloudflare_zero_trust_access_service_token.this["owner"]', ["update"]),
    rc('module.access.cloudflare_zero_trust_access_service_token.this["canary"]', ["no-op"]),
  ] };
  assert.deepEqual([...renewalsFromPlan(plan)].sort(), ["ci", "owner"]);
});

test("given an account where only Polyphony's application is on the staging host, the check passes and reports strict mode", () => {
  const { findings, report } = run(facts());
  assert.deepEqual(findings, []);
  assert.ok(report.some((r) => /strict service token authentication: on/.test(r)), report.join("\n"));
});

test("given a domain, whether it covers a host is decided by host and wildcard, never by substring", () => {
  assert.ok(hostCovers(HOST, HOST));
  assert.ok(hostCovers(`${HOST}/mcp`, HOST));
  assert.ok(hostCovers(`*.example.test`, HOST));
  assert.ok(!hostCovers(`notstaging.example.test`, HOST));
  assert.ok(!hostCovers(`staging.example.test.evil.test`, HOST));
  assert.ok(!hostCovers(`*.example.test`, PROD));
});

test("given tofu's error on an Access read, the permission is named", () => {
  const p = permissionsFromTofuError("Error: 403 Forbidden\n  with module.access.data.cloudflare_zero_trust_access_applications.all,");
  assert.deepEqual(p, ["applications: Access: Apps and Policies Read"]);
  assert.deepEqual(permissionsFromTofuError("Error: 403 Forbidden\n  with module.access.data.cloudflare_zero_trust_access_service_tokens.all,"), ["service_tokens: Access: Service Tokens Read"]);
});

// ------------------------------------------------------------ token reader

const SECRET = "sentinel-secret-9d2e";
const outputs = () => ({ access_secrets: { sensitive: true, value: { ci: { client_id: "ci.access", client_secret: SECRET }, owner: { client_id: "owner.access", client_secret: SECRET + "o" }, canary: { client_id: "canary.access", client_secret: SECRET + "c" } } } });

test("security: given the outputs, the reader picks one token's pair and an error never carries a value", () => {
  assert.deepEqual(selectPair(outputs(), "owner"), { client_id: "owner.access", client_secret: SECRET + "o" });
  for (const [o, name] of [[{}, "ci"], [outputs(), "nobody"], [{ access_secrets: { value: { ci: { client_id: "x" } } } }, "ci"]]) {
    assert.throws(() => selectPair(o, name), (e) => !String(e.message).includes(SECRET) && /access_secrets|token/.test(e.message));
  }
});

test("security: given CI's pair, the GitHub lines mask both values before any line that sets them", () => {
  const { mask, env } = githubEnvLines({ client_id: "ci.access", client_secret: SECRET });
  assert.deepEqual(mask, ["::add-mask::ci.access", `::add-mask::${SECRET}`]);
  assert.equal(env, `CF_ACCESS_CLIENT_ID=ci.access\nCF_ACCESS_CLIENT_SECRET=${SECRET}\n`);
  assert.throws(() => githubEnvLines({ client_id: "a\nb", client_secret: SECRET }), (e) => !e.message.includes(SECRET));
  assert.throws(() => githubEnvLines({ client_id: "a", client_secret: "" }));
});

// -------------------------------------------------------- rotation command

const TFVARS = `environment = "staging"

access_expiry_warning_days = 30

access_secret_versions = {}

access_previous_secret_expires_at = {}

access_generations = {
  ci     = 0
  owner  = 0
  agent  = 0
  canary = 0
}
`;

test("given the tfvars, rotating ci bumps its secret version from the committed one, and running it again changes nothing", () => {
  const once = rotate(TFVARS, TFVARS, "ci", { grace: "2027-01-08T00:00:00Z" });
  assert.deepEqual(parseAccessVars(once).versions, { ci: 2 });
  assert.equal(rotate(TFVARS, once, "ci", { grace: "2027-01-08T00:00:00Z" }), once, "idempotent against the committed file");
  assert.ok(once.startsWith('environment = "staging"\n'), "other lines are untouched");
  const twice = rotate(once, once, "ci", { grace: "2027-02-08T00:00:00Z" });
  assert.deepEqual(parseAccessVars(twice).versions, { ci: 3 });
});

test("given --grace, the previous secret's expiry is set; a rotation without one is refused, since the provider can't plan it (FU-625)", () => {
  const g = rotate(TFVARS, TFVARS, "owner", { grace: "2027-01-08T00:00:00Z" });
  assert.deepEqual(parseAccessVars(g).grace, { owner: "2027-01-08T00:00:00Z" });
  assert.throws(() => rotate(g, g, "owner", {}), /needs --grace.*--renew/);
  assert.throws(() => rotate(TFVARS, TFVARS, "owner", { grace: "next tuesday" }), /RFC 3339/);
});

test("given committed tfvars with a secret version but no expiry for it, any edit is refused, naming the token", () => {
  const bad = TFVARS.replace("access_secret_versions = {}", "access_secret_versions = {\n  ci = 2\n}");
  assert.throws(() => rotate(bad, bad, "canary", { renew: true }), /ci with no access_previous_secret_expires_at/);
});

test("security: given --leaked, the token is renewed so the leaked secret is deleted with it, and --leaked with --grace is refused", () => {
  const g = rotate(TFVARS, TFVARS, "ci", { grace: "2027-01-08T00:00:00Z" });
  const l = rotate(g, g, "ci", { leaked: true });
  assert.deepEqual(parseAccessVars(l).generations, { ci: 1, owner: 0, agent: 0, canary: 0 });
  assert.deepEqual(parseAccessVars(l).versions, { ci: 2 }, "the secret version is left as it was");
  assert.deepEqual(parseAccessVars(l).grace, { ci: "2027-01-08T00:00:00Z" }, "and so is its expiry, which the provider needs beside it");
  assert.equal(rotate(g, l, "ci", { leaked: true }), l, "idempotent");
  assert.throws(() => rotate(TFVARS, TFVARS, "ci", { leaked: true, grace: "2027-01-08T00:00:00Z" }), /no grace/);
  assert.throws(() => rotate(TFVARS, TFVARS, "canary", { leaked: true }), /canary/);
});

test("given --renew, only that token's generation moves, the canary included; the canary's secret never rotates", () => {
  const r = rotate(TFVARS, TFVARS, "canary", { renew: true });
  assert.deepEqual(parseAccessVars(r).generations, { ci: 0, owner: 0, agent: 0, canary: 1 });
  assert.equal(rotate(TFVARS, r, "canary", { renew: true }), r);
  assert.throws(() => rotate(TFVARS, TFVARS, "canary", {}), /canary/);
  assert.throws(() => rotate(TFVARS, TFVARS, "ci", { renew: true, leaked: true }), /--renew/);
  assert.throws(() => rotate(TFVARS, TFVARS, "nobody", {}), /ci, owner, agent/);
});

// ------------------------------------------- the agents' token (INFRA-0008)

const tok = (f, key) => f.tokens.find((t) => t.name === `polyphony-${key}-staging`);

test("security: given the agents' token 6 days from expiry, its own 7-day window fails the drift check; 8 days passes", () => {
  const f = facts();
  tok(f, "agent").expires_at = at(6);
  const { findings } = run(f);
  assert.equal(findings.length, 1, findings.join("\n"));
  assert.match(findings[0], /polyphony-agent-staging expires .* within 7 days: renew it with .*access-rotate\.sh agent --renew/);
  tok(f, "agent").expires_at = at(8);
  assert.deepEqual(run(f).findings, []);
});

test("security: given the agents' token missing from the account, the drift check fails", () => {
  const f = facts();
  f.tokens = f.tokens.filter((t) => t.name !== "polyphony-agent-staging");
  assert.match(run(f).findings.join("\n"), /polyphony-agent-staging is not on the account/);
});

test("given a PR plan with the agents' token expiring soon, it warns; its renewal plan mutes it", () => {
  const f = facts();
  tok(f, "agent").expires_at = at(3);
  const pr = run(f, { drift: false });
  assert.deepEqual(pr.findings, []);
  assert.match(pr.warnings.join("\n"), /polyphony-agent-staging expires/);
  const renewing = run(f, { renewing: new Set(["agent"]) });
  assert.deepEqual(renewing.findings, []);
  assert.match(renewing.report.join("\n"), /polyphony-agent-staging is renewed or rotated/);
});

test("given the agents' token switched off through disabled, its expiry is reported, never failed; a switched-off CI token still fails", () => {
  const f = facts({ disabled: ["agent", "ci"] });
  tok(f, "agent").expires_at = at(-2);
  tok(f, "ci").expires_at = at(10);
  const { findings, report } = run(f);
  assert.equal(findings.length, 1, findings.join("\n"));
  assert.match(findings[0], /polyphony-ci-staging/);
  assert.match(report.join("\n"), /polyphony-agent-staging is switched off; renew it with .*access-rotate\.sh agent --renew/);
});

test("security: given the outputs, the agents' reader prints exactly the three environment lines, and an error never carries a value", () => {
  const SECRET = "cfast_SentinelAgentSecret0123456789";
  const outputs = { access_secrets: { sensitive: true, value: { agent: { client_id: "agent.access", client_secret: SECRET } } }, access_facts: { value: { host: HOST } } };
  const pair = selectPair(outputs, "agent");
  assert.deepEqual(agentEnvLines(pair, stagingHost(outputs)), ["CF_ACCESS_CLIENT_ID=agent.access", `CF_ACCESS_CLIENT_SECRET=${SECRET}`, `POLYPHONY_STAGING_HOST=${HOST}`]);
  assert.throws(() => agentEnvLines({ client_id: "agent.access", client_secret: `${SECRET}\nX=1` }, HOST), (e) => !e.message.includes(SECRET));
  for (const bad of [undefined, "", "Staging.Example.Test", "staging.example.test/x", "https://staging.example.test"]) {
    assert.throws(() => stagingHost({ access_facts: { value: { host: bad } } }), /no readable host/);
  }
});

test("given the tfvars, the agents' token rotates with --grace, renews with --leaked or --renew, editing only its own entries", () => {
  const g = rotate(TFVARS, TFVARS, "agent", { grace: "2027-01-08T00:00:00Z" });
  assert.deepEqual(parseAccessVars(g).versions, { agent: 2 });
  assert.deepEqual(parseAccessVars(g).grace, { agent: "2027-01-08T00:00:00Z" });
  assert.equal(rotate(TFVARS, g, "agent", { grace: "2027-01-08T00:00:00Z" }), g, "idempotent");
  assert.deepEqual(parseAccessVars(rotate(g, g, "agent", { leaked: true })).generations, { ci: 0, owner: 0, agent: 1, canary: 0 });
  const n = rotate(TFVARS, TFVARS, "agent", { renew: true });
  assert.deepEqual(parseAccessVars(n).generations, { ci: 0, owner: 0, agent: 1, canary: 0 });
  assert.match(n, /access_generations = \{\n  ci     = 0\n  owner  = 0\n  agent  = 1\n  canary = 0\n\}/, "tofu fmt's layout");
});
