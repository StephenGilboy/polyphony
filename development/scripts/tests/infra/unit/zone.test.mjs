// INFRA-0002: the zone check (D-44). Nothing the repo doesn't own may touch a
// Polyphony path on its host; Always Use HTTPS and URL normalization are
// reported, not asserted; an unreadable fact fails, naming the permission.
import { test } from "node:test";
import assert from "node:assert/strict";
import { assertZone, provenSafe, pageRuleTouches, permissionsFromTofuError } from "../../../infra/lib/zone-assert.mjs";
import { readPageRules, factsFromPlan } from "../../../infra/lib/zone-facts.mjs";

const HOST = "staging.stephengilboy.com";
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
  assert.equal(provenSafe(`http.host eq "STAGING.stephengilboy.com"`, HOST), null);
});

test("security: given a Page Rule matching the host's paths, the check fails", () => {
  const { findings } = assertZone(facts([], { pageRules: [{ id: "pr1", status: "active", targets: [{ constraint: { value: "staging.stephengilboy.com/*" } }] }] }));
  assert.match(findings.join("\n"), /Page Rule pr1/);
  assert.ok(pageRuleTouches("*stephengilboy.com/chat*", HOST));
  assert.ok(pageRuleTouches("https://staging.stephengilboy.com/oauth/x", HOST));
  assert.ok(!pageRuleTouches("staging.stephengilboy.com/blog/*", HOST));
  assert.ok(!pageRuleTouches("www.stephengilboy.com/*", HOST));
});

test("security: given a Bulk Redirect rule (a list match), the check fails: it can't be shown safe", () => {
  const f = facts();
  f.rulesets.push({ id: "acc", scope: "account", phase: "http_request_redirect", name: "bulk", rules: [rule("http.request.full_uri in $redirects", { action: "redirect" })] });
  assert.match(assertZone(f).findings.join("\n"), /account ruleset acc \(http_request_redirect\)/);
});

test("security: given unreadable facts (HTTP 403 or 400), the check fails naming the permission, never passes", () => {
  const { findings } = assertZone(facts([], { pageRules: { unreadable: 403 }, unreadable: ["url_normalization"], url_normalization: undefined }));
  assert.match(findings.join("\n"), /page_rules is unreadable \(HTTP 403\); the token needs Zone Page Rules Read/);
  assert.match(findings.join("\n"), /url_normalization is unreadable; the token needs Zone Transform Rules Read/);
  assert.equal(assertZone(facts([], { rulesets: undefined })).findings.length, 1);
  assert.match(permissionsFromTofuError('Error: 403 Forbidden\n  with module.zone_facts.data.cloudflare_url_normalization_settings.this').join(), /Transform Rules Read/);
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

test("given a rule pinned to another host, or to a path outside our routes, the check passes it", () => {
  for (const e of [
    `http.host eq "www.stephengilboy.com"`,
    `(http.host eq "blog.stephengilboy.com") and (http.request.uri.path eq "/mcp")`,
    `http.host in {"a.example.test" "b.example.test"}`,
    `http.host eq "${HOST}" and starts_with(http.request.uri.path, "/blog/")`,
    `http.request.uri.path eq "/about"`,
  ]) {
    const { findings } = assertZone(facts([rule(e)]));
    assert.deepEqual(findings, [], e);
  }
});

test("given a path pin that overlaps a route prefix or exact route, the check fails", () => {
  for (const e of [`http.request.uri.path eq "/mcpx"`, `http.request.uri.path eq "/"`, `starts_with(http.request.uri.path, "/c")`, `starts_with(http.request.uri.path, "/.well-known/")`]) {
    assert.equal(assertZone(facts([rule(e)])).findings.length, 1, e);
  }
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
