// INFRA-0002: the zone check (D-44). Nothing the repo doesn't own may touch a
// Polyphony path on its host; Always Use HTTPS and URL normalization are
// reported, not asserted; an unreadable fact fails, naming the permission.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ROUTE_EXACT, ROUTE_PREFIXES, assertZone, provenSafe, pageRuleTouches, permissionsFromTofuError } from "../../../infra/lib/zone-assert.mjs";
import { ROUTE_TABLE } from "../../../../../edge/packages/testkit/src/environments.ts";
import { readPageRules, factsFromPlan } from "../../../infra/lib/zone-facts.mjs";

const HOST = "staging.example.test";
const facts = (rules = [], extra = {}) => ({
  host: HOST,
  always_use_https: "off",
  url_normalization: { type: "cloudflare", scope: "incoming" },
  rulesets: [{ id: "rs1", scope: "zone", phase: "http_request_transform", name: "t", rules }],
  pageRules: [],
  ...extra,
});
const rule = (expression, extra = {}) => ({ id: "r1", enabled: true, action: "rewrite", description: "", expression, ...extra });

// ---------------------------------------------------------------- security

test("security: given a transform rule on our host that touches /mcp, the check fails naming the rule", () => {
  const { findings } = assertZone(facts([rule(`http.host eq "${HOST}" and starts_with(http.request.uri.path, "/mcp")`)]));
  assert.equal(findings.length, 1);
  assert.match(findings[0], /ruleset rs1 \(http_request_transform\) rule r1/);
});

test("security: given every path the route table names on production, the check names it too, so it stays covered if the rest of the host ever goes to something else", () => {
  const rows = Object.values(ROUTE_TABLE).flat().filter((r) => r.environments === undefined || r.environments.includes("production"));
  assert.ok(rows.some((r) => r.path === "/draft"), "a draft's page (FUG-0019)");
  const named = ROUTE_PREFIXES.filter((p) => p !== "/");
  for (const { path, match } of rows.filter((r) => r.path !== "/")) assert.ok(named.some((p) => path.startsWith(p)) || (match === "exact" && ROUTE_EXACT.includes(path)), path);
});

test("security: given a rule with an expression the check can't prove safe, it fails", () => {
  for (const e of [
    `http.host eq "other.example.test" or http.request.uri.path eq "/mcp"`,
    `not http.host eq "other.example.test"`,
    `http.request.uri.path matches "^/m.*"`,
    `true`,
    `(http.host eq "other.example.test"`,
    `http.host ne "other.example.test"`,
  ]) {
    assert.equal(assertZone(facts([rule(e)])).findings.length, 1, e);
  }
});

test("security: given a host pin in other letter case, it still counts as our host", () => {
  assert.equal(provenSafe(`http.host eq "STAGING.example.test"`, HOST), null);
});

test("security: given a Page Rule matching the host's paths, the check fails", () => {
  const { findings } = assertZone(facts([], { pageRules: [{ id: "pr1", status: "active", targets: [{ constraint: { value: "staging.example.test/*" } }] }] }));
  assert.match(findings.join("\n"), /Page Rule pr1/);
  assert.ok(pageRuleTouches("*example.test/chat*", HOST));
  assert.ok(pageRuleTouches("https://staging.example.test/oauth/x", HOST));
  assert.ok(pageRuleTouches("staging.example.test/blog/*", HOST), "Overture answers every other path (D-425)");
  assert.ok(!pageRuleTouches("www.example.test/*", HOST));
});

test("security: given a Bulk Redirect rule (a list match), the check fails: it can't be shown safe", () => {
  const f = facts();
  f.rulesets.push({ id: "acc", scope: "account", phase: "http_request_redirect", name: "bulk", rules: [rule("http.request.full_uri in $redirects", { action: "redirect" })] });
  assert.match(assertZone(f).findings.join("\n"), /account ruleset acc \(http_request_redirect\)/);
});

test("security: given unreadable facts (HTTP 403 or 400), the check fails naming the permission, never passes", () => {
  const { findings } = assertZone(facts([], { pageRules: { unreadable: 403 }, unreadable: ["url_normalization"], url_normalization: undefined }));
  assert.match(findings.join("\n"), /page_rules is unreadable \(HTTP 403\); the token needs Zone Page Rules Read/);
  assert.match(findings.join("\n"), /url_normalization is unreadable; the token needs Sanitize Read/);
  assert.equal(assertZone(facts([], { rulesets: undefined })).findings.length, 1);
  assert.match(permissionsFromTofuError('Error: 403 Forbidden\n  with module.zone_facts.data.cloudflare_url_normalization_settings.this').join(), /url_normalization: Sanitize Read/);
  // FU-359: the API's own names (developers.cloudflare.com permission groups, 2026-12-07).
  assert.match(permissionsFromTofuError('Error: 403 Forbidden\n  with module.zone_facts.data.cloudflare_rulesets.zone').join(), /zone_rulesets: Zone Transform Rules Read, Dynamic URL Redirects Read and Origin Read$/);
  assert.match(permissionsFromTofuError('Error: 403 Forbidden\n  with module.zone_facts.data.cloudflare_rulesets.account').join(), /account_rulesets: Mass URL Redirects Read$/);
});

test("security: given the Page Rules API refuses (403), the read reports it unreadable", async () => {
  const fake = async () => ({ ok: false, status: 403, json: async () => ({}) });
  assert.deepEqual(await readPageRules("z", "t", "https://api.example.test", fake), { unreadable: 403 });
  const ok = async (url, init) => {
    assert.equal(init.method, "GET");
    assert.match(url, /\/zones\/z\/pagerules$/);
    return { ok: true, status: 200, json: async () => ({ success: true, result: [{ id: "p", status: "active", targets: [], actions: [{ id: "x" }] }] }) };
  };
  assert.deepEqual(await readPageRules("z", "t", "https://api.example.test", ok), [{ id: "p", status: "active", targets: [] }]);
});

// -------------------------------------------------------------- acceptance

test("given a rule pinned to another host, the check passes it", () => {
  for (const e of [
    `http.host eq "www.example.test"`,
    `(http.host eq "blog.example.test") and (http.request.uri.path eq "/mcp")`,
    `http.host in {"a.example.test" "b.example.test"}`,
  ]) {
    const { findings } = assertZone(facts([rule(e)]));
    assert.deepEqual(findings, [], e);
  }
});

test("security: given a rule pinned only by path, whatever the path, the check fails: every path on the host is Polyphony's (D-425)", () => {
  for (const e of [`http.request.uri.path eq "/mcpx"`, `http.request.uri.path eq "/"`, `starts_with(http.request.uri.path, "/c")`, `starts_with(http.request.uri.path, "/.well-known/")`, `http.request.uri.path eq "/about"`, `http.request.uri.path eq "/privacy"`, `http.host eq "${HOST}" and starts_with(http.request.uri.path, "/blog/")`]) {
    assert.equal(assertZone(facts([rule(e)])).findings.length, 1, e);
  }
});

test("security: given a rule on the Home page's Markdown twin, /index.md (D-260), the check fails naming it", () => {
  for (const e of [`http.host eq "${HOST}" and http.request.uri.path eq "/index.md"`, `starts_with(http.request.uri.path, "/index")`]) {
    assert.equal(assertZone(facts([rule(e)])).findings.length, 1, e);
  }
});

test("security: given a rule on /robots.txt (FU-909), which could turn every crawler away, the check fails naming it", () => {
  assert.equal(assertZone(facts([rule(`http.host eq "${HOST}" and http.request.uri.path eq "/robots.txt"`)])).findings.length, 1);
});

test("given a disabled rule, the check ignores it", () => {
  assert.deepEqual(assertZone(facts([rule("true", { enabled: false })])).findings, []);
});

test("security: given a rule whose enabled is missing or null, the check treats it as enabled", () => {
  for (const extra of [{ enabled: null }, { enabled: undefined }]) {
    assert.equal(assertZone(facts([rule("true", extra)])).findings.length, 1, JSON.stringify(extra));
  }
  const { enabled: _, ...noEnabled } = rule("true");
  assert.equal(assertZone(facts([noEnabled])).findings.length, 1, "enabled absent");
});

test("given Always Use HTTPS on or off, it is reported and passes", () => {
  for (const v of ["on", "off"]) {
    const { findings, report } = assertZone(facts([], { always_use_https: v }));
    assert.deepEqual(findings, []);
    assert.ok(report.some((r) => r.startsWith(`Always Use HTTPS: ${v}`)));
    assert.ok(report.some((r) => r.startsWith("URL normalization: type cloudflare")));
  }
});

test("given a plan JSON, the facts come from the zone_facts output", () => {
  assert.deepEqual(factsFromPlan({ planned_values: { outputs: { zone_facts: { value: { host: HOST } }, zone_id: { value: "z" } } } }), { facts: { host: HOST }, zoneId: "z" });
  assert.equal(factsFromPlan({ planned_values: { outputs: {} } }), null);
});
